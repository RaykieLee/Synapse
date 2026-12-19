"""Authenticated, fail-closed HTTP bridge to the native AgentScope service."""

import hashlib
import json
import os
import re
from collections.abc import AsyncIterator

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse

from app.modules.agentscope.domain.resource_scope import (
    resolve_request_id,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.runtime.signature import build_signed_headers
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceContext,
    require_module_access,
    require_workspace_write,
    workspace_actor_has_module_access,
)

router = APIRouter(
    prefix="/ai/native",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)
ID = r"[A-Za-z0-9_-]{1,128}"
MAX_BODY = 1024 * 1024
# Native API operations intentionally enabled in the first release.
# Never expose arbitrary upstream paths or the workspace-management API.
RULES = (
    (r"agent/", {"GET": "read", "POST": "configure"}),
    (r"agent/schema/v2", {"GET": "read"}),
    (rf"agent/{ID}", {"PATCH": "configure", "DELETE": "configure"}),
    (r"credential/", {"GET": "read", "POST": "configure"}),
    (r"credential/schemas", {"GET": "read"}),
    (rf"credential/{ID}", {"PATCH": "configure", "DELETE": "configure"}),
    (r"sessions/", {"GET": "read", "POST": "execute"}),
    (rf"sessions/{ID}", {"PATCH": "execute", "DELETE": "execute"}),
    (rf"sessions/{ID}/(?:messages|status|stream)", {"GET": "read"}),
    (rf"sessions/{ID}/interrupt", {"POST": "execute"}),
    (r"chat/", {"POST": "execute"}),
    (r"chat/queue", {"GET": "read"}),
    (rf"chat/queue/{ID}", {"DELETE": "execute"}),
)
QUERY_KEYS = {
    "agent_id",
    "session_id",
    "before",
    "limit",
    "offset",
    "page",
    "page_size",
    "cursor",
    "after",
}


def scoped_identity(workspace: WorkspaceContext) -> str:
    """No browser-supplied owner identifiers or cross-workspace sharing."""
    value = f"{workspace.tenant_id}:{workspace.workspace_id}:{workspace.user_id}"
    return hashlib.sha256(value.encode()).hexdigest()


def required_permission(path: str, method: str) -> str:
    for pattern, methods in RULES:
        if re.fullmatch(pattern, path) and method in methods:
            return methods[method]
    raise HTTPException(404, "Native AgentScope operation is not enabled")


def normalize_payload(path: str, payload: object) -> dict:
    if not isinstance(payload, dict):
        raise HTTPException(422, "Expected a JSON object")

    def reject_fields(value: object) -> None:
        if isinstance(value, dict):
            for key, item in value.items():
                if key in {"workspace_id", "owner_id", "user_id", "cwd"}:
                    raise HTTPException(
                        422, "Explicit resource ownership/binding is forbidden"
                    )
                reject_fields(item)
        elif isinstance(value, list):
            for item in value:
                reject_fields(item)

    reject_fields(payload)
    if path == "agent/" or re.fullmatch(rf"agent/{ID}", path):
        if set(payload) - {"name", "system_prompt"}:
            raise HTTPException(422, "Only name and system_prompt are enabled")
    if path == "credential/" or re.fullmatch(rf"credential/{ID}", path):
        data = payload.get("data")
        if (
            not isinstance(data, dict)
            or data.get("type") != "openai_credential"
            or set(data) - {"type", "name", "api_key"}
            or not isinstance(data.get("api_key"), str)
            or not data["api_key"].strip()
        ):
            raise HTTPException(422, "Use an OpenAI-compatible Synapse Gateway key")
        # All model traffic goes through the platform gateway. No arbitrary URL.
        base_url = os.environ.get("AGENTSCOPE_MODEL_BASE_URL", "")
        if not base_url:
            raise HTTPException(503, "Agent model gateway is not configured")
        payload = {"data": {**data, "base_url": base_url}}
    if path == "sessions/" or re.fullmatch(rf"sessions/{ID}", path):
        allowed = {"agent_id", "name", "chat_model_config"}
        if set(payload) - allowed:
            raise HTTPException(422, "Only native text chat configuration is enabled")
        config = payload.get("chat_model_config")
        if config is not None:
            if (
                not isinstance(config, dict)
                or set(config)
                - {"type", "credential_id", "model", "model_class", "parameters"}
                or config.get("type") != "openai_credential"
                or config.get("model_class", "openai_chat") != "openai_chat"
                or config.get("parameters", {}) != {}
            ):
                raise HTTPException(422, "Only Gateway OpenAI chat models are enabled")
    if path == "chat/":
        msg = payload.get("input")
        if (
            set(payload) - {"agent_id", "session_id", "input"}
            or not isinstance(msg, dict)
            or set(msg) - {"name", "role", "content"}
            or msg.get("role") != "user"
            or not isinstance(msg.get("content"), list)
            or not msg["content"]
            or any(
                not isinstance(block, dict)
                or set(block) != {"type", "text"}
                or block["type"] != "text"
                or not isinstance(block["text"], str)
                for block in msg["content"]
            )
        ):
            raise HTTPException(422, "Only plain user text messages are enabled")
    return payload


async def bounded_json(request: Request) -> dict:
    if (
        request.headers.get("content-type", "").split(";")[0].lower()
        != "application/json"
    ):
        raise HTTPException(415, "JSON required")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_BODY:
            raise HTTPException(413, "Agent request is too large")
    try:
        return normalize_payload(request.path_params["path"], json.loads(body))
    except (ValueError, UnicodeError, RecursionError):
        raise HTTPException(422, "Invalid JSON") from None


@router.api_route(
    "/{path:path}",
    methods=["GET", "POST", "PATCH", "DELETE"],
    include_in_schema=False,
)
async def native_proxy(
    path: str,
    request: Request,
    workspace: CurrentWorkspace,
    session: SessionDep,
) -> Response:
    permission = required_permission(path, request.method)
    if request.method != "GET":
        require_workspace_write(workspace)
    if permission != "read" and not workspace_actor_has_module_access(
        session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        user_id=workspace.user_id,
        module_code="agentscope",
        permission_code=f"agent:{permission}",
        write=True,
    ):
        raise HTTPException(403, "Agent operation is forbidden")
    if any(key not in QUERY_KEYS for key in request.query_params):
        raise HTTPException(422, "Unsupported query parameter")

    url = os.environ.get("AGENTSCOPE_SERVICE_URL", "").rstrip("/")
    token = os.environ.get("AGENTSCOPE_INTERNAL_TOKEN", "")
    if not url or len(token) < 32:
        raise HTTPException(503, "AgentScope service is not configured")
    request_id = resolve_request_id(request.headers.get("x-request-id"))
    extra_headers = {
        "Accept": request.headers.get("accept", "application/json"),
    }
    if "last-event-id" in request.headers:
        extra_headers["Last-Event-ID"] = request.headers["last-event-id"]
    body_bytes = b""
    content_arg: bytes | None = None
    if request.method in {"POST", "PATCH"}:
        # Interrupt/steer can be called without a body.
        if not path.endswith("/interrupt"):
            normalized = await bounded_json(request)
            body_bytes = json.dumps(
                normalized, separators=(",", ":"), ensure_ascii=False
            ).encode("utf-8")
            content_arg = body_bytes
            extra_headers["Content-Type"] = "application/json"

    query_pairs = list(request.query_params.multi_items())
    headers = build_signed_headers(
        secret=token,
        method=request.method,
        path=f"/{path}",
        query=query_pairs,
        body_bytes=body_bytes,
        runtime_owner_id=scoped_identity(workspace),
        workspace_owner_id=workspace_owner_id(
            workspace.tenant_id, workspace.workspace_id
        ),
        tenant_id=str(workspace.tenant_id),
        workspace_id=str(workspace.workspace_id),
        actor_user_id=str(workspace.user_id),
        request_id=request_id,
        extra_headers=extra_headers,
    )
    # Do not hold a platform DB connection during a long-lived SSE subscription.
    session.close()
    client = httpx.AsyncClient(
        timeout=httpx.Timeout(30.0, read=None if path.endswith("/stream") else 60.0),
        follow_redirects=False,
        trust_env=False,
    )
    try:
        upstream = await client.send(
            client.build_request(
                request.method,
                f"{url}/{path}",
                params=query_pairs,
                headers=headers,
                content=content_arg,
            ),
            stream=True,
        )
    except httpx.HTTPError:
        await client.aclose()
        raise HTTPException(503, "AgentScope service unavailable") from None

    content_type = upstream.headers.get("content-type", "application/json")
    if upstream.is_redirect:
        await upstream.aclose()
        await client.aclose()
        raise HTTPException(502, "Unexpected AgentScope redirect")
    if content_type.startswith("text/event-stream") and upstream.is_success:

        async def events() -> AsyncIterator[bytes]:
            try:
                async for chunk in upstream.aiter_bytes():
                    yield chunk
            finally:
                await upstream.aclose()
                await client.aclose()

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
                "X-Request-ID": request_id,
            },
        )
    try:
        if upstream.is_error and path.startswith("credential"):
            return Response(
                content=json.dumps({"detail": "Credential operation rejected"}),
                status_code=upstream.status_code,
                media_type="application/json",
                headers={"X-Request-ID": request_id},
            )
        return Response(
            content=await upstream.aread(),
            status_code=upstream.status_code,
            headers={"Content-Type": content_type, "X-Request-ID": request_id},
        )
    finally:
        await upstream.aclose()
        await client.aclose()
