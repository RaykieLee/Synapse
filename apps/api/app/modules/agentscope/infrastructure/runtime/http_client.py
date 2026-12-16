"""HTTP/SSE adapter implementing AgentRuntimePort and Model Gateway client."""

from __future__ import annotations

import json
import os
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
    RuntimeCredentialPayload,
    RuntimeCredentialResult,
    RuntimeMessageRecord,
    RuntimeRequestContext,
    RuntimeSessionPayload,
    RuntimeSessionResult,
    RuntimeStreamHandle,
)
from app.modules.agentscope.domain.resource_scope import (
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
    """Anti-corruption HTTP+SSE adapter targeting official AgentScope 2.0.12."""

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
    ) -> Any:
        base_url, secret = self._service_config()
        body_bytes = _encode_json(payload)
        extra: dict[str, str] = {"Accept": "application/json"}
        if payload is not None:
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
                    content=body_bytes if payload is not None else None,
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
        if allow_404_on_delete and response.status_code == 404:
            return None
        if response.status_code == 404:
            raise ResourceNotFoundError(
                "Runtime resource not found",
                details={"request_id": ctx.request_id},
            )
        if response.status_code == 410:
            msg = _extract_error_message(
                response, "该工具审批请求已过期或会话已结束"
            )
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
                details={"request_id": ctx.request_id, "upstream_status": response.status_code},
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

    async def create_agent(
        self,
        ctx: RuntimeRequestContext,
        payload: RuntimeAgentPayload,
    ) -> RuntimeAgentResult:
        data = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/agent/",
            payload={"name": payload.name, "system_prompt": payload.system_prompt},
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
            payload={"name": payload.name, "system_prompt": payload.system_prompt},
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
        status = (
            str(data.get("status", "idle")) if isinstance(data, dict) else "idle"
        )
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
        status = (
            str(data.get("status", "idle")) if isinstance(data, dict) else "idle"
        )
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

    async def send_message(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        content: str,
        sender_name: str | None = None,
    ) -> dict[str, Any]:
        input_msg: dict[str, Any] = {
            "role": "user",
            "content": [{"type": "text", "text": content}],
        }
        if sender_name:
            input_msg["name"] = sender_name
        data = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/chat/",
            payload={
                "agent_id": runtime_agent_id,
                "session_id": runtime_session_id,
                "input": input_msg,
            },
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
                async for chunk in upstream.aiter_bytes():
                    yield chunk
            finally:
                await _close()

        return RuntimeStreamHandle(
            chunks=_iter_chunks(),
            headers={
                "X-Request-ID": upstream.headers.get("X-Request-ID", ctx.request_id),
            },
            aclose=_close,
        )

    async def submit_tool_approval(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        approval_id: str,
        *,
        approved: bool,
        reason: str = "",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"approved": approved}
        if reason.strip():
            payload["reason"] = reason.strip()
        data = await self._request_json(
            ctx=ctx,
            method="POST",
            path=f"/sessions/{runtime_session_id}/approvals/{approval_id}",
            payload=payload,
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
                sum(1 for m in members if isinstance(m, dict) and m.get("enabled", True))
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
