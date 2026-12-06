from __future__ import annotations

import time
import uuid
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

from app.modules.gateway.application.routing_service import (
    execute_non_stream_chat,
    prepare_stream_chat,
)
from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.infrastructure.database import (
    gateway_tenant_session,
    resolve_api_key_tenant_id,
)
from app.modules.gateway.infrastructure.models import ApiKey, Provider, RouteGroup
from app.modules.gateway.infrastructure.redis_store import gateway_runtime_state

router = APIRouter(tags=["gateway-openai"])


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization header")
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(status_code=401, detail="Invalid Authorization header")
    return parts[1].strip()


def _resolve_tenant_and_key_hash(authorization: str | None) -> tuple[uuid.UUID, str]:
    raw_key = _extract_bearer_token(authorization)
    key_hash = hash_api_key(raw_key)
    tenant_id = resolve_api_key_tenant_id(key_hash)
    if tenant_id is None:
        raise HTTPException(status_code=401, detail="Invalid or disabled API key")
    return tenant_id, key_hash


@router.get("/v1/models")
def list_v1_models(
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    tenant_id, key_hash = _resolve_tenant_and_key_hash(authorization)
    with gateway_tenant_session(tenant_id) as db:
        api_key = (
            db.query(ApiKey)
            .filter(
                ApiKey.tenant_id == tenant_id,
                ApiKey.key_hash == key_hash,
                ApiKey.enabled.is_(True),
            )
            .first()
        )
        if api_key is None:
            raise HTTPException(status_code=401, detail="Invalid or disabled API key")

        allowed = set(api_key.allowed_groups or [])
        now_ts = int(time.time())
        models_out: list[dict[str, Any]] = []

        groups = (
            db.query(RouteGroup)
            .filter(RouteGroup.tenant_id == tenant_id, RouteGroup.enabled.is_(True))
            .all()
        )
        for g in groups:
            if allowed and g.slug not in allowed:
                continue
            models_out.append(
                {
                    "id": g.slug,
                    "object": "model",
                    "created": now_ts,
                    "owned_by": f"synapse-group:{g.strategy}",
                }
            )

        if not allowed:
            providers = (
                db.query(Provider)
                .filter(Provider.tenant_id == tenant_id, Provider.enabled.is_(True))
                .all()
            )
            for p in providers:
                for m in p.models or []:
                    models_out.append(
                        {
                            "id": f"{p.slug}/{m}",
                            "object": "model",
                            "created": now_ts,
                            "owned_by": p.slug,
                        }
                    )

        return {"object": "list", "data": models_out}


@router.post("/v1/chat/completions")
async def v1_chat_completions(
    request: Request,
    authorization: str | None = Header(default=None),
    x_session_id: str | None = Header(default=None, alias="X-Session-Id"),
    x_agent_name: str | None = Header(default=None, alias="X-Agent-Name"),
):
    tenant_id, key_hash = _resolve_tenant_and_key_hash(authorization)
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON request body") from exc

    if not isinstance(payload, dict) or not payload.get("model"):
        raise HTTPException(status_code=400, detail="Field 'model' is required")

    session_id = (
        x_session_id
        or str(payload.get("user") or "").strip()
        or "default"
    )
    agent_name = (x_agent_name or "").strip()

    with gateway_tenant_session(tenant_id) as db:
        api_key = (
            db.query(ApiKey)
            .filter(
                ApiKey.tenant_id == tenant_id,
                ApiKey.key_hash == key_hash,
                ApiKey.enabled.is_(True),
            )
            .first()
        )
        if api_key is None:
            raise HTTPException(status_code=401, detail="Invalid or disabled API key")

        if not gateway_runtime_state.check_and_record_rpm(
            str(api_key.id), api_key.rate_limit_rpm
        ):
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded ({api_key.rate_limit_rpm} RPM)",
            )

        stream = bool(payload.get("stream", False))
        try:
            if stream:
                headers, gen = await prepare_stream_chat(
                    db,
                    tenant_id,
                    payload,
                    api_key,
                    session_id,
                    agent_name,
                )
                return StreamingResponse(
                    gen,
                    media_type="text/event-stream",
                    headers={
                        "Cache-Control": "no-cache",
                        "X-Accel-Buffering": "no",
                        **headers,
                    },
                )

            result = await execute_non_stream_chat(
                db,
                tenant_id,
                payload,
                api_key,
                session_id,
                agent_name,
            )
            return JSONResponse(
                content=result["response"],
                headers={
                    "X-Gateway-Request-Id": str(result["request_id"]),
                    "X-Gateway-Provider": str(result["provider_slug"]),
                    "X-Gateway-Model": str(result["model_id"]),
                    "X-Gateway-Redactions": str(result["redaction_count"]),
                },
            )
        except GatewayHttpError as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    "error": {
                        "message": exc.message,
                        "type": exc.error_type,
                    }
                },
            )
