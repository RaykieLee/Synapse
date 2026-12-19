"""Non-realtime audio, authenticated in Synapse and routed by Model Gateway."""

import math
import uuid
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Depends, File, Form, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from app.core.bounded_request import BoundedRequestRoute
from app.core.media_validation import (
    AUDIO_BYTES,
    AUDIO_OUTPUT_BYTES,
    matches_magic,
    validate_media,
)
from app.modules.agentscope.application.credential_service import (
    decode_bound_gateway_key,
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
    UpstreamUnavailableError,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.modules.gateway.public_api.chat import (
    KEY_TENANT_HEADER,
    KEY_WORKSPACE_HEADER,
    openai_gateway_url,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceUnitOfWork,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/audio",
    tags=["agentscope"],
    route_class=BoundedRequestRoute,
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


class TranscriptionPublic(BaseModel):
    text: str
    language: str | None
    duration_ms: int | None
    request_id: str


class SpeechRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    text: str = Field(min_length=1, max_length=4096)
    voice: str = Field(default="alloy", min_length=1, max_length=120)
    model: str = Field(default="tts-1", min_length=1, max_length=160)
    credential_id: uuid.UUID | None = None
    format: Literal["mp3", "wav"] = "mp3"


async def _forward(
    session,
    workspace,
    gateway,
    request_id,
    credential_id,
    endpoint,
    *,
    json=None,
    data=None,
    files=None,
):
    base = openai_gateway_url().rstrip("/")
    if not base:
        raise UpstreamUnavailableError("模型网关未配置", code="GATEWAY_NOT_CONFIGURED")
    if credential_id is None:
        session.close()
        issued = await gateway.issue_workspace_route_execution_token(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            request_id=request_id,
        )
    else:
        with WorkspaceUnitOfWork(
            session, tenant_id=workspace.tenant_id, workspace_id=workspace.workspace_id
        ):
            credential = resolve_visible_credential_in_uow(
                session, workspace=workspace, credential_id=credential_id
            )
            key = decode_bound_gateway_key(credential)
        session.close()
        issued = await gateway.issue_execution_token(
            api_key=key,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            request_id=request_id,
        )
    headers = {
        "Authorization": f"Bearer {issued.execution_token}",
        KEY_TENANT_HEADER: str(workspace.tenant_id),
        KEY_WORKSPACE_HEADER: str(workspace.workspace_id),
        "X-Request-ID": request_id,
    }
    try:
        async with httpx.AsyncClient(
            timeout=75, follow_redirects=False, trust_env=False
        ) as client:
            async with client.stream(
                "POST",
                f"{base}/audio/{endpoint}",
                headers=headers,
                json=json,
                data=data,
                files=files,
            ) as result:
                if not result.is_success:
                    raise UpstreamUnavailableError(
                        "模型网关无法处理音频，请检查模型与权限",
                        status_code=502,
                        code="GATEWAY_AUDIO_ERROR",
                    )
                content = bytearray()
                limit = (
                    1024 * 1024 if endpoint == "transcriptions" else AUDIO_OUTPUT_BYTES
                )
                async for chunk in result.aiter_bytes():
                    if len(content) + len(chunk) > limit:
                        raise ValueError("Audio response too large")
                    content.extend(chunk)
                return httpx.Response(
                    result.status_code, content=bytes(content), headers=result.headers
                )
    except (httpx.HTTPError, ValueError) as exc:
        raise UpstreamUnavailableError(
            "模型网关音频服务不可用", status_code=502, code="GATEWAY_AUDIO_ERROR"
        ) from exc


@router.post("/transcriptions", response_model=TranscriptionPublic)
async def transcribe(
    workspace: CurrentWorkspace,
    session: SessionDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
    file: Annotated[UploadFile, File()],
    model: Annotated[str, Form(min_length=1, max_length=160)] = "whisper-1",
    credential_id: Annotated[uuid.UUID | None, Form()] = None,
) -> TranscriptionPublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    try:
        try:
            data = await file.read(AUDIO_BYTES + 1)
            name, mime = file.filename or "", file.content_type or ""
            validate_media(name, mime, data, audio=True)
        except ValueError as exc:
            raise AgentScopeValidationError(
                str(exc), code="INVALID_AUDIO_UPLOAD"
            ) from exc
        finally:
            await file.close()
        result = await _forward(
            session,
            workspace,
            gateway,
            request_id,
            credential_id,
            "transcriptions",
            data={"model": model},
            files={"file": (name, data, mime)},
        )
        try:
            body = result.json()
            if not isinstance(body, dict) or not isinstance(body.get("text"), str):
                raise ValueError("Missing text")
            language = body.get("language")
            duration = body.get("duration")
            duration_ms = body.get("duration_ms")
            if type(duration_ms) is not int or not 0 <= duration_ms < 2**31:
                duration_ms = (
                    round(duration * 1000)
                    if type(duration) in (int, float)
                    and 0 <= duration < 2**31 / 1000
                    and math.isfinite(duration)
                    else None
                )
            return TranscriptionPublic(
                text=body["text"],
                language=language if isinstance(language, str) else None,
                duration_ms=duration_ms,
                request_id=request_id,
            )
        except (ValueError, UnicodeError) as exc:
            raise UpstreamUnavailableError(
                "转写响应无效", status_code=502, code="GATEWAY_AUDIO_ERROR"
            ) from exc
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post(
    "/speech",
    response_class=Response,
    responses={
        200: {
            "content": {
                mime: {"schema": {"type": "string", "format": "binary"}}
                for mime in ("audio/mpeg", "audio/wav")
            }
        }
    },
)
async def speech(
    body: SpeechRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    try:
        result = await _forward(
            session,
            workspace,
            gateway,
            request_id,
            body.credential_id,
            "speech",
            json={
                "input": body.text,
                "voice": body.voice,
                "model": body.model,
                "response_format": body.format,
            },
        )
        mime = "audio/wav" if body.format == "wav" else "audio/mpeg"
        if not matches_magic(mime, result.content):
            raise UpstreamUnavailableError(
                "朗读响应无效", status_code=502, code="GATEWAY_AUDIO_ERROR"
            )
        return Response(
            result.content,
            media_type=mime,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "X-Request-ID": request_id,
            },
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
