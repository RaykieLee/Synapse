from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import urllib.parse
import uuid
from typing import Annotated, Any, Literal

from fastapi import (
    APIRouter,
    File,
    Form,
    Header,
    HTTPException,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.bounded_request import BoundedRequestRoute
from app.core.config import settings
from app.core.media_validation import AUDIO_BYTES, validate_media
from app.modules.gateway.application import admin_service
from app.modules.gateway.application.audio_routing import AudioUpload, forward_audio
from app.modules.gateway.application.routing_service import (
    execute_embeddings,
    execute_non_stream_chat,
    execute_rerank,
    prepare_stream_chat,
    resolve_candidates,
)
from app.modules.gateway.application.schemas import (
    TraceSpanIngestRequest,
    TraceSpanIngestResponse,
)
from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.domain.execution_token import (
    EXECUTION_TOKEN_PREFIX,
    ExecutionTokenError,
    verify_execution_token,
)
from app.modules.gateway.infrastructure.database import (
    gateway_tenant_session,
    resolve_api_key_tenant_id,
)
from app.modules.gateway.infrastructure.models import ApiKey, Provider, RouteGroup
from app.modules.gateway.infrastructure.redis_store import gateway_runtime_state
from app.modules.gateway.public_api.chat import KEY_TENANT_HEADER, KEY_WORKSPACE_HEADER

router = APIRouter(tags=["gateway-openai"])
audio_router = APIRouter(route_class=BoundedRequestRoute)
logger = logging.getLogger(__name__)
_SAFE_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_SAFE_TRACE_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
_SAFE_SPAN_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,32}$")
_TRACEPARENT_RE = re.compile(
    r"^00-([0-9a-fA-F]{32})-([0-9a-fA-F]{16})-[0-9a-fA-F]{2}$"
)


def _resolve_request_id(x_request_id: str | None) -> str:
    if x_request_id:
        cleaned = x_request_id.strip()
        if _SAFE_REQUEST_ID_RE.fullmatch(cleaned):
            return cleaned
    return f"req_{uuid.uuid4().hex[:16]}"


def _resolve_session_id(x_session_id: str | None, payload: dict[str, Any]) -> str:
    raw = (x_session_id or "").strip()
    if not raw:
        raw = str(payload.get("user") or "").strip()
    return (raw or "default")[:120]


def _decode_agent_name(x_agent_name: str | None) -> str:
    if not x_agent_name:
        return ""
    try:
        return urllib.parse.unquote(x_agent_name).strip()[:80]
    except Exception:
        return x_agent_name.strip()[:80]


def _resolve_trace_context(
    x_trace_id: str | None,
    x_span_id: str | None,
    x_parent_span_id: str | None,
    x_reply_id: str | None,
    traceparent: str | None,
) -> tuple[str | None, str | None, str | None, str | None]:
    trace_id: str | None = None
    span_id: str | None = None
    parent_span_id: str | None = None
    reply_id: str | None = None

    if x_trace_id:
        cleaned = x_trace_id.strip()
        if _SAFE_TRACE_ID_RE.fullmatch(cleaned):
            trace_id = cleaned
    if x_span_id:
        cleaned = x_span_id.strip()
        if _SAFE_SPAN_ID_RE.fullmatch(cleaned):
            span_id = cleaned
    if x_parent_span_id:
        cleaned = x_parent_span_id.strip()
        if _SAFE_SPAN_ID_RE.fullmatch(cleaned):
            parent_span_id = cleaned
    if x_reply_id:
        cleaned = x_reply_id.strip()
        if cleaned:
            reply_id = cleaned[:80]

    if traceparent and (trace_id is None or span_id is None):
        match = _TRACEPARENT_RE.fullmatch(traceparent.strip())
        if match:
            if trace_id is None:
                trace_id = match.group(1).lower()
            if span_id is None:
                span_id = match.group(2).lower()

    return trace_id, span_id, parent_span_id, reply_id


def _extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization header")
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer" or not parts[1].strip():
        raise HTTPException(status_code=401, detail="Invalid Authorization header")
    return parts[1].strip()


def _resolve_execution_token_workspace(
    authorization: str | None,
    expected_workspace_id: uuid.UUID | None,
) -> uuid.UUID | None:
    if not authorization:
        return expected_workspace_id
    parts = authorization.strip().split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        return expected_workspace_id
    raw = parts[1].strip()
    if not raw.startswith(EXECUTION_TOKEN_PREFIX):
        return expected_workspace_id
    try:
        claims = verify_execution_token(raw, secret=settings.GATEWAY_INTERNAL_SECRET)
    except ExecutionTokenError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    if expected_workspace_id is not None and claims.workspace_id != expected_workspace_id:
        raise HTTPException(
            status_code=403, detail="Execution token is not valid for this workspace"
        )
    return claims.workspace_id


def _resolve_tenant_and_key_hash(
    authorization: str | None, expected_tenant_id: uuid.UUID | None = None,
) -> tuple[uuid.UUID, str]:
    raw_key = _extract_bearer_token(authorization)
    if raw_key.startswith(EXECUTION_TOKEN_PREFIX):
        try:
            claims = verify_execution_token(
                raw_key, secret=settings.GATEWAY_INTERNAL_SECRET
            )
        except ExecutionTokenError as exc:
            raise HTTPException(status_code=401, detail=str(exc)) from exc
        if expected_tenant_id is not None and claims.tenant_id != expected_tenant_id:
            raise HTTPException(
                status_code=401, detail="Invalid or disabled API key"
            )
        return claims.tenant_id, claims.key_hash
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


def _reserve_tokens(db, key, payload):
    # The conservative reservation is retained on disconnects and ambiguous failures.
    if payload is None or not isinstance(payload.get("messages"), list):
        raise HTTPException(422, "Monthly budgets require bounded text requests")
    messages = payload["messages"]
    limit = payload.get("max_completion_tokens", payload.get("max_tokens"))
    if (
        type(limit) is not int
        or not 1 <= limit <= 131072
        or payload.get("n", 1) != 1
        or payload.get("best_of", 1) != 1
        or any(
            not isinstance(m, dict) or not isinstance(m.get("content"), str)
            for m in messages
        )
        or ("max_completion_tokens" in payload and "max_tokens" in payload)
        or any(field in payload for field in ("audio", "modalities", "extra_body"))
    ):
        raise HTTPException(422, "Provide a single bounded text completion")
    charge = (
        len(json.dumps(payload, ensure_ascii=False, allow_nan=False).encode())
        + 64
        + 16 * len(messages)
        + limit
    )
    result = db.execute(
        text("""
        WITH period AS (SELECT to_char(now() AT TIME ZONE 'UTC','YYYY-MM') AS month)
        UPDATE gateway.api_keys AS k
        SET budget_month=p.month, reserved_monthly=
          (CASE WHEN k.budget_month=p.month THEN k.reserved_monthly ELSE 0 END)+:charge
        FROM period p
        WHERE k.tenant_id=:tenant AND k.id=:id AND k.enabled
          AND (CASE WHEN k.budget_month=p.month THEN k.reserved_monthly ELSE 0 END)+:charge <= k.token_quota_monthly
        RETURNING k.id
    """),
        {"charge": charge, "tenant": key.tenant_id, "id": key.id},
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(429, "Monthly token budget exhausted")
    receipt = uuid.uuid4()
    db.execute(
        text("""
        INSERT INTO gateway.token_reservations(id,tenant_id,key_id,month,reserved)
        SELECT :receipt,tenant_id,id,budget_month,:charge FROM gateway.api_keys WHERE id=:key
    """),
        {"receipt": receipt, "key": key.id, "charge": charge},
    )
    db.commit()
    return receipt


def _settle(tenant, receipt, actual):
    if not receipt or type(actual) is not int or not 0 <= actual < 10**15:
        return False
    with gateway_tenant_session(tenant) as db:
        row = db.execute(
            text("""
            UPDATE gateway.token_reservations SET actual=:actual,settled_at=now()
            WHERE id=:receipt AND tenant_id=:tenant AND actual IS NULL RETURNING key_id,month,reserved
        """),
            {"actual": actual, "receipt": receipt, "tenant": tenant},
        ).first()
        if not row:
            return False
        db.execute(
            text("""
            UPDATE gateway.api_keys SET reserved_monthly=reserved_monthly-:reserved+:actual
            WHERE id=:key AND tenant_id=:tenant AND budget_month=:month
        """),
            {
                "key": row.key_id,
                "tenant": tenant,
                "month": row.month,
                "reserved": row.reserved,
                "actual": actual,
            },
        )
        db.commit()
        return True


async def _finish_usage(tenant, receipt, usage):
    if not receipt or not isinstance(usage, dict):
        return
    actual = usage.get("total_tokens")
    if type(actual) is int and actual > 0:
        await asyncio.to_thread(_settle, tenant, receipt, actual)


async def _meter_stream(gen, tenant, receipt):
    usage = None
    complete = False
    failed = False
    async for frame in gen:
        if receipt:
            try:
                payload = frame.decode() if isinstance(frame, bytes) else frame
                for line in payload.splitlines():
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        complete = True
                    else:
                        chunk = json.loads(data)
                        failed = failed or "error" in chunk
                        usage = chunk.get("usage") or usage
            except ValueError, TypeError, AttributeError:
                failed = True
        yield frame
    if complete and not failed:
        await _finish_usage(tenant, receipt, usage)


def _enforce_rate_limit(
    tenant_id: uuid.UUID,
    key_hash: str,
    expected_workspace_id: uuid.UUID | None = None,
    payload: dict | None = None,
) -> uuid.UUID | None:
    with gateway_tenant_session(tenant_id) as db:
        api_key = _load_api_key(db, tenant_id, key_hash)
        if expected_workspace_id is not None and api_key.workspace_id not in (
            None,
            expected_workspace_id,
        ):
            raise HTTPException(
                status_code=403, detail="API key is not valid for this workspace"
            )
        key_id, rate_limit_rpm = api_key.id, api_key.rate_limit_rpm
        limited = api_key.token_quota_monthly is not None
    if not gateway_runtime_state.check_and_record_rpm(str(key_id), rate_limit_rpm):
        raise HTTPException(
            status_code=429,
            detail=f"Rate limit exceeded ({rate_limit_rpm} RPM)",
        )
    if limited:
        with gateway_tenant_session(tenant_id) as db:
            return _reserve_tokens(db, _load_api_key(db, tenant_id, key_hash), payload)
    return None


def _run_non_stream_chat(
    tenant_id: uuid.UUID,
    key_hash: str,
    payload: dict[str, Any],
    session_id: str,
    agent_name: str,
    upstream_loop: asyncio.AbstractEventLoop,
    trace_id: str | None = None,
    span_id: str | None = None,
    parent_span_id: str | None = None,
    reply_id: str | None = None,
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
                trace_id=trace_id,
                span_id=span_id,
                parent_span_id=parent_span_id,
                reply_id=reply_id,
            )
        )


def _run_ingest_trace_spans(
    tenant_id: uuid.UUID,
    key_hash: str,
    expected_workspace_id: uuid.UUID | None,
    body: TraceSpanIngestRequest,
) -> int:
    with gateway_tenant_session(tenant_id) as db:
        api_key = _load_api_key(db, tenant_id, key_hash)
        if expected_workspace_id is not None and api_key.workspace_id not in (
            None,
            expected_workspace_id,
        ):
            raise HTTPException(
                status_code=403, detail="API key is not valid for this workspace"
            )
        eff_workspace_id = expected_workspace_id or api_key.workspace_id
        try:
            return admin_service.ingest_trace_spans(
                db,
                tenant_id,
                body,
                workspace_id=eff_workspace_id,
                api_key_id=api_key.id,
            )
        except GatewayHttpError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


@router.get("/v1/models")
def list_v1_models(
    authorization: str | None = Header(default=None),
    x_synapse_key_tenant: uuid.UUID | None = Header(default=None, alias=KEY_TENANT_HEADER),
    x_synapse_key_workspace: uuid.UUID | None = Header(default=None, alias=KEY_WORKSPACE_HEADER),
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
) -> JSONResponse:
    trace_request_id = _resolve_request_id(x_request_id)
    effective_workspace_id = _resolve_execution_token_workspace(
        authorization, x_synapse_key_workspace
    )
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
        if effective_workspace_id is not None and api_key.workspace_id not in (None, effective_workspace_id):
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

        logger.info(
            "gateway.v1.models request_id=%s tenant_id=%s workspace_id=%s models=%d",
            trace_request_id,
            tenant_id,
            x_synapse_key_workspace,
            len(models_out),
        )
        return JSONResponse(
            content={"object": "list", "data": models_out},
            headers={"X-Request-ID": trace_request_id},
        )


@router.post("/v1/traces/spans", response_model=TraceSpanIngestResponse)
async def v1_ingest_trace_spans(
    body: TraceSpanIngestRequest,
    authorization: str | None = Header(default=None),
    x_synapse_key_tenant: uuid.UUID | None = Header(default=None, alias=KEY_TENANT_HEADER),
    x_synapse_key_workspace: uuid.UUID | None = Header(
        default=None, alias=KEY_WORKSPACE_HEADER
    ),
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
) -> JSONResponse:
    trace_request_id = _resolve_request_id(x_request_id)
    effective_workspace_id = _resolve_execution_token_workspace(
        authorization, x_synapse_key_workspace
    )
    tenant_id, key_hash = await asyncio.to_thread(
        _resolve_tenant_and_key_hash, authorization, x_synapse_key_tenant
    )
    ingested = await asyncio.to_thread(
        _run_ingest_trace_spans,
        tenant_id,
        key_hash,
        effective_workspace_id,
        body,
    )
    return JSONResponse(
        content={"ingested": ingested},
        headers={"X-Request-ID": trace_request_id},
    )


@router.post("/v1/chat/completions")
async def v1_chat_completions(
    request: Request,
    authorization: str | None = Header(default=None),
    x_session_id: str | None = Header(default=None, alias="X-Session-Id"),
    x_agent_name: str | None = Header(default=None, alias="X-Agent-Name"),
    x_trace_id: str | None = Header(default=None, alias="X-Trace-Id"),
    x_span_id: str | None = Header(default=None, alias="X-Span-Id"),
    x_parent_span_id: str | None = Header(default=None, alias="X-Parent-Span-Id"),
    x_reply_id: str | None = Header(default=None, alias="X-Reply-Id"),
    traceparent: str | None = Header(default=None, alias="traceparent"),
    x_synapse_key_tenant: uuid.UUID | None = Header(default=None, alias=KEY_TENANT_HEADER),
    x_synapse_key_workspace: uuid.UUID | None = Header(default=None, alias=KEY_WORKSPACE_HEADER),
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
):
    trace_request_id = _resolve_request_id(x_request_id)
    effective_workspace_id = _resolve_execution_token_workspace(
        authorization, x_synapse_key_workspace
    )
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

    receipt = await asyncio.to_thread(_enforce_rate_limit, tenant_id, key_hash, effective_workspace_id, payload)

    session_id = _resolve_session_id(x_session_id, payload)
    agent_name = _decode_agent_name(x_agent_name)
    trace_id, span_id, parent_span_id, reply_id = _resolve_trace_context(
        x_trace_id, x_span_id, x_parent_span_id, x_reply_id, traceparent
    )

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
                    trace_id=trace_id,
                    span_id=span_id,
                    parent_span_id=parent_span_id,
                    reply_id=reply_id,
                )
            logger.info(
                "gateway.v1.chat_completions request_id=%s gateway_request_id=%s tenant_id=%s workspace_id=%s model=%s stream=%s",
                trace_request_id,
                headers.get("X-Gateway-Request-Id"),
                tenant_id,
                x_synapse_key_workspace,
                payload.get("model"),
                True,
            )
            return StreamingResponse(
                _meter_stream(gen,tenant_id,receipt),
                media_type="text/event-stream",
                headers={
                    "Cache-Control": "no-cache",
                    "X-Accel-Buffering": "no",
                    "X-Request-ID": trace_request_id,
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
            trace_id,
            span_id,
            parent_span_id,
            reply_id,
        )
        logger.info(
            "gateway.v1.chat_completions request_id=%s gateway_request_id=%s tenant_id=%s workspace_id=%s model=%s stream=%s",
            trace_request_id,
            result["request_id"],
            tenant_id,
            x_synapse_key_workspace,
            result["model_id"],
            False,
        )
        await _finish_usage(tenant_id,receipt,result["response"].get("usage"))
        return JSONResponse(
            content=result["response"],
            headers={
                "X-Request-ID": trace_request_id,
                "X-Gateway-Request-Id": str(result["request_id"]),
                "X-Gateway-Provider": str(result["provider_slug"]),
                "X-Gateway-Model": str(result["model_id"]),
                "X-Gateway-Redactions": str(result["redaction_count"]),
            },
        )
    except GatewayHttpError as exc:
        if receipt and (getattr(exc,"before_dispatch",False) or exc.error_type=="redaction_error"):
            await asyncio.to_thread(_settle,tenant_id,receipt,0)
        logger.warning(
            "gateway.v1.chat_completions.error request_id=%s tenant_id=%s workspace_id=%s model=%s stream=%s status=%d error_type=%s",
            trace_request_id,
            tenant_id,
            x_synapse_key_workspace,
            payload.get("model"),
            stream,
            exc.status_code,
            exc.error_type,
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "message": exc.message,
                    "type": exc.error_type,
                }
            },
            headers={"X-Request-ID": trace_request_id},
        )


def _run_embeddings(
    tenant_id: uuid.UUID,
    key_hash: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    with gateway_tenant_session(tenant_id) as db:
        api_key = _load_api_key(db, tenant_id, key_hash)
        return asyncio.run(execute_embeddings(db, tenant_id, payload, api_key))


@router.post("/v1/embeddings")
async def v1_embeddings(
    request: Request,
    authorization: str | None = Header(default=None),
    x_synapse_key_tenant: uuid.UUID | None = Header(
        default=None, alias=KEY_TENANT_HEADER
    ),
    x_synapse_key_workspace: uuid.UUID | None = Header(
        default=None, alias=KEY_WORKSPACE_HEADER
    ),
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
) -> JSONResponse:
    trace_request_id = _resolve_request_id(x_request_id)
    effective_workspace_id = _resolve_execution_token_workspace(
        authorization, x_synapse_key_workspace
    )
    tenant_id, key_hash = await asyncio.to_thread(
        _resolve_tenant_and_key_hash, authorization, x_synapse_key_tenant
    )
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON request body") from exc
    if not isinstance(payload, dict) or not payload.get("model"):
        raise HTTPException(status_code=400, detail="Field 'model' is required")

    await asyncio.to_thread(
        _enforce_rate_limit, tenant_id, key_hash, effective_workspace_id
    )
    try:
        result = await asyncio.to_thread(
            _run_embeddings, tenant_id, key_hash, payload
        )
    except GatewayHttpError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"message": exc.message, "type": exc.error_type}},
            headers={"X-Request-ID": trace_request_id},
        )

    provider_slug = str(result.pop("_provider_slug", ""))
    model_id = str(result.pop("_model_id", payload.get("model", "")))
    return JSONResponse(
        content=result,
        headers={
            "X-Request-ID": trace_request_id,
            "X-Gateway-Provider": provider_slug,
            "X-Gateway-Model": model_id,
        },
    )


def _run_rerank(
    tenant_id: uuid.UUID,
    key_hash: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    with gateway_tenant_session(tenant_id) as db:
        api_key = _load_api_key(db, tenant_id, key_hash)
        return asyncio.run(execute_rerank(db, tenant_id, payload, api_key))


@router.post("/v1/rerank")
async def v1_rerank(
    request: Request,
    authorization: str | None = Header(default=None),
    x_synapse_key_tenant: uuid.UUID | None = Header(
        default=None, alias=KEY_TENANT_HEADER
    ),
    x_synapse_key_workspace: uuid.UUID | None = Header(
        default=None, alias=KEY_WORKSPACE_HEADER
    ),
    x_request_id: str | None = Header(default=None, alias="X-Request-ID"),
) -> JSONResponse:
    trace_request_id = _resolve_request_id(x_request_id)
    effective_workspace_id = _resolve_execution_token_workspace(
        authorization, x_synapse_key_workspace
    )
    tenant_id, key_hash = await asyncio.to_thread(
        _resolve_tenant_and_key_hash, authorization, x_synapse_key_tenant
    )
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON request body") from exc
    if not isinstance(payload, dict) or not payload.get("model"):
        raise HTTPException(status_code=400, detail="Field 'model' is required")

    await asyncio.to_thread(
        _enforce_rate_limit, tenant_id, key_hash, effective_workspace_id
    )
    try:
        result = await asyncio.to_thread(
            _run_rerank, tenant_id, key_hash, payload
        )
    except GatewayHttpError as exc:
        logger.warning(
            "gateway.v1.rerank.error request_id=%s tenant_id=%s workspace_id=%s model=%s status=%d error_type=%s",
            trace_request_id,
            tenant_id,
            x_synapse_key_workspace,
            payload.get("model"),
            exc.status_code,
            exc.error_type,
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"message": exc.message, "type": exc.error_type}},
            headers={"X-Request-ID": trace_request_id},
        )

    provider_slug = str(result.pop("_provider_slug", ""))
    model_id = str(result.pop("_model_id", payload.get("model", "")))
    logger.info(
        "gateway.v1.rerank request_id=%s tenant_id=%s workspace_id=%s model=%s provider=%s results=%d",
        trace_request_id,
        tenant_id,
        x_synapse_key_workspace,
        model_id,
        provider_slug,
        len(result.get("results") or []),
    )
    return JSONResponse(
        content=result,
        headers={
            "X-Request-ID": trace_request_id,
            "X-Gateway-Provider": provider_slug,
            "X-Gateway-Model": model_id,
        },
    )


class GatewaySpeechRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    input: str = Field(min_length=1, max_length=4096)
    model: str = Field(min_length=1, max_length=160)
    voice: str = Field(default="alloy", min_length=1, max_length=120)
    response_format: Literal["mp3", "wav"] = "mp3"


def _audio_candidates(tenant_id: uuid.UUID, key_hash: str, model: str):
    with gateway_tenant_session(tenant_id) as db:
        key = _load_api_key(db, tenant_id, key_hash)
        return resolve_candidates(db, tenant_id, model, key)[1]


async def _execute_audio(request: Request, payload: dict[str, str], upload: AudioUpload | None = None):
    auth = request.headers.get("Authorization")
    try:
        tenant = uuid.UUID(value) if (value := request.headers.get(KEY_TENANT_HEADER)) else None
        workspace = uuid.UUID(value) if (value := request.headers.get(KEY_WORKSPACE_HEADER)) else None
    except ValueError as exc:
        raise HTTPException(422, "Invalid tenant or workspace header") from exc
    effective_workspace = _resolve_execution_token_workspace(auth, workspace)
    tenant_id, key_hash = await asyncio.to_thread(_resolve_tenant_and_key_hash, auth, tenant)
    await asyncio.to_thread(_enforce_rate_limit, tenant_id, key_hash, effective_workspace)
    request_id = _resolve_request_id(request.headers.get("X-Request-ID"))
    headers = {"Cache-Control": "no-store", "X-Request-ID": request_id, "X-Content-Type-Options": "nosniff"}
    try:
        candidates = await asyncio.to_thread(_audio_candidates, tenant_id, key_hash, payload["model"])
        result = await forward_audio(candidates, payload=payload, upload=upload)
    except GatewayHttpError as exc:
        return JSONResponse({"error": {"message": exc.message, "type": exc.error_type}}, status_code=exc.status_code, headers=headers)
    if isinstance(result, bytes):
        return Response(result, media_type="audio/wav" if payload["response_format"] == "wav" else "audio/mpeg", headers=headers)
    return JSONResponse(result, headers=headers)


@audio_router.post("/v1/audio/transcriptions")
async def v1_audio_transcriptions(
    request: Request, file: Annotated[UploadFile, File()],
    model: Annotated[str, Form(min_length=1, max_length=160)],
) -> Response:
    try:
        name, mime = file.filename or "", file.content_type or ""
        data = await file.read(AUDIO_BYTES + 1)
        validate_media(name, mime, data, audio=True)
    except ValueError as exc:
        raise HTTPException(422, "Invalid audio upload") from exc
    finally:
        await file.close()
    return await _execute_audio(request, {"model": model, "response_format": "verbose_json"}, AudioUpload(name, mime, data))


@audio_router.post("/v1/audio/speech", response_class=Response)
async def v1_audio_speech(request: Request, body: GatewaySpeechRequest) -> Response:
    return await _execute_audio(request, body.model_dump())


router.include_router(audio_router)
