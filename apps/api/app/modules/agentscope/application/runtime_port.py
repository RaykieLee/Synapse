"""Anti-corruption port interfaces between Synapse and external runtimes."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.modules.gateway.public_api.execution_tokens import GatewayExecutionToken


@dataclass(frozen=True, slots=True)
class RuntimeRequestContext:
    """Scoped execution context forwarded and HMAC-signed on upstream requests."""

    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    actor_user_id: uuid.UUID
    runtime_owner_id: str
    workspace_owner_id: str
    request_id: str
    tool_policy_json: str = ""


@dataclass(frozen=True, slots=True)
class RuntimeAgentPayload:
    """Minimal agent definition synchronized to native AgentScope."""

    name: str
    system_prompt: str = ""


@dataclass(frozen=True, slots=True)
class RuntimeAgentResult:
    """Native agent identifier returned by AgentScope."""

    runtime_resource_id: str
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class RuntimeCredentialPayload:
    """Gateway-routed credential synchronized to native AgentScope."""

    name: str
    api_key: str


@dataclass(frozen=True, slots=True)
class RuntimeCredentialResult:
    """Native credential identifier returned by AgentScope."""

    runtime_credential_id: str
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class RuntimeSessionPayload:
    """Session binding payload passed to native AgentScope."""

    runtime_agent_id: str
    name: str = ""
    runtime_credential_id: str | None = None
    model: str | None = None


@dataclass(frozen=True, slots=True)
class RuntimeSessionResult:
    """Native session identifier and status returned by AgentScope."""

    runtime_session_id: str
    status: str = "idle"
    raw: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class RuntimeMessageRecord:
    """Normalized message history item read back from AgentScope."""

    id: str
    role: str
    content: list[dict[str, Any]]
    name: str | None = None
    created_at: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class RuntimeStreamHandle:
    """Open SSE response stream handle bound cleanly to upstream lifecycle."""

    chunks: AsyncIterator[bytes]
    headers: dict[str, str] = field(default_factory=dict)
    aclose: Callable[[], Awaitable[None]] | None = None


@dataclass(frozen=True, slots=True)
class GatewayModelItem:
    """Model or route-group entry returned by Synapse Model Gateway."""

    id: str
    owned_by: str = ""
    name: str = ""
    description: str = ""
    is_route_group: bool = False
    strategy: str = ""
    member_count: int = 0


@dataclass(frozen=True, slots=True)
class GatewayRouteGroupItem:
    """Enabled Gateway route group available for direct Agent binding."""

    id: str
    slug: str
    name: str
    description: str = ""
    strategy: str = "priority"
    member_count: int = 0


class AgentRuntimePort(Protocol):
    """Port isolating Synapse business services from concrete agent engines."""

    async def create_agent(
        self,
        ctx: RuntimeRequestContext,
        payload: RuntimeAgentPayload,
    ) -> RuntimeAgentResult: ...

    async def update_agent(
        self,
        ctx: RuntimeRequestContext,
        runtime_agent_id: str,
        payload: RuntimeAgentPayload,
    ) -> RuntimeAgentResult: ...

    async def delete_agent(
        self,
        ctx: RuntimeRequestContext,
        runtime_agent_id: str,
    ) -> None: ...

    async def create_credential(
        self,
        ctx: RuntimeRequestContext,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult: ...

    async def update_credential(
        self,
        ctx: RuntimeRequestContext,
        runtime_credential_id: str,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult: ...

    async def delete_credential(
        self,
        ctx: RuntimeRequestContext,
        runtime_credential_id: str,
    ) -> None: ...

    async def create_session(
        self,
        ctx: RuntimeRequestContext,
        payload: RuntimeSessionPayload,
    ) -> RuntimeSessionResult: ...

    async def update_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        payload: RuntimeSessionPayload,
        *,
        runtime_agent_id: str,
    ) -> RuntimeSessionResult: ...

    async def delete_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> None: ...

    async def list_session_messages(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> list[RuntimeMessageRecord]: ...

    async def get_session_status(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> str: ...

    async def send_message(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        content: str,
        sender_name: str | None = None,
    ) -> dict[str, Any]: ...

    async def interrupt_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> bool: ...

    async def open_session_stream(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
        last_event_id: str | None = None,
    ) -> RuntimeStreamHandle: ...

    async def submit_tool_approval(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        approval_id: str,
        *,
        approved: bool,
        reason: str = "",
    ) -> dict[str, Any]: ...


class GatewayModelClient(Protocol):
    """Port validating credentials and discovering models via Model Gateway."""

    async def list_models(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayModelItem]: ...

    async def issue_execution_token(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        request_id: str,
        ttl_seconds: int = 300,
    ) -> GatewayExecutionToken: ...

    async def list_route_groups(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayRouteGroupItem]: ...

    async def issue_workspace_route_execution_token(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        request_id: str,
        ttl_seconds: int = 300,
    ) -> GatewayExecutionToken: ...
