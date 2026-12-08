from __future__ import annotations

import asyncio
import time
import uuid
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy.orm import Session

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
from app.modules.gateway.public_api.chat import KEY_TENANT_HEADER, KEY_WORKSPACE_HEADER

router = APIRouter(tags=["gateway-openai"])


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization header")
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(status_code=401, detail="Invalid Authorization header")
    return parts[1].strip()


def _resolve_tenant_and_key_hash(
    authorization: str | None, expected_tenant_id: uuid.UUID | None = None,
) -> tuple[uuid.UUID, str]:
    raw_key = _extract_bearer_token(authorization)
    key_hash = hash_api_key(raw_key)
    tenant_id = resolve_api_key_tenant_id(key_hash)
    if tenant_id is None or (expected_tenant_id is not None and tenant_id != expected_tenant_id):
        raise HTTPException(status_code=401, detail="Invalid or disabled API key")
    return tenant_id, key_hash


def _load_api_key(db: Session, tenant_id: uuid.UUID, key_hash: str) -> ApiKey:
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
    return api_key


def _enforce_rate_limit(
    tenant_id: uuid.UUID, key_hash: str, expected_workspace_id: uuid.UUID | None = None,
) -> None:
    with gateway_tenant_session(tenant_id) as db:
        api_key = _load_api_key(db, tenant_id, key_hash)
        if expected_workspace_id is not None and api_key.workspace_id not in (None, expected_workspace_id):
            raise HTTPException(status_code=403, detail="API key is not valid for this workspace")
        key_id, rate_limit_rpm = api_key.id, api_key.rate_limit_rpm
    if not gateway_runtime_state.check_and_record_rpm(str(key_id), rate_limit_rpm):
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded ({rate_limit_rpm} RPM)",
        )


def _run_non_stream_chat(
    tenant_id: uuid.UUID,
    key_hash: str,
    payload: dict[str, Any],
    session_id: str,
    agent_name: str,
    upstream_loop: asyncio.AbstractEventLoop,
) -> dict[str, Any]:
    # The legacy routing service uses a synchronous Session. Keep pool waits off
    # the ASGI loop while its transactions are reduced to short DB-only phases.
    with gateway_tenant_session(tenant_id) as db:
        api_key = _load_api_key(db, tenant_id, key_hash)
        return asyncio.run(
            execute_non_stream_chat(
                db,
                tenant_id,
                payload,
                api_key,
                session_id,
                agent_name,
                upstream_loop=upstream_loop,
            )
        )


@router.get("/v1/models")
def list_v1_models(
    authorization: str | None = Header(default=None),
    x_synapse_key_tenant: uuid.UUID | None = Header(default=None, alias=KEY_TENANT_HEADER),
    x_synapse_key_workspace: uuid.UUID | None = Header(default=None, alias=KEY_WORKSPACE_HEADER),
) -> dict[str, Any]:
    tenant_id, key_hash = _resolve_tenant_and_key_hash(authorization, x_synapse_key_tenant)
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
        if x_synapse_key_workspace is not None and api_key.workspace_id not in (None, x_synapse_key_workspace):
            raise HTTPException(status_code=403, detail="API key is not valid for this workspace")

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
    x_synapse_key_tenant: uuid.UUID | None = Header(default=None, alias=KEY_TENANT_HEADER),
    x_synapse_key_workspace: uuid.UUID | None = Header(default=None, alias=KEY_WORKSPACE_HEADER),
):
    tenant_id, key_hash = await asyncio.to_thread(
        _resolve_tenant_and_key_hash, authorization, x_synapse_key_tenant
    )
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(
            status_code=400, detail="Invalid JSON request body"
        ) from exc

    if not isinstance(payload, dict) or not payload.get("model"):
        raise HTTPException(status_code=400, detail="Field 'model' is required")

    await asyncio.to_thread(_enforce_rate_limit, tenant_id, key_hash, x_synapse_key_workspace)

    session_id = x_session_id or str(payload.get("user") or "").strip() or "default"
    agent_name = (x_agent_name or "").strip()

    stream = bool(payload.get("stream", False))
    try:
        if stream:
            with gateway_tenant_session(tenant_id) as db:
                api_key = _load_api_key(db, tenant_id, key_hash)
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

        result = await asyncio.to_thread(
            _run_non_stream_chat,
            tenant_id,
            key_hash,
            payload,
            session_id,
            agent_name,
            asyncio.get_running_loop(),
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
