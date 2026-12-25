"""Unit tests for Gateway Route Group <-> AgentScope keyless direct linkage."""

from __future__ import annotations

import asyncio
import sys
import types
import uuid
from dataclasses import dataclass, field
from typing import Any

import pytest

if sys.version_info < (3, 14) and "app.platform.web_api" not in sys.modules:
    # Upstream app/api/deps.py uses Python 3.14 PEP 758 syntax; shim platform exports on <3.14.
    @dataclass(frozen=True)
    class _ShimWorkspaceContext:
        tenant_id: uuid.UUID
        workspace_id: uuid.UUID
        user_id: uuid.UUID

    class _ShimUoW:
        def __init__(self, **_kwargs: Any) -> None:
            pass

        def __enter__(self) -> _ShimUoW:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

    _web_api = types.ModuleType("app.platform.web_api")
    _web_api.WorkspaceContext = _ShimWorkspaceContext  # type: ignore[attr-defined]
    _web_api.WorkspaceUnitOfWork = _ShimUoW  # type: ignore[attr-defined]
    _web_api.register_workspace_scoped_model = lambda *_a, **_kw: None  # type: ignore[attr-defined]
    _web_api.normalize_pagination = lambda p, s: (p, s)  # type: ignore[attr-defined]
    _web_api.list_active_workspace_ids = lambda *_a, **_kw: []  # type: ignore[attr-defined]
    _web_api.workspace_actor_has_module_access = lambda *_a, **_kw: True  # type: ignore[attr-defined]
    _web_api.require_module_access = lambda *_a, **_kw: (lambda: None)  # type: ignore[attr-defined]
    _web_api.__getattr__ = lambda _name: Any  # type: ignore[attr-defined]
    sys.modules["app.platform.web_api"] = _web_api
    try:
        import litellm  # noqa: F401
    except ModuleNotFoundError:
        sys.modules["litellm"] = types.ModuleType("litellm")

from app.modules.agentscope.application.agent_service import AgentService
from app.modules.agentscope.application.credential_service import (
    WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME,
    WORKSPACE_GATEWAY_ROUTE_KEY_SENTINEL,
    CredentialService,
    is_workspace_route_credential,
    push_short_lived_execution_token,
)
from app.modules.agentscope.application.runtime_port import (
    GatewayModelItem,
    GatewayRouteGroupItem,
    RuntimeCredentialPayload,
    RuntimeCredentialResult,
)
from app.modules.agentscope.domain.resource_scope import AgentScopeValidationError
from app.modules.agentscope.routes.schemas import (
    GatewayModelPublic,
    GatewayModelsResponse,
    ScheduleCreateRequest,
)
from app.modules.gateway.application.admin_service import (
    WORKSPACE_ROUTE_KEY_PREFIX,
    ensure_workspace_route_api_key,
)
from app.modules.gateway.application.schemas import ExecutionTokenIssueRequest
from app.modules.gateway.public_api.execution_tokens import GatewayExecutionToken
from app.platform.web_api import WorkspaceContext


@dataclass
class _FakeRuntime:
    updated_credentials: list[tuple[str, str, str]] = field(default_factory=list)

    async def update_credential(
        self,
        ctx: Any,
        runtime_credential_id: str,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult:
        self.updated_credentials.append(
            (ctx.runtime_owner_id, runtime_credential_id, payload.api_key)
        )
        return RuntimeCredentialResult(runtime_credential_id=runtime_credential_id)


@dataclass
class _FakeGatewayClient:
    groups: list[GatewayRouteGroupItem] = field(default_factory=list)
    workspace_token_calls: int = 0
    api_key_token_calls: int = 0

    async def list_models(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayModelItem]:
        _ = (api_key, tenant_id, workspace_id, request_id)
        return []

    async def list_route_groups(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayRouteGroupItem]:
        _ = (tenant_id, workspace_id, request_id)
        return list(self.groups)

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
        _ = (api_key, tenant_id, workspace_id, actor_user_id, request_id)
        self.api_key_token_calls += 1
        return GatewayExecutionToken(
            execution_token="syn_exec_v1.key_token.sig",
            key_id=str(uuid.uuid4()),
            expires_at=9999999999,
            ttl_seconds=ttl_seconds,
        )

    async def issue_workspace_route_execution_token(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        actor_user_id: uuid.UUID,
        request_id: str,
        ttl_seconds: int = 300,
    ) -> GatewayExecutionToken:
        _ = (tenant_id, workspace_id, actor_user_id, request_id)
        self.workspace_token_calls += 1
        return GatewayExecutionToken(
            execution_token="syn_exec_v1.ws_route_token.sig",
            key_id=str(uuid.uuid4()),
            expires_at=9999999999,
            ttl_seconds=ttl_seconds,
        )


def _sample_workspace() -> WorkspaceContext:
    return WorkspaceContext(
        tenant_id=uuid.uuid4(),
        workspace_id=uuid.uuid4(),
        workspace_slug="ws",
        workspace_status="active",
        user_id=uuid.uuid4(),
        workspace_role="owner",
    )


def test_execution_token_request_supports_workspace_route_without_api_key() -> None:
    req = ExecutionTokenIssueRequest(use_workspace_route=True, ttl_seconds=180)
    assert req.api_key is None
    assert req.use_workspace_route is True
    assert req.ttl_seconds == 180


def test_list_route_group_models_maps_enabled_groups_directly() -> None:
    ws = _sample_workspace()
    gw = _FakeGatewayClient(
        groups=[
            GatewayRouteGroupItem(
                id="grp-1",
                slug="coding-fast",
                name="代码快路由",
                description="主备故障转移",
                strategy="priority",
                member_count=2,
            )
        ]
    )
    svc = CredentialService(runtime=_FakeRuntime(), gateway=gw)  # type: ignore[arg-type]
    items = asyncio.run(
        svc.list_route_group_models(workspace=ws, request_id="req-1")
    )
    assert len(items) == 1
    assert items[0].id == "coding-fast"
    assert items[0].name == "代码快路由"
    assert items[0].is_route_group is True
    assert items[0].strategy == "priority"
    assert items[0].member_count == 2


def test_agent_service_allows_direct_route_group_binding_without_credential() -> None:
    ws = _sample_workspace()
    gw = _FakeGatewayClient(
        groups=[
            GatewayRouteGroupItem(
                id="grp-1",
                slug="coding-fast",
                name="代码快路由",
                strategy="priority",
                member_count=2,
            )
        ]
    )
    svc = AgentService(runtime=_FakeRuntime(), gateway=gw)  # type: ignore[arg-type]

    # Direct route-group binding allowed for both personal and workspace agents
    cred, model = svc._validate_default_binding(
        db_session=None,  # type: ignore[arg-type]
        workspace=ws,
        agent_scope="workspace",
        credential_id=None,
        model="  coding-fast  ",
    )
    assert cred is None
    assert model == "coding-fast"

    # Valid slug passes gateway route-group check
    asyncio.run(
        svc._validate_route_group_if_direct(
            workspace=ws,
            cred=None,
            model="coding-fast",
            request_id="req-2",
        )
    )

    # Unknown slug fails with ROUTE_GROUP_NOT_FOUND
    with pytest.raises(AgentScopeValidationError) as exc_info:
        asyncio.run(
            svc._validate_route_group_if_direct(
                workspace=ws,
                cred=None,
                model="non-existent-group",
                request_id="req-3",
            )
        )
    assert exc_info.value.code == "ROUTE_GROUP_NOT_FOUND"


def test_push_short_lived_execution_token_routes_managed_sentinel_to_workspace_route() -> None:
    ws = _sample_workspace()
    rt = _FakeRuntime()
    gw = _FakeGatewayClient()

    asyncio.run(
        push_short_lived_execution_token(
            runtime=rt,  # type: ignore[arg-type]
            gateway=gw,
            workspace=ws,
            runtime_owner_id="ws-owner",
            runtime_credential_id="rt-cred-1",
            credential_name="网关路由直连",
            raw_api_key=WORKSPACE_GATEWAY_ROUTE_KEY_SENTINEL,
            request_id="req-4",
        )
    )
    assert gw.workspace_token_calls == 1
    assert gw.api_key_token_calls == 0
    assert rt.updated_credentials == [
        ("ws-owner", "rt-cred-1", "syn_exec_v1.ws_route_token.sig")
    ]

    asyncio.run(
        push_short_lived_execution_token(
            runtime=rt,  # type: ignore[arg-type]
            gateway=gw,
            workspace=ws,
            runtime_owner_id="user-owner",
            runtime_credential_id="rt-cred-2",
            credential_name="My Key",
            raw_api_key="sk-user-key-123",
            request_id="req-5",
        )
    )
    assert gw.workspace_token_calls == 1
    assert gw.api_key_token_calls == 1
    assert rt.updated_credentials[-1] == (
        "user-owner",
        "rt-cred-2",
        "syn_exec_v1.key_token.sig",
    )


def test_schemas_support_nullable_credential_id_for_route_group_mode() -> None:
    resp = GatewayModelsResponse(
        credential_id=None,
        source="route_group",
        models=[
            GatewayModelPublic(
                id="default-chat",
                name="默认对话",
                owned_by="synapse-group:priority",
                is_route_group=True,
                strategy="priority",
                member_count=3,
            )
        ],
    )
    assert resp.credential_id is None
    assert resp.source == "route_group"
    assert resp.models[0].is_route_group is True

    sched = ScheduleCreateRequest(
        name="Daily Brief",
        agent_id=uuid.uuid4(),
        credential_id=None,
        model="default-chat",
        prompt="Summarize today's updates",
    )
    assert sched.credential_id is None
    assert sched.model == "default-chat"

    class _DummyCred:
        scope = "workspace"
        name = WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME

    assert is_workspace_route_credential(_DummyCred()) is True  # type: ignore[arg-type]
    assert WORKSPACE_ROUTE_KEY_PREFIX == "syn-ws-rt"
    assert callable(ensure_workspace_route_api_key)
