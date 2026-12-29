"""HTTP/SSE adapter implementing AgentRuntimePort and Model Gateway client."""

from __future__ import annotations

import json
import os
import re
import uuid
from collections.abc import AsyncIterator, Mapping, Sequence
from typing import Any

import httpx

from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    GatewayModelItem,
    GatewayRouteGroupItem,
    RuntimeAgentPayload,
    RuntimeAgentResult,
    RuntimeConfirmResult,
    RuntimeCredentialPayload,
    RuntimeCredentialResult,
    RuntimeMessageRecord,
    RuntimeRequestContext,
    RuntimeSessionPayload,
    RuntimeSessionResult,
    RuntimeStreamHandle,
    RuntimeToolExecutionResult,
)
from app.modules.agentscope.application.workspace_assembly import (
    MountOutcome,
    MountSnapshot,
)
from app.modules.agentscope.domain.media import scrub_native_media
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
    ApprovalExpiredError,
    CredentialValidationError,
    ResourceConflictError,
    ResourceNotFoundError,
    UpstreamUnavailableError,
)
from app.modules.agentscope.infrastructure.runtime.signature import (
    build_signed_headers,
)
from app.modules.gateway.public_api.chat import (
    KEY_TENANT_HEADER,
    KEY_WORKSPACE_HEADER,
    openai_gateway_url,
)
from app.modules.gateway.public_api.execution_tokens import (
    INTERNAL_EXECUTION_TOKEN_PATH,
    GatewayExecutionToken,
    gateway_base_url,
    gateway_internal_secret,
)


def _encode_json(payload: dict[str, Any] | None) -> bytes:
    if payload is None:
        return b""
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )


def _extract_error_message(response: httpx.Response, fallback: str) -> str:
    try:
        data = response.json()
    except ValueError:
        return fallback
    if isinstance(data, dict):
        for key in ("message", "detail"):
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return fallback


class HttpAgentScopeRuntimeClient(AgentRuntimePort):
    """Anti-corruption HTTP+SSE adapter targeting official AgentScope 2.0.13."""

    def _service_config(self) -> tuple[str, str]:
        url = os.environ.get("AGENTSCOPE_SERVICE_URL", "").strip().rstrip("/")
        token = os.environ.get("AGENTSCOPE_INTERNAL_TOKEN", "")
        if not url or len(token) < 32:
            raise UpstreamUnavailableError(
                "AgentScope service is not configured",
                code="AGENTSCOPE_NOT_CONFIGURED",
            )
        return url, token

    def _model_base_url(self) -> str:
        explicit = os.environ.get("AGENTSCOPE_MODEL_BASE_URL", "").strip()
        if explicit:
            return explicit
        gateway_v1 = openai_gateway_url().strip()
        if not gateway_v1:
            raise UpstreamUnavailableError(
                "Agent model gateway is not configured",
                code="GATEWAY_NOT_CONFIGURED",
            )
        return gateway_v1

    async def reconcile_workspace(
        self,
        ctx: RuntimeRequestContext,
        agent: str,
        session: str,
        desired: MountSnapshot,
    ) -> MountOutcome:
        data = await self._request_json(
            ctx=ctx,
            method="PUT",
            path="/synapse/workspace/mounts",
            query={"agent_id": agent, "session_id": session},
            payload=desired.model_dump(mode="json"),
            redact_errors=True,
            timeout_seconds=45,
        )
        return MountOutcome.model_validate(data)

    @staticmethod
    def _file_error(response: httpx.Response) -> AgentScopeError:
        try:
            detail = response.json().get("detail", {})
        except (ValueError, AttributeError):
            detail = {}
        if not isinstance(detail, dict):
            detail = {}
        return AgentScopeError(
            detail.get("message", "Workspace file operation rejected"),
            status_code=response.status_code,
            code=detail.get("code", "WORKSPACE_FILE_ERROR"),
        )

    async def workspace_file_json(
        self,
        ctx: RuntimeRequestContext,
        method: str,
        suffix: str,
        binding: tuple[str, str],
        path: str,
        payload: dict | None = None,
    ):
        return await self._request_json(
            ctx=ctx,
            method=method,
            path="/synapse/workspace/files" + suffix,
            query={"agent_id": binding[0], "session_id": binding[1], "path": path},
            payload=payload,
        )

    async def open_workspace_download(
        self, ctx: RuntimeRequestContext, binding: tuple[str, str], name: str
    ):
        base_url, secret = self._service_config()
        path = "/synapse/workspace/files/download"
        query = {"agent_id": binding[0], "session_id": binding[1], "path": name}
        headers = self._signed_headers(
            secret=secret, ctx=ctx, method="GET", path=path, query=query
        )
        client = httpx.AsyncClient(timeout=35, trust_env=False, follow_redirects=False)
        try:
            response = await client.send(
                client.build_request(
                    "GET", base_url + path, params=query, headers=headers
                ),
                stream=True,
            )
            if not response.is_success:
                await response.aread()
                raise self._file_error(response)
        except httpx.HTTPError:
            await client.aclose()
            raise UpstreamUnavailableError("Workspace download unavailable") from None
        except BaseException:
            await client.aclose()
            raise

        async def chunks():
            try:
                async for chunk in response.aiter_raw():
                    yield chunk
            finally:
                await client.aclose()

        return chunks(), response.headers.get("Content-Length")

    async def refresh_plugins(self, ctx: RuntimeRequestContext) -> dict[str, Any]:
        return await self._request_json(ctx=ctx,method="POST",path="/synapse/workspace/plugins/refresh",payload={},redact_errors=True)

    async def preflight_plugin(
        self, ctx: RuntimeRequestContext, data: bytes
    ) -> dict[str, Any]:
        return await self._request_json(
            ctx=ctx,
            method="POST",
            path="/synapse/workspace/plugins/preflight",
            multipart=("plugin.zip", data, "application/zip"),
            redact_errors=True,
        )

    async def hub_read(
        self, ctx: RuntimeRequestContext, path: str, query: dict | None = None
    ):
        return await self._request_json(
            ctx=ctx, method="GET", path="/hub/" + path, query=query, redact_errors=True
        )

    async def hub_render_mcp(self, ctx: RuntimeRequestContext, payload: dict):
        return await self._request_json(
            ctx=ctx,
            method="POST",
            path="/synapse/workspace/hub/render-mcp",
            payload=payload,
            redact_errors=True,
        )

    async def hub_skill_package(self, ctx: RuntimeRequestContext, payload: dict):
        return await self._request_json(
            ctx=ctx,
            method="POST",
            path="/synapse/workspace/hub/skill-package",
            payload=payload,
            redact_errors=True,
            timeout_seconds=45,
        )

    def _signed_headers(
        self,
        *,
        secret: str,
        ctx: RuntimeRequestContext,
        method: str,
        path: str,
        body_bytes: bytes = b"",
        query: Sequence[tuple[str, str]] | Mapping[str, str] | None = None,
        extra_headers: dict[str, str] | None = None,
    ) -> dict[str, str]:
        return build_signed_headers(
            secret=secret,
            method=method,
            path=path,
            query=query,
            body_bytes=body_bytes,
            runtime_owner_id=ctx.runtime_owner_id,
            workspace_owner_id=ctx.workspace_owner_id,
            tenant_id=str(ctx.tenant_id),
            workspace_id=str(ctx.workspace_id),
            actor_user_id=str(ctx.actor_user_id),
            request_id=ctx.request_id,
            tool_policy_json=ctx.tool_policy_json,
            bot_id=str(ctx.bot_id) if ctx.bot_id is not None else "",
            bot_memory_enabled=ctx.bot_memory_enabled,
            extra_headers=extra_headers,
        )

    async def _request_json(
        self,
        *,
        ctx: RuntimeRequestContext,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        query: Sequence[tuple[str, str]] | Mapping[str, str] | None = None,
        redact_errors: bool = False,
        allow_404_on_delete: bool = False,
        timeout_seconds: float = 30.0,
        multipart: tuple[str, bytes, str] | None = None,
    ) -> Any:
        base_url, secret = self._service_config()
        body_bytes = _encode_json(payload)
        extra: dict[str, str] = {"Accept": "application/json"}
        if multipart is not None:
            request = httpx.Request(
                method,
                base_url + path,
                files={"file": multipart},
                data={"content_type": multipart[2]},
            )
            body_bytes = request.read()
            extra["Content-Type"] = request.headers["Content-Type"]
        elif payload is not None:
            extra["Content-Type"] = "application/json"
        headers = self._signed_headers(
            secret=secret,
            ctx=ctx,
            method=method,
            path=path,
            body_bytes=body_bytes,
            query=query,
            extra_headers=extra,
        )
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(timeout_seconds),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                response = await client.request(
                    method,
                    f"{base_url}{path}",
                    headers=headers,
                    params=query,
                    content=body_bytes
                    if payload is not None or multipart is not None
                    else None,
                )
        except httpx.HTTPError as exc:
            raise UpstreamUnavailableError(
                "AgentScope service unavailable",
                details={"request_id": ctx.request_id},
            ) from exc

        if response.is_redirect:
            raise UpstreamUnavailableError(
                "Unexpected AgentScope redirect",
                status_code=502,
                details={"request_id": ctx.request_id},
            )
        if path.startswith("/synapse/workspace/files") and response.status_code in {
            400,
            404,
            409,
            413,
            415,
            422,
        }:
            raise self._file_error(response)
        if allow_404_on_delete and response.status_code == 404:
            return None
        if response.status_code == 404:
            raise ResourceNotFoundError(
                "Runtime resource not found",
                details={"request_id": ctx.request_id},
            )
        if response.status_code == 410:
            msg = _extract_error_message(response, "该工具审批请求已过期或会话已结束")
            raise ApprovalExpiredError(
                msg,
                details={"request_id": ctx.request_id},
            )
        if response.status_code == 409:
            msg = (
                "Resource operation conflicted"
                if redact_errors
                else _extract_error_message(response, "Runtime conflict")
            )
            raise ResourceConflictError(
                msg,
                details={"request_id": ctx.request_id},
            )
        if response.status_code in {400, 422}:
            msg = (
                "Credential operation rejected"
                if redact_errors
                else _extract_error_message(response, "Runtime rejected request")
            )
            raise AgentScopeValidationError(
                msg,
                details={"request_id": ctx.request_id},
            )
        if response.status_code >= 500 or not response.is_success:
            raise UpstreamUnavailableError(
                "AgentScope runtime request failed",
                status_code=502 if response.status_code >= 500 else 503,
                details={
                    "request_id": ctx.request_id,
                    "upstream_status": response.status_code,
                },
            )

        if response.status_code == 204 or not response.content:
            return {}
        try:
            return response.json()
        except ValueError as exc:
            raise UpstreamUnavailableError(
                "Invalid JSON response from AgentScope",
                status_code=502,
                details={"request_id": ctx.request_id},
            ) from exc

    async def read_agent_features(self, ctx, binding, resource, query=None):
        params = dict(query or {})
        if binding is None and resource == "memory":
            path = "/synapse/agent-features/memory"
        elif binding and resource in {"team", "observations", "messages"}:
            agent, session = binding
            params["agent_id"] = agent
            path = f"/synapse/agent-features/sessions/{session}"
            if resource == "messages":
                member = params.pop("member_id", "")
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", member):
                    raise AgentScopeValidationError(
                        "Invalid team session identifier",
                        code="INVALID_TEAM_SESSION_ID",
                    )
                path += f"/team/{member}/messages"
            else:
                path += f"/{resource}"
        else:
            raise ValueError("Invalid AgentScope feature binding")
        return await self._request_json(
            ctx=ctx, method="GET", path=path, query=params, redact_errors=True
        )

    async def write_agent_memory_card(
        self,
        ctx: RuntimeRequestContext,
        *,
        card_id: str,
        content: str,
    ) -> dict[str, Any]:
        return await self._request_json(
            ctx=ctx,
            method="POST",
            path="/synapse/agent-features/memory",
            payload={"id": card_id, "content": content},
            redact_errors=True,
        )

    async def delete_agent_memory_card(
        self,
        ctx: RuntimeRequestContext,
        *,
        card_id: str,
    ) -> dict[str, Any] | None:
        return await self._request_json(
            ctx=ctx,
            method="DELETE",
            path="/synapse/agent-features/memory",
            payload={"id": card_id},
            redact_errors=True,
            allow_404_on_delete=True,
        )

    async def create_agent(
        self,
        ctx: RuntimeRequestContext,
        payload: RuntimeAgentPayload,
    ) -> RuntimeAgentResult:
        data = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/agent/",
            payload={
                "name": payload.name,
                "system_prompt": payload.system_prompt,
                **(
                    {"chat_config": payload.chat_config.model_dump(exclude_none=True)}
                    if payload.chat_config is not None
                    else {}
                ),
            },
        )
        runtime_id = (
            str(data.get("id") or data.get("agent_id") or "")
            if isinstance(data, dict)
            else ""
        )
        if not runtime_id:
            raise UpstreamUnavailableError(
                "AgentScope did not return an agent id",
                status_code=502,
            )
        return RuntimeAgentResult(runtime_resource_id=runtime_id, raw=data)

    async def update_agent(
        self,
        ctx: RuntimeRequestContext,
        runtime_agent_id: str,
        payload: RuntimeAgentPayload,
    ) -> RuntimeAgentResult:
        data = await self._request_json(
            ctx=ctx,
            method="PATCH",
            path=f"/agent/{runtime_agent_id}",
            payload={
                "name": payload.name,
                "system_prompt": payload.system_prompt,
                **(
                    {"chat_config": payload.chat_config.model_dump(exclude_none=True)}
                    if payload.chat_config is not None
                    else {}
                ),
            },
        )
        return RuntimeAgentResult(
            runtime_resource_id=runtime_agent_id,
            raw=data if isinstance(data, dict) else {},
        )

    async def delete_agent(
        self,
        ctx: RuntimeRequestContext,
        runtime_agent_id: str,
    ) -> None:
        await self._request_json(
            ctx=ctx,
            method="DELETE",
            path=f"/agent/{runtime_agent_id}",
            allow_404_on_delete=True,
        )

    async def create_credential(
        self,
        ctx: RuntimeRequestContext,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult:
        base_url = self._model_base_url()
        data = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/credential/",
            payload={
                "data": {
                    "type": "openai_credential",
                    "name": payload.name,
                    "api_key": payload.api_key,
                    "base_url": base_url,
                }
            },
            redact_errors=True,
        )
        runtime_id = (
            str(data.get("id") or data.get("credential_id") or "")
            if isinstance(data, dict)
            else ""
        )
        if not runtime_id:
            raise UpstreamUnavailableError(
                "AgentScope did not return a credential id",
                status_code=502,
            )
        return RuntimeCredentialResult(runtime_credential_id=runtime_id, raw=data)

    async def update_credential(
        self,
        ctx: RuntimeRequestContext,
        runtime_credential_id: str,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult:
        base_url = self._model_base_url()
        data = await self._request_json(
            ctx=ctx,
            method="PATCH",
            path=f"/credential/{runtime_credential_id}",
            payload={
                "data": {
                    "type": "openai_credential",
                    "name": payload.name,
                    "api_key": payload.api_key,
                    "base_url": base_url,
                }
            },
            redact_errors=True,
        )
        return RuntimeCredentialResult(
            runtime_credential_id=runtime_credential_id,
            raw=data if isinstance(data, dict) else {},
        )

    async def delete_credential(
        self,
        ctx: RuntimeRequestContext,
        runtime_credential_id: str,
    ) -> None:
        await self._request_json(
            ctx=ctx,
            method="DELETE",
            path=f"/credential/{runtime_credential_id}",
            redact_errors=True,
            allow_404_on_delete=True,
        )

    def _session_body(self, payload: RuntimeSessionPayload) -> dict[str, Any]:
        body: dict[str, Any] = {
            "agent_id": payload.runtime_agent_id,
            "name": payload.name,
        }
        if payload.stable_workspace_id:
            body["workspace_id"] = payload.stable_workspace_id
        if payload.runtime_credential_id and payload.model:
            body["chat_model_config"] = {
                "type": "openai_credential",
                "credential_id": payload.runtime_credential_id,
                "model": payload.model,
                "model_class": "openai_chat",
                "parameters": {},
            }
        return body

    async def create_session(
        self,
        ctx: RuntimeRequestContext,
        payload: RuntimeSessionPayload,
    ) -> RuntimeSessionResult:
        data = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/sessions/",
            payload=self._session_body(payload),
        )
        runtime_id = (
            str(data.get("id") or data.get("session_id") or "")
            if isinstance(data, dict)
            else ""
        )
        if not runtime_id:
            raise UpstreamUnavailableError(
                "AgentScope did not return a session id",
                status_code=502,
            )
        status = str(data.get("status", "idle")) if isinstance(data, dict) else "idle"
        return RuntimeSessionResult(
            runtime_session_id=runtime_id,
            status=status,
            raw=data if isinstance(data, dict) else {},
        )

    async def update_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        payload: RuntimeSessionPayload,
        *,
        runtime_agent_id: str,
    ) -> RuntimeSessionResult:
        body: dict[str, Any] = {}
        if payload.name:
            body["name"] = payload.name
        if payload.runtime_credential_id and payload.model:
            body["chat_model_config"] = {
                "type": "openai_credential",
                "credential_id": payload.runtime_credential_id,
                "model": payload.model,
                "model_class": "openai_chat",
                "parameters": {},
            }
        data = await self._request_json(
            ctx=ctx,
            method="PATCH",
            path=f"/sessions/{runtime_session_id}",
            payload=body,
            query={"agent_id": runtime_agent_id},
        )
        status = str(data.get("status", "idle")) if isinstance(data, dict) else "idle"
        return RuntimeSessionResult(
            runtime_session_id=runtime_session_id,
            status=status,
            raw=data if isinstance(data, dict) else {},
        )

    async def delete_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> None:
        await self._request_json(
            ctx=ctx,
            method="DELETE",
            path=f"/sessions/{runtime_session_id}",
            query={"agent_id": runtime_agent_id},
            allow_404_on_delete=True,
        )

    async def list_session_messages(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> list[RuntimeMessageRecord]:
        data = await self._request_json(
            ctx=ctx,
            method="GET",
            path=f"/sessions/{runtime_session_id}/messages",
            query={"agent_id": runtime_agent_id},
        )
        raw_items: list[Any]
        if isinstance(data, list):
            raw_items = data
        elif isinstance(data, dict):
            candidate = data.get("items") or data.get("messages") or []
            raw_items = candidate if isinstance(candidate, list) else []
        else:
            raw_items = []

        messages: list[RuntimeMessageRecord] = []
        for idx, item in enumerate(raw_items):
            if not isinstance(item, dict):
                continue
            raw_content = item.get("content")
            if isinstance(raw_content, list):
                content = [c for c in raw_content if isinstance(c, dict)]
            elif isinstance(raw_content, str):
                content = [{"type": "text", "text": raw_content}]
            else:
                content = []
            messages.append(
                RuntimeMessageRecord(
                    id=str(item.get("id") or f"msg-{idx}"),
                    role=str(item.get("role") or "assistant"),
                    content=content,
                    name=str(item["name"]) if item.get("name") else None,
                    created_at=(
                        str(item["created_at"]) if item.get("created_at") else None
                    ),
                    finished_reason=item.get("finished_reason"),
                    metadata=(
                        dict(item["metadata"])
                        if isinstance(item.get("metadata"), dict)
                        else {}
                    ),
                )
            )
        return messages

    async def get_session_status(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> str:
        data = await self._request_json(
            ctx=ctx,
            method="GET",
            path=f"/sessions/{runtime_session_id}/status",
            query={"agent_id": runtime_agent_id},
        )
        if isinstance(data, dict) and data.get("status"):
            return str(data["status"])
        return "idle"

    async def get_session_input_result(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        message_id: str,
        *,
        runtime_agent_id: str,
    ) -> dict[str, Any]:
        result = await self._request_json(
            ctx=ctx,
            method="GET",
            path=f"/sessions/{runtime_session_id}/inputs/{message_id}/result",
            query={"agent_id": runtime_agent_id},
        )
        return result if isinstance(result, dict) else {}

    async def send_message(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        content: str,
        sender_name: str | None = None,
    ) -> dict[str, Any]:
        message_id = uuid.uuid4().hex
        input_msg: dict[str, Any] = {
            "id": message_id,
            "role": "user",
            "name": sender_name or "User",
            "content": [{"type": "text", "text": content}],
        }
        result = await self.send_chat_input(
            ctx,
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            input_payload=input_msg,
            client_builtin_tools=["AskUser"],
        )
        return {**result, "input_message_id": message_id}

    async def send_chat_input(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        input_payload: dict[str, Any],
        client_builtin_tools: Sequence[str] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "agent_id": runtime_agent_id,
            "session_id": runtime_session_id,
            "input": input_payload,
        }
        if client_builtin_tools:
            payload["client_builtin_tools"] = list(client_builtin_tools)
        data = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/chat/",
            payload=payload,
            timeout_seconds=60.0,
        )
        return data if isinstance(data, dict) else {}

    async def interrupt_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> bool:
        await self._request_json(
            ctx=ctx,
            method="POST",
            path=f"/sessions/{runtime_session_id}/interrupt",
            payload=None,
            query={"agent_id": runtime_agent_id},
        )
        return True

    async def open_session_stream(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
        last_event_id: str | None = None,
    ) -> RuntimeStreamHandle:
        base_url, secret = self._service_config()
        path = f"/sessions/{runtime_session_id}/stream"
        query: dict[str, str] = {"agent_id": runtime_agent_id}
        if last_event_id:
            query["after"] = last_event_id
        extra: dict[str, str] = {"Accept": "text/event-stream"}
        headers = self._signed_headers(
            secret=secret,
            ctx=ctx,
            method="GET",
            path=path,
            query=query,
            extra_headers=extra,
        )
        client = httpx.AsyncClient(
            timeout=httpx.Timeout(30.0, read=None),
            follow_redirects=False,
            trust_env=False,
        )
        try:
            upstream = await client.send(
                client.build_request(
                    "GET",
                    f"{base_url}{path}",
                    headers=headers,
                    params=query,
                ),
                stream=True,
            )
        except httpx.HTTPError as exc:
            await client.aclose()
            raise UpstreamUnavailableError(
                "AgentScope stream unavailable",
                details={"request_id": ctx.request_id},
            ) from exc

        if upstream.is_redirect or not upstream.is_success:
            status_code = upstream.status_code
            try:
                await upstream.aread()
            finally:
                await upstream.aclose()
                await client.aclose()
            if upstream.is_redirect:
                raise UpstreamUnavailableError(
                    "Unexpected AgentScope redirect",
                    status_code=502,
                    details={"request_id": ctx.request_id},
                )
            if status_code == 404:
                raise ResourceNotFoundError(
                    "Runtime session not found",
                    details={"request_id": ctx.request_id},
                )
            if status_code == 409:
                raise ResourceConflictError(
                    "Runtime stream conflict",
                    details={"request_id": ctx.request_id},
                )
            raise UpstreamUnavailableError(
                "AgentScope stream rejected request",
                status_code=502 if status_code >= 500 else 503,
                details={"request_id": ctx.request_id, "upstream_status": status_code},
            )

        async def _close() -> None:
            await upstream.aclose()
            await client.aclose()

        async def _iter_chunks() -> AsyncIterator[bytes]:
            try:
                async for line in upstream.aiter_lines():
                    if line.startswith("data: "):
                        try:
                            event = json.loads(line[6:])
                        except ValueError:
                            pass
                        else:
                            safe = scrub_native_media(event)
                            if safe != event:
                                line = "data: " + json.dumps(
                                    safe, ensure_ascii=False, separators=(",", ":")
                                )
                    yield (line + "\n").encode("utf-8")
            finally:
                await _close()

        return RuntimeStreamHandle(
            chunks=_iter_chunks(),
            headers={
                "X-Request-ID": upstream.headers.get("X-Request-ID", ctx.request_id),
            },
            aclose=_close,
        )

    @staticmethod
    def _tool_call_block(call: dict[str, Any]) -> dict[str, Any]:
        """Serialize a ToolCallBlock exactly as agentscope 2.0.13 expects."""
        block: dict[str, Any] = {
            "type": "tool_call",
            "id": str(call["id"]),
            "name": str(call["name"]),
            "input": str(call.get("input") or ""),
        }
        if call.get("state"):
            block["state"] = str(call["state"])
        if call.get("suggested_rules") is not None:
            block["suggested_rules"] = call["suggested_rules"]
        return block

    async def submit_user_confirm_result(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        reply_id: str,
        confirm_results: Sequence[RuntimeConfirmResult],
    ) -> dict[str, Any]:
        """Resume a parked tool call via native ``POST /chat/``.

        AgentScope 2.0.13 has no ``/sessions/{id}/approvals/{approval_id}``
        route; HITL results are submitted as a ``UserConfirmResultEvent``
        input that the WakeupDispatcher routes to the owning session.
        """
        results: list[dict[str, Any]] = []
        for result in confirm_results:
            entry: dict[str, Any] = {
                "confirmed": bool(result.confirmed),
                "tool_call": self._tool_call_block(
                    {
                        "id": result.tool_call.id,
                        "name": result.tool_call.name,
                        "input": result.tool_call.input,
                        "state": result.tool_call.state,
                        "suggested_rules": result.tool_call.suggested_rules,
                    }
                ),
            }
            if result.rules is not None:
                entry["rules"] = list(result.rules)
            results.append(entry)
        input_event: dict[str, Any] = {
            "type": "USER_CONFIRM_RESULT",
            "reply_id": reply_id,
            "confirm_results": results,
        }
        data = await self.send_chat_input(
            ctx,
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            input_payload=input_event,
            client_builtin_tools=["AskUser"],
        )
        return data if isinstance(data, dict) else {}

    async def submit_external_execution_result(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        reply_id: str,
        execution_results: Sequence[RuntimeToolExecutionResult],
    ) -> dict[str, Any]:
        """Submit a client-side tool answer via ``ExternalExecutionResultEvent``."""
        results: list[dict[str, Any]] = []
        for result in execution_results:
            block: dict[str, Any] = {
                "type": "tool_result",
                "id": result.id,
                "name": result.name,
                "output": result.output,
                "state": result.state,
            }
            if result.metadata:
                block["metadata"] = dict(result.metadata)
            results.append(block)
        input_event: dict[str, Any] = {
            "type": "EXTERNAL_EXECUTION_RESULT",
            "reply_id": reply_id,
            "execution_results": results,
        }
        data = await self.send_chat_input(
            ctx,
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            input_payload=input_event,
            client_builtin_tools=["AskUser"],
        )
        return data if isinstance(data, dict) else {}

    async def get_chat_queue(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
    ) -> list[dict[str, Any]]:
        data = await self._request_json(
            ctx=ctx,
            method="GET",
            path="/chat/queue",
            query={"agent_id": runtime_agent_id, "session_id": runtime_session_id},
        )
        items = data.get("items") if isinstance(data, dict) else None
        return [item for item in (items or []) if isinstance(item, dict)]

    async def reorder_chat_queue(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        item_ids: Sequence[str],
    ) -> list[dict[str, Any]]:
        return await self._chat_queue_mutation(
            ctx,
            method="PATCH",
            path="/chat/queue/order",
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            extra_payload={"item_ids": list(item_ids)},
        )

    async def steer_chat_queue_item(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        item_id: str,
        reply_id: str,
    ) -> list[dict[str, Any]]:
        return await self._chat_queue_mutation(
            ctx,
            method="POST",
            path=f"/chat/queue/{item_id}/steer",
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            extra_payload={"reply_id": reply_id},
        )

    async def update_chat_queue_item(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        item_id: str,
        input_payload: dict[str, Any],
    ) -> list[dict[str, Any]]:
        return await self._chat_queue_mutation(
            ctx,
            method="PATCH",
            path=f"/chat/queue/{item_id}",
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            extra_payload={"input": input_payload},
        )

    async def delete_chat_queue_item(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        item_id: str,
    ) -> list[dict[str, Any]]:
        data = await self._request_json(
            ctx=ctx,
            method="DELETE",
            path=f"/chat/queue/{item_id}",
            query={"agent_id": runtime_agent_id, "session_id": runtime_session_id},
        )
        items = data.get("items") if isinstance(data, dict) else None
        return [item for item in (items or []) if isinstance(item, dict)]

    async def _chat_queue_mutation(
        self,
        ctx: RuntimeRequestContext,
        *,
        method: str,
        path: str,
        runtime_agent_id: str,
        runtime_session_id: str,
        extra_payload: dict[str, Any],
    ) -> list[dict[str, Any]]:
        payload = {
            "agent_id": runtime_agent_id,
            "session_id": runtime_session_id,
            **extra_payload,
        }
        data = await self._request_json(
            ctx=ctx,
            method=method,
            path=path,
            payload=payload,
        )
        items = data.get("items") if isinstance(data, dict) else None
        return [item for item in (items or []) if isinstance(item, dict)]

    async def list_background_tasks(
        self,
        ctx: RuntimeRequestContext,
        *,
        session_id: str | None = None,
    ) -> list[dict[str, Any]]:
        query = {"session_id": session_id} if session_id else None
        data = await self._request_json(
            ctx=ctx,
            method="GET",
            path="/background-tasks",
            query=query,
        )
        tasks = data.get("tasks") if isinstance(data, dict) else None
        return [task for task in (tasks or []) if isinstance(task, dict)]

    async def get_background_task(
        self,
        ctx: RuntimeRequestContext,
        *,
        task_id: str,
        cancel: bool = False,
    ) -> dict[str, Any]:
        action = "cancel" if cancel else "detail"
        data = await self._request_json(
            ctx=ctx,
            method="POST" if cancel else "GET",
            path=f"/background-tasks/{task_id}/{action}",
        )
        return data if isinstance(data, dict) else {}


class HttpGatewayModelClient(GatewayModelClient):
    """Validates Synapse Gateway API keys and discovers real available models."""

    async def list_models(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayModelItem]:
        base = openai_gateway_url().rstrip("/")
        if not base:
            raise UpstreamUnavailableError(
                "Model Gateway URL is not configured",
                code="GATEWAY_NOT_CONFIGURED",
            )
        headers = {
            "Authorization": f"Bearer {api_key}",
            KEY_TENANT_HEADER: str(tenant_id),
            KEY_WORKSPACE_HEADER: str(workspace_id),
            "X-Request-ID": request_id,
            "Accept": "application/json",
        }
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(15.0),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                response = await client.get(f"{base}/models", headers=headers)
        except httpx.HTTPError as exc:
            raise UpstreamUnavailableError(
                "模型网关暂不可用，请稍后重试",
                code="GATEWAY_UNAVAILABLE",
                details={"request_id": request_id},
            ) from exc

        if 400 <= response.status_code < 500:
            raise CredentialValidationError(
                "模型网关校验未通过：密钥无效、已停用，或不属于当前租户/工作空间",
                details={
                    "request_id": request_id,
                    "gateway_status": response.status_code,
                },
            )
        if not response.is_success:
            raise UpstreamUnavailableError(
                "模型网关服务返回异常，请稍后重试",
                status_code=502,
                code="GATEWAY_ERROR",
                details={
                    "request_id": request_id,
                    "gateway_status": response.status_code,
                },
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise UpstreamUnavailableError(
                "模型网关返回了无效的响应格式",
                status_code=502,
                code="GATEWAY_INVALID_RESPONSE",
                details={"request_id": request_id},
            ) from exc

        raw_list: list[Any]
        if isinstance(payload, dict):
            candidate = payload.get("data")
            if candidate is None:
                candidate = payload.get("models")
            raw_list = candidate if isinstance(candidate, list) else []
        else:
            raw_list = []

        seen: set[str] = set()
        models: list[GatewayModelItem] = []
        for entry in raw_list:
            if not isinstance(entry, dict):
                continue
            model_id = str(entry.get("id") or entry.get("model") or "").strip()
            if not model_id or model_id in seen:
                continue
            seen.add(model_id)
            models.append(
                GatewayModelItem(
                    id=model_id,
                    owned_by=str(entry.get("owned_by") or ""),
                )
            )
        return models

    async def issue_execution_token(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        request_id: str,
        ttl_seconds: int = 300,
    ) -> GatewayExecutionToken:
        base = gateway_base_url().rstrip("/")
        secret = gateway_internal_secret()
        if not base or not secret:
            raise UpstreamUnavailableError(
                "Model Gateway internal token endpoint is not configured",
                code="GATEWAY_NOT_CONFIGURED",
            )
        headers = {
            "X-Gateway-Internal-Secret": secret,
            "X-Tenant-ID": str(tenant_id),
            "X-Workspace-ID": str(workspace_id),
            "X-Actor-User-ID": str(actor_user_id),
            "X-Request-ID": request_id,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(10.0),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                response = await client.post(
                    f"{base}{INTERNAL_EXECUTION_TOKEN_PATH}",
                    headers=headers,
                    json={"api_key": api_key, "ttl_seconds": ttl_seconds},
                )
        except httpx.HTTPError as exc:
            raise UpstreamUnavailableError(
                "模型网关暂不可用，无法签发执行令牌",
                code="GATEWAY_UNAVAILABLE",
                details={"request_id": request_id},
            ) from exc

        if 400 <= response.status_code < 500:
            raise CredentialValidationError(
                "模型网关拒绝签发短期执行令牌：凭据无效、已停用，或不属于当前工作空间",
                details={
                    "request_id": request_id,
                    "gateway_status": response.status_code,
                },
            )
        if not response.is_success:
            raise UpstreamUnavailableError(
                "模型网关签发执行令牌异常",
                status_code=502,
                code="GATEWAY_ERROR",
                details={"request_id": request_id},
            )
        data = response.json()
        return GatewayExecutionToken(
            execution_token=str(data["execution_token"]),
            key_id=str(data["key_id"]),
            expires_at=int(data["expires_at"]),
            ttl_seconds=int(data["ttl_seconds"]),
        )

    async def list_route_groups(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayRouteGroupItem]:
        base = gateway_base_url().rstrip("/")
        secret = gateway_internal_secret()
        if not base or not secret:
            raise UpstreamUnavailableError(
                "Model Gateway internal endpoint is not configured",
                code="GATEWAY_NOT_CONFIGURED",
            )
        headers = {
            "X-Gateway-Internal-Secret": secret,
            "X-Tenant-ID": str(tenant_id),
            "X-Workspace-ID": str(workspace_id),
            "X-Request-ID": request_id,
            "Accept": "application/json",
        }
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(15.0),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                response = await client.get(
                    f"{base}/internal/admin/groups", headers=headers
                )
        except httpx.HTTPError as exc:
            raise UpstreamUnavailableError(
                "模型网关暂不可用，无法获取路由组列表",
                code="GATEWAY_UNAVAILABLE",
                details={"request_id": request_id},
            ) from exc

        if not response.is_success:
            raise UpstreamUnavailableError(
                "模型网关获取路由组异常，请稍后重试",
                status_code=502,
                code="GATEWAY_ERROR",
                details={
                    "request_id": request_id,
                    "gateway_status": response.status_code,
                },
            )
        try:
            payload = response.json()
        except ValueError as exc:
            raise UpstreamUnavailableError(
                "模型网关返回了无效的路由组格式",
                status_code=502,
                code="GATEWAY_INVALID_RESPONSE",
                details={"request_id": request_id},
            ) from exc

        if not isinstance(payload, list):
            return []
        groups: list[GatewayRouteGroupItem] = []
        seen: set[str] = set()
        for entry in payload:
            if not isinstance(entry, dict) or not entry.get("enabled", True):
                continue
            slug = str(entry.get("slug") or "").strip()
            if not slug or slug in seen:
                continue
            seen.add(slug)
            members = entry.get("members")
            enabled_members = (
                sum(
                    1 for m in members if isinstance(m, dict) and m.get("enabled", True)
                )
                if isinstance(members, list)
                else 0
            )
            groups.append(
                GatewayRouteGroupItem(
                    id=str(entry.get("id") or slug),
                    slug=slug,
                    name=str(entry.get("name") or slug),
                    description=str(entry.get("description") or ""),
                    strategy=str(entry.get("strategy") or "priority"),
                    member_count=enabled_members,
                )
            )
        return groups

    async def issue_workspace_route_execution_token(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        request_id: str,
        ttl_seconds: int = 300,
    ) -> GatewayExecutionToken:
        base = gateway_base_url().rstrip("/")
        secret = gateway_internal_secret()
        if not base or not secret:
            raise UpstreamUnavailableError(
                "Model Gateway internal token endpoint is not configured",
                code="GATEWAY_NOT_CONFIGURED",
            )
        headers = {
            "X-Gateway-Internal-Secret": secret,
            "X-Tenant-ID": str(tenant_id),
            "X-Workspace-ID": str(workspace_id),
            "X-Actor-User-ID": str(actor_user_id),
            "X-Request-ID": request_id,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(10.0),
                follow_redirects=False,
                trust_env=False,
            ) as client:
                response = await client.post(
                    f"{base}{INTERNAL_EXECUTION_TOKEN_PATH}",
                    headers=headers,
                    json={"use_workspace_route": True, "ttl_seconds": ttl_seconds},
                )
        except httpx.HTTPError as exc:
            raise UpstreamUnavailableError(
                "模型网关暂不可用，无法签发工作空间路由执行令牌",
                code="GATEWAY_UNAVAILABLE",
                details={"request_id": request_id},
            ) from exc

        if 400 <= response.status_code < 500:
            raise CredentialValidationError(
                "模型网关拒绝签发工作空间路由执行令牌",
                details={
                    "request_id": request_id,
                    "gateway_status": response.status_code,
                },
            )
        if not response.is_success:
            raise UpstreamUnavailableError(
                "模型网关签发执行令牌异常",
                status_code=502,
                code="GATEWAY_ERROR",
                details={"request_id": request_id},
            )
        data = response.json()
        return GatewayExecutionToken(
            execution_token=str(data["execution_token"]),
            key_id=str(data["key_id"]),
            expires_at=int(data["expires_at"]),
            ttl_seconds=int(data["ttl_seconds"]),
        )
