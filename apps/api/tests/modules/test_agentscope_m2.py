"""Offline M2 test suite: execution tokens, SSRF/stdio, HITL audit, lease schedules & cascade."""

from __future__ import annotations

import asyncio
import json
import socket
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine, select

from app.api import deps as api_deps
from app.main import http_exception_handler
from app.models import (
    EventDelivery,
    InboxReceipt,
    OutboxEvent,
)
from app.modules.agentscope.application.revocation_handler import (
    handle_workspace_archived,
    handle_workspace_member_revoked,
)
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    GatewayModelItem,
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
from app.modules.agentscope.application.schedule_service import (
    claim_and_run_due_schedules,
)
from app.modules.agentscope.domain.resource_scope import (
    ApprovalExpiredError,
    ResourceConflictError,
)
from app.modules.agentscope.domain.ssrf_guard import validate_remote_mcp_url
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeResource,
    RuntimeSchedule,
    RuntimeScheduleDispatch,
    RuntimeToolAudit,
    RuntimeToolPolicy,
)
from app.modules.agentscope.routes import (
    agents_router,
    credentials_router,
    models_router,
    resources_router,
    schedules_router,
    sessions_router,
    tool_policies_router,
)
from app.modules.agentscope.routes.dependencies import (
    get_gateway_model_client,
    get_runtime_port,
)
from app.modules.gateway.application.schemas import ExecutionTokenIssueRequest
from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.domain.execution_token import (
    ExecutionTokenError,
    issue_execution_token,
    verify_execution_token,
)
from app.modules.gateway.infrastructure.models import ApiKey
from app.modules.gateway.interfaces.internal_admin_routes import (
    internal_issue_execution_token,
)
from app.modules.gateway.interfaces.internal_auth import InternalGatewayContext
from app.modules.gateway.interfaces.openai_routes import (
    _resolve_execution_token_workspace,
    _resolve_tenant_and_key_hash,
)
from app.modules.gateway.public_api.execution_tokens import GatewayExecutionToken
from app.modules.outbox import (
    EVENT_HANDLERS,
    dispatch_pending_events,
    enqueue_event,
    register_event_handler,
)
from app.platform.web_api import UserDirectoryDep, WorkspaceContext


def _sqlite_m2_engine():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"agentscope": None}},
    )

    @event.listens_for(engine, "connect")
    def _register_set_config(dbapi_connection, _connection_record):
        dbapi_connection.create_function("set_config", 3, lambda _k, val, _local: val)

    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE workspace ("
                "id CHAR(32) PRIMARY KEY, "
                "tenant_id CHAR(32) NOT NULL, "
                "status VARCHAR(32) NOT NULL DEFAULT 'active', "
                "UNIQUE (id, tenant_id))"
            )
        )
    SQLModel.metadata.create_all(
        engine,
        tables=[
            RuntimeCredential.__table__,
            RuntimeResource.__table__,
            RuntimeSchedule.__table__,
            RuntimeScheduleDispatch.__table__,
            RuntimeToolPolicy.__table__,
            RuntimeToolAudit.__table__,
            OutboxEvent.__table__,
            EventDelivery.__table__,
            InboxReceipt.__table__,
        ],
    )
    return engine


def _seed_workspaces(
    engine,
    tenant_id: uuid.UUID,
    *workspace_ids: uuid.UUID,
    status: str = "active",
) -> None:
    with engine.begin() as conn:
        for wid in workspace_ids:
            conn.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, status) "
                    "VALUES (:wid, :tid, :status)"
                ),
                {"wid": wid.hex, "tid": tenant_id.hex, "status": status},
            )


class _SpySession:
    """Tracks whether DB handle was closed before external HTTP/runtime calls."""

    def __init__(self, inner: Session) -> None:
        self._inner = inner
        self.closed = False

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def close(self) -> None:
        self.closed = True
        self._inner.close()


class _FakeGateway(GatewayModelClient):
    def __init__(self) -> None:
        self.tokens_issued: list[str] = []

    async def list_models(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayModelItem]:
        return [GatewayModelItem(id="gpt-4o-mini", owned_by="synapse")]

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
        tok = f"syn_exec_v1.fake.{uuid.uuid4().hex[:8]}"
        self.tokens_issued.append(tok)
        return GatewayExecutionToken(
            execution_token=tok,
            key_id=uuid.uuid4(),
            expires_at=2_000_000_000,
            ttl_seconds=ttl_seconds,
        )


class _FakeRuntime(AgentRuntimePort):
    def __init__(self) -> None:
        self.counter = 0
        self.calls: list[tuple[str, Any]] = []
        self.credential_updates: list[str] = []
        self.tool_policy_headers: list[str] = []
        self.interrupted_sessions: list[str] = []
        self.spy_session: _SpySession | None = None
        self.db_closed_on_upstream: dict[str, bool] = {}
        self.approval_behavior: str = "ok"

    def _next(self, prefix: str) -> str:
        self.counter += 1
        return f"{prefix}-{self.counter}"

    async def create_agent(
        self, ctx: RuntimeRequestContext, payload: RuntimeAgentPayload
    ) -> RuntimeAgentResult:
        self.calls.append(("create_agent", payload))
        return RuntimeAgentResult(runtime_resource_id=self._next("ag"))

    async def update_agent(
        self,
        ctx: RuntimeRequestContext,
        runtime_agent_id: str,
        payload: RuntimeAgentPayload,
    ) -> RuntimeAgentResult:
        return RuntimeAgentResult(runtime_resource_id=runtime_agent_id)

    async def delete_agent(
        self, ctx: RuntimeRequestContext, runtime_agent_id: str
    ) -> None:
        self.calls.append(("delete_agent", runtime_agent_id))

    async def create_credential(
        self, ctx: RuntimeRequestContext, payload: RuntimeCredentialPayload
    ) -> RuntimeCredentialResult:
        self.calls.append(("create_credential", payload))
        return RuntimeCredentialResult(runtime_credential_id=self._next("cr"))

    async def update_credential(
        self,
        ctx: RuntimeRequestContext,
        runtime_credential_id: str,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult:
        self.credential_updates.append(payload.api_key)
        self.calls.append(("update_credential", payload))
        return RuntimeCredentialResult(runtime_credential_id=runtime_credential_id)

    async def delete_credential(
        self, ctx: RuntimeRequestContext, runtime_credential_id: str
    ) -> None:
        self.calls.append(("delete_credential", runtime_credential_id))

    async def create_session(
        self, ctx: RuntimeRequestContext, payload: RuntimeSessionPayload
    ) -> RuntimeSessionResult:
        self.calls.append(("create_session", payload))
        return RuntimeSessionResult(runtime_session_id=self._next("sess"))

    async def get_session_status(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> str | None:
        return "idle"

    async def delete_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> None:
        self.calls.append(
            ("delete_session", runtime_session_id, runtime_agent_id)
        )

    async def list_session_messages(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> list[RuntimeMessageRecord]:
        return []

    async def send_message(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        content: str,
        sender_name: str | None = None,
    ) -> dict[str, Any]:
        if self.spy_session is not None:
            self.db_closed_on_upstream["send_message"] = self.spy_session.closed
        self.tool_policy_headers.append(ctx.tool_policy_json)
        self.calls.append(("send_message", runtime_session_id, content))
        return {"status": "accepted"}

    async def interrupt_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> bool:
        self.interrupted_sessions.append(runtime_session_id)
        self.calls.append(
            ("interrupt_session", runtime_session_id, runtime_agent_id)
        )
        return True

    async def submit_user_confirm_result(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_session_id: str,
        runtime_agent_id: str,
        reply_id: str,
        confirm_results,
    ) -> dict[str, Any]:
        if self.spy_session is not None:
            self.db_closed_on_upstream["submit_user_confirm_result"] = (
                self.spy_session.closed
            )
        self.calls.append(("submit_user_confirm_result", ctx, runtime_agent_id, runtime_session_id, reply_id, confirm_results))
        self.tool_policy_headers.append(ctx.tool_policy_json)
        if self.approval_behavior == "expired":
            raise ApprovalExpiredError("Approval expired", code="APPROVAL_EXPIRED")
        if self.approval_behavior == "conflict":
            raise ResourceConflictError("Already resolved", code="APPROVAL_CONFLICT")
        return {"status": "ok", "tool_name": "bash"}

    async def open_session_stream(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
        last_event_id: str | None = None,
    ) -> RuntimeStreamHandle:
        if self.spy_session is not None:
            self.db_closed_on_upstream["open_session_stream"] = (
                self.spy_session.closed
            )
        self.tool_policy_headers.append(ctx.tool_policy_json)

        async def _chunks():
            yield b'id: e1\nevent: REPLY_END\ndata: {"reply_id":"r1"}\n\n'

        return RuntimeStreamHandle(
            chunks=_chunks(),
            headers={"X-Request-ID": ctx.request_id},
        )


def _build_m2_app(
    engine,
    actor_state: dict[str, Any],
    runtime: _FakeRuntime,
    gateway: _FakeGateway,
) -> FastAPI:
    app = FastAPI()
    app.add_exception_handler(HTTPException, http_exception_handler)
    app.include_router(agents_router, prefix="/api/v1")
    app.include_router(credentials_router, prefix="/api/v1")
    app.include_router(models_router, prefix="/api/v1")
    app.include_router(sessions_router, prefix="/api/v1")
    from app.modules.agentscope.routes.background_tasks import (
        router as background_tasks_router,
    )

    app.include_router(background_tasks_router, prefix="/api/v1")
    app.include_router(resources_router, prefix="/api/v1")
    app.include_router(tool_policies_router, prefix="/api/v1")
    app.include_router(schedules_router, prefix="/api/v1")

    def _override_session():
        raw = Session(engine)
        spy = _SpySession(raw)
        runtime.spy_session = spy
        try:
            yield spy
        finally:
            raw.close()

    def _override_ws():
        return actor_state["workspace"]

    app.dependency_overrides[api_deps.get_db] = _override_session
    app.dependency_overrides[api_deps.get_current_workspace_context] = _override_ws
    app.dependency_overrides[api_deps.get_current_user] = lambda: type(
        "U",
        (),
        {
            "id": actor_state["workspace"].user_id,
            "is_active": True,
            "is_superuser": False,
        },
    )()
    app.dependency_overrides[api_deps.get_current_tenant_context] = lambda: type(
        "T",
        (),
        {"tenant_id": actor_state["workspace"].tenant_id},
    )()
    app.dependency_overrides[UserDirectoryDep.__metadata__[0].dependency] = lambda: type(
        "UD", (), {"get_users": lambda _self, _ids: []}
    )()
    app.dependency_overrides[get_runtime_port] = lambda: runtime
    app.dependency_overrides[get_gateway_model_client] = lambda: gateway
    return app


@contextmanager
def _patch_permission_helpers(monkeypatch, actor_state: dict[str, Any]):
    from app.modules.agentscope.routes import dependencies as route_deps
    from app.platform import web_api

    monkeypatch.setattr(
        api_deps,
        "evaluate_module_access",
        lambda **_k: type("M", (), {"allowed": True, "error_code": None})(),
    )

    def _has_perm(*, permission_code, **_k):
        return permission_code in actor_state["permissions"]

    def _ws_has_access(_session, *, permission_code, write=False, **_k):
        if write and (
            actor_state["workspace"].workspace_status != "active"
            or actor_state["workspace"].workspace_role == "viewer"
        ):
            return False
        return permission_code in actor_state["permissions"]

    monkeypatch.setattr(api_deps, "user_has_permission", _has_perm)
    monkeypatch.setattr(web_api, "workspace_actor_has_module_access", _ws_has_access)
    monkeypatch.setattr(route_deps, "workspace_actor_has_module_access", _ws_has_access)
    monkeypatch.setattr(route_deps, "resolve_actor_display_name", lambda *_a: "Actor")
    yield


def test_alembic_m2_single_head_and_dual_rls_migration() -> None:
    cfg = Config()
    migrations_dir = (
        Path(__file__).resolve().parents[2]
        / "app"
        / "modules"
        / "agentscope"
        / "migrations"
    )
    cfg.set_main_option("script_location", str(migrations_dir))
    script = ScriptDirectory.from_config(cfg)
    heads = script.get_heads()
    assert len(heads) == 1
    rev = script.get_revision("agentscope_m2_governance")
    assert rev is not None
    assert rev.down_revision == "agentscope_runtime_core"

    mig_source = (
        migrations_dir / "versions" / "agentscope_m2_governance.py"
    ).read_text(encoding="utf-8")
    for tbl in (
        "runtime_schedule",
        "runtime_schedule_dispatch",
        "runtime_tool_policy",
        "runtime_tool_audit",
    ):
        assert f'_enable_workspace_rls("{tbl}")' in mig_source
    assert "ENABLE ROW LEVEL SECURITY" in mig_source
    assert "FORCE ROW LEVEL SECURITY" in mig_source


def test_gateway_execution_token_lifecycle_tamper_workspace_and_disabled_key(
    monkeypatch,
) -> None:
    secret = "g" * 40
    monkeypatch.setattr(
        "app.modules.gateway.interfaces.openai_routes.settings.GATEWAY_INTERNAL_SECRET",
        secret,
    )
    monkeypatch.setattr(
        "app.modules.gateway.interfaces.internal_admin_routes.settings.GATEWAY_INTERNAL_SECRET",
        secret,
    )
    t_id, ws_a, ws_b, actor_id, key_id = (
        uuid.uuid4(),
        uuid.uuid4(),
        uuid.uuid4(),
        uuid.uuid4(),
        uuid.uuid4(),
    )
    raw_key = "sk-synapse-long-lived-secret-key"
    key_hash = hash_api_key(raw_key)
    tok, exp = issue_execution_token(
        secret=secret,
        tenant_id=t_id,
        workspace_id=ws_a,
        key_id=key_id,
        key_hash=key_hash,
        actor_user_id=actor_id,
        ttl_seconds=120,
        now=1_700_000_000,
    )
    assert tok.startswith("syn_exec_v1.")
    assert exp == 1_700_000_120

    claims = verify_execution_token(tok, secret=secret, now=1_700_000_060)
    assert claims.workspace_id == ws_a
    assert claims.key_hash == key_hash

    with pytest.raises(ExecutionTokenError, match="expired"):
        verify_execution_token(tok, secret=secret, now=1_700_000_121)

    with pytest.raises(ExecutionTokenError, match="signature"):
        verify_execution_token(tok + "tamper", secret=secret, now=1_700_000_060)

    # Mock active verify in openai_routes
    monkeypatch.setattr(
        "app.modules.gateway.interfaces.openai_routes.verify_execution_token",
        lambda token, *, secret: verify_execution_token(
            token, secret=secret, now=1_700_000_060
        ),
    )
    assert _resolve_execution_token_workspace(f"Bearer {tok}", ws_a) == ws_a
    with pytest.raises(HTTPException) as exc_ws:
        _resolve_execution_token_workspace(f"Bearer {tok}", ws_b)
    assert exc_ws.value.status_code == 403

    res_tenant, res_hash = _resolve_tenant_and_key_hash(f"Bearer {tok}", t_id)
    assert (res_tenant, res_hash) == (t_id, key_hash)

    # Test internal_issue_execution_token against fake disabled key DB session
    gw_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"gateway": None}},
    )
    SQLModel.metadata.create_all(gw_engine, tables=[ApiKey.__table__])
    with Session(gw_engine) as db_gw:
        db_gw.add(
            ApiKey(
                id=key_id,
                tenant_id=t_id,
                workspace_id=ws_a,
                name="demo",
                key_hash=key_hash,
                key_prefix=raw_key[:10],
                enabled=False,
            )
        )
        db_gw.commit()

    @contextmanager
    def _fake_gw_session(_tenant_id):
        with Session(gw_engine) as s:
            yield s

    monkeypatch.setattr(
        "app.modules.gateway.interfaces.internal_admin_routes.gateway_tenant_session",
        _fake_gw_session,
    )
    with pytest.raises(HTTPException) as exc_disabled:
        internal_issue_execution_token(
            ExecutionTokenIssueRequest(api_key=raw_key, ttl_seconds=300),
            InternalGatewayContext(
                tenant_id=t_id,
                workspace_id=ws_a,
                actor_user_id=actor_id,
            ),
        )
    assert exc_disabled.value.status_code == 401

    with Session(gw_engine) as db_gw:
        row = db_gw.get(ApiKey, key_id)
        assert row is not None
        row.enabled = True
        db_gw.add(row)
        db_gw.commit()

    issued = internal_issue_execution_token(
        ExecutionTokenIssueRequest(api_key=raw_key, ttl_seconds=300),
        InternalGatewayContext(
            tenant_id=t_id,
            workspace_id=ws_a,
            actor_user_id=actor_id,
        ),
    )
    assert issued.execution_token.startswith("syn_exec_v1.")
    assert issued.key_id == key_id


def test_ssrf_and_stdio_guards_and_write_only_mcp_masking(monkeypatch) -> None:
    blocked_urls = [
        "http://127.0.0.1:8080/mcp",
        "http://localhost/sse",
        "https://metadata.google.internal/computeMetadata/v1",
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/mcp",
        "http://192.168.1.10/sse",
        "http://100.64.0.1/mcp",
        "ftp://example.com/mcp",
        "https://user:pass@example.com/mcp",
    ]
    for bad in blocked_urls:
        with pytest.raises(Exception) as exc:
            validate_remote_mcp_url(bad)
        assert getattr(exc.value, "status_code", None) == 422

    # DNS failure must fail closed (422)
    def _fail_dns(*_args, **_kwargs):
        raise OSError("DNS timeout")

    with pytest.raises(Exception) as exc_dns:
        validate_remote_mcp_url("https://unresolvable.example.invalid/mcp", resolver=_fail_dns)
    assert getattr(exc_dns.value, "status_code", None) == 422

    # DNS resolving to private IP must fail closed (422)
    def _private_dns(*_args, **_kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.20.30.40", 443))]

    with pytest.raises(Exception) as exc_priv_dns:
        validate_remote_mcp_url("https://rebind.example.com/mcp", resolver=_private_dns)
    assert getattr(exc_priv_dns.value, "status_code", None) == 422

    engine = _sqlite_m2_engine()
    tenant_id, ws_id, user_a, user_b = (
        uuid.uuid4(),
        uuid.uuid4(),
        uuid.uuid4(),
        uuid.uuid4(),
    )
    _seed_workspaces(engine, tenant_id, ws_id)
    actor_state: dict[str, Any] = {
        "workspace": WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_id,
            workspace_slug="ws",
            workspace_status="active",
            user_id=user_a,
            workspace_role="member",
        ),
        "permissions": {"agent:read", "agent:configure", "agent:execute"},
    }
    runtime, gateway = _FakeRuntime(), _FakeGateway()
    app = _build_m2_app(engine, actor_state, runtime, gateway)

    monkeypatch.setattr(
        "app.modules.agentscope.domain.ssrf_guard.socket.getaddrinfo",
        lambda *_a, **_k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
    )

    with _patch_permission_helpers(monkeypatch, actor_state):
        client = TestClient(app)

        # Default empty stdio allowlist rejects npx
        monkeypatch.delenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", raising=False)
        stdio_res = client.post(
            "/api/v1/ai/resources/mcp",
            json={
                "name": "Local Shell MCP",
                "scope": "personal",
                "transport": "stdio",
                "command": "npx",
            },
        )
        assert stdio_res.status_code == 422
        assert stdio_res.json()["code"] == "STDIO_COMMAND_NOT_ALLOWED"

        # Allowlisted stdio works when configured
        monkeypatch.setenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", "uvx")
        ok_stdio = client.post(
            "/api/v1/ai/resources/mcp",
            json={
                "name": "Allowed UVX MCP",
                "scope": "personal",
                "transport": "stdio",
                "command": "uvx",
                "args": ["mcp-server"],
            },
        )
        assert ok_stdio.status_code == 201

        # Remote public HTTPS MCP masks auth_header
        ok_mcp = client.post(
            "/api/v1/ai/resources/mcp",
            json={
                "name": "Public Docs MCP",
                "scope": "personal",
                "transport": "https" if False else "http",
                "url": "https://example.com/mcp",
                "auth_header": "Bearer super-secret-token-9999",
            },
        )
        assert ok_mcp.status_code == 201
        body = ok_mcp.json()
        assert body["has_auth_header"] is True
        assert body["auth_header_masked"] is not None
        assert "super-secret-token-9999" not in json.dumps(body)

        mcp_id = body["id"]
        # Empty auth_header PATCH preserves masked key; clear_auth_header removes it
        keep_patch = client.patch(
            f"/api/v1/ai/resources/mcp/{mcp_id}",
            json={"name": "Public Docs MCP v2"},
        )
        assert keep_patch.status_code == 200
        assert keep_patch.json()["has_auth_header"] is True

        clear_patch = client.patch(
            f"/api/v1/ai/resources/mcp/{mcp_id}",
            json={"clear_auth_header": True},
        )
        assert clear_patch.status_code == 200
        assert clear_patch.json()["has_auth_header"] is False

        # Cross-user personal resource isolated with 404
        actor_state["workspace"] = WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_id,
            workspace_slug="ws",
            workspace_status="active",
            user_id=user_b,
            workspace_role="member",
        )
        assert (
            client.patch(
                f"/api/v1/ai/resources/mcp/{mcp_id}",
                json={"name": "hijack"},
            ).status_code
            == 404
        )
        assert client.delete(f"/api/v1/ai/resources/mcp/{mcp_id}").status_code == 404


def test_tool_policy_header_hitl_approval_audit_and_db_close(monkeypatch) -> None:
    engine = _sqlite_m2_engine()
    tenant_id, ws_id, user_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    _seed_workspaces(engine, tenant_id, ws_id)
    actor_state: dict[str, Any] = {
        "workspace": WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_id,
            workspace_slug="ws",
            workspace_status="active",
            user_id=user_id,
            workspace_role="member",
        ),
        "permissions": {"agent:read", "agent:configure", "agent:execute"},
    }
    runtime, gateway = _FakeRuntime(), _FakeGateway()
    app = _build_m2_app(engine, actor_state, runtime, gateway)

    with _patch_permission_helpers(monkeypatch, actor_state):
        client = TestClient(app)

        # Configure tool policy rule
        put_pol = client.put(
            "/api/v1/ai/tool-policies",
            json={"tool_name": "mcp:docs", "action": "allow", "note": "trusted docs"},
        )
        assert put_pol.status_code == 200
        assert put_pol.json()["tool_name"] == "mcp:docs"
        assert put_pol.json()["action"] == "allow"

        # Create credential (runtime receives opaque ref only!), agent, and session
        cred = client.post(
            "/api/v1/ai/credentials",
            json={"name": "Main Key", "scope": "workspace", "api_key": "sk-long-lived-abc"},
        ).json()
        assert any(
            call[0] == "create_credential"
            and call[1].api_key.startswith("synapse-credential-ref:")
            for call in runtime.calls
        )
        agent = client.post(
            "/api/v1/ai/agents",
            json={
                "name": "Gov Bot",
                "scope": "workspace",
                "default_credential_id": cred["id"],
                "default_model": "gpt-4o-mini",
            },
        ).json()
        sess = client.post(
            "/api/v1/ai/sessions",
            json={
                "agent_id": agent["id"],
                "credential_id": cred["id"],
                "model": "gpt-4o-mini",
            },
        ).json()

        # Streaming turn mints short-lived token + signs tool policy + closes DB before upstream
        with client.stream(
            "POST",
            f"/api/v1/ai/sessions/{sess['id']}/stream",
            json={"content": "check bash policy"},
        ) as stream_res:
            assert stream_res.status_code == 200
            _ = b"".join(stream_res.iter_bytes())

        assert runtime.db_closed_on_upstream["open_session_stream"] is True
        assert any(tok.startswith("syn_exec_v1.") for tok in runtime.credential_updates)
        assert json.loads(runtime.tool_policy_headers[-1]) == {
            "v": 1,
            "rules": {"mcp:docs": "allow"},
        }

        # HITL approvals: 200 approved refreshes short-lived Gateway token first;
        # also cover 410 expired and 409 conflict
        runtime.credential_updates.clear()
        native = {"reply_id": "r1", "tool_calls": [{"id": "call-1", "name": "P0Echo", "input": "{}"}]}
        apr_ok = client.post(
            f"/api/v1/ai/sessions/{sess['id']}/approvals/apr-100",
            json={**native, "approved": True, "reason": "operator confirmed"},
        )
        assert apr_ok.status_code == 200
        assert runtime.db_closed_on_upstream["submit_user_confirm_result"] is True
        confirm = next(call for call in runtime.calls if call[0] == "submit_user_confirm_result")
        assert confirm[-2] == "r1"
        assert confirm[-1][0].confirmed is True
        assert confirm[-1][0].tool_call.id == "call-1"
        assert any(tok.startswith("syn_exec_v1.") for tok in runtime.credential_updates)

        runtime.approval_behavior = "expired"
        apr_exp = client.post(
            f"/api/v1/ai/sessions/{sess['id']}/approvals/apr-410",
            json={**native, "approved": True},
        )
        assert apr_exp.status_code == 410

        runtime.approval_behavior = "conflict"
        apr_conf = client.post(
            f"/api/v1/ai/sessions/{sess['id']}/approvals/apr-409",
            json={**native, "approved": False, "decision": "reject", "reason": "late deny"},
        )
        assert apr_conf.status_code == 409

        # Audit log captures approved, expired, conflict & filters accurately
        audits = client.get("/api/v1/ai/tool-audits?decision=approved").json()
        assert audits["total"] == 1
        assert audits["items"][0]["approval_id"] == "apr-100"
        all_audits = client.get("/api/v1/ai/tool-audits").json()
        assert {item["decision"] for item in all_audits["items"]} == {
            "approved",
            "expired",
            "conflict",
        }




def test_native_interaction_routes_keep_personal_workspace_and_write_scope(monkeypatch):
    from dataclasses import replace

    engine = _sqlite_m2_engine()
    tenant, workspace_id, other_workspace, user = (uuid.uuid4() for _ in range(4))
    _seed_workspaces(engine, tenant, workspace_id, other_workspace)
    workspace = WorkspaceContext(
        tenant_id=tenant, workspace_id=workspace_id, workspace_slug="ws",
        workspace_status="active", user_id=user, workspace_role="member",
    )
    actor = {"workspace": workspace, "permissions": {"agent:read", "agent:configure", "agent:execute"}}

    class InteractionRuntime(_FakeRuntime):
        async def get_chat_queue(self, ctx, **kwargs):
            self.calls.append(("queue", ctx, kwargs))
            return [{"id": "q1", "input": {"role": "user", "content": [{"type": "text", "text": "hello"}]}}]

        async def submit_external_execution_result(self, ctx, **kwargs):
            self.calls.append(("external", ctx, kwargs))
            return {"status": "started"}

        async def list_background_tasks(self, ctx, **kwargs):
            self.calls.append(("background", ctx, kwargs))
            return [{"task_id": "task-1", "tool_name": "Echo", "status": "running"}]

        async def get_background_task(self, ctx, **kwargs):
            self.calls.append(("task", ctx, kwargs))
            if ctx.actor_user_id != user or ctx.workspace_id != workspace_id:
                raise ResourceNotFoundError("Background task not found")
            return {"task_id": "task-1", "tool_name": "Echo", "status": "running"}

    from app.modules.agentscope.domain.resource_scope import ResourceNotFoundError

    runtime = InteractionRuntime()
    app = _build_m2_app(engine, actor, runtime, _FakeGateway())
    with _patch_permission_helpers(monkeypatch, actor):
        client = TestClient(app)
        agent = client.post("/api/v1/ai/agents", json={"name": "Test", "scope": "personal"}).json()
        credential = client.post("/api/v1/ai/credentials", json={"name": "Fixture", "api_key": "fixture-only-key"}).json()
        response = client.post("/api/v1/ai/sessions", json={"agent_id": agent["id"], "credential_id": credential["id"], "model": "gpt-4o-mini"})
        assert response.status_code == 201
        session_id = response.json()["id"]
        path = f"/api/v1/ai/sessions/{session_id}"
        answer = {"reply_id": "reply-1", "tool_call_id": "call-1", "answers": [{"question": "Where?", "other": "Home"}]}
        assert client.get(f"{path}/queue").json()["items"][0]["id"] == "q1"
        assert client.post(f"{path}/external-results", json=answer).status_code == 202
        result = runtime.calls[-1][2]["execution_results"][0]
        assert result.metadata == {"answers": [{"question": "Where?", "selected": [], "other": "Home"}]}
        assert client.get(f"/api/v1/ai/background-tasks?session_id={session_id}").json()["total"] == 1
        assert client.post("/api/v1/ai/background-tasks/task-1/cancel").status_code == 202
        assert runtime.calls[-1][2]["cancel"] is True

        actor["workspace"] = replace(workspace, workspace_role="viewer")
        assert client.get(f"{path}/queue").status_code == 200
        assert client.post(f"{path}/external-results", json=answer).status_code == 403
        assert client.post("/api/v1/ai/background-tasks/task-1/cancel").status_code == 403

        for changed in (replace(workspace, user_id=uuid.uuid4()), replace(workspace, workspace_id=other_workspace)):
            actor["workspace"] = changed
            count = len(runtime.calls)
            assert client.get(f"{path}/queue").status_code == 404
            assert client.post(f"{path}/external-results", json=answer).status_code == 404
            assert client.get(f"/api/v1/ai/background-tasks?session_id={session_id}").status_code == 404
            assert len(runtime.calls) == count
            assert client.get("/api/v1/ai/background-tasks/task-1").status_code == 404
            assert runtime.calls[-1][1].runtime_owner_id != next(call[1].runtime_owner_id for call in runtime.calls if call[0] == "queue")


def test_schedule_lease_concurrency_manual_run_and_revocation_cascade(monkeypatch) -> None:
    engine = _sqlite_m2_engine()
    tenant_id, ws_id, user_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    _seed_workspaces(engine, tenant_id, ws_id)
    actor_state: dict[str, Any] = {
        "workspace": WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_id,
            workspace_slug="ws",
            workspace_status="active",
            user_id=user_id,
            workspace_role="member",
        ),
        "permissions": {"agent:read", "agent:configure", "agent:execute"},
    }
    runtime, gateway = _FakeRuntime(), _FakeGateway()
    app = _build_m2_app(engine, actor_state, runtime, gateway)

    with _patch_permission_helpers(monkeypatch, actor_state):
        client = TestClient(app)
        cred = client.post(
            "/api/v1/ai/credentials",
            json={"name": "Sched Key", "scope": "personal", "api_key": "sk-sched-key"},
        ).json()
        agent = client.post(
            "/api/v1/ai/agents",
            json={"name": "Sched Bot", "scope": "personal"},
        ).json()
        sched = client.post(
            "/api/v1/ai/schedules",
            json={
                "name": "Nightly Check",
                "agent_id": agent["id"],
                "credential_id": cred["id"],
                "model": "gpt-4o-mini",
                "prompt": "Summarize anomalies",
                "interval_minutes": 60,
                "enabled": True,
            },
        )
        assert sched.status_code == 201
        sched_id = sched.json()["id"]
        initial_next_run = sched.json()["next_run_at"]

        # Manual run_now executes & MUST NOT overwrite scheduled next_run_at
        manual_res = client.post(f"/api/v1/ai/schedules/{sched_id}/run")
        assert manual_res.status_code == 200
        assert manual_res.json()["trigger_kind"] == "manual"
        assert manual_res.json()["status"] == "succeeded"

        after_manual = client.get("/api/v1/ai/schedules").json()["items"][0]
        assert after_manual["next_run_at"] == initial_next_run

        # Seed running dispatch -> concurrent manual run returns 409 PREVIOUS_RUN_ACTIVE
        sched_uuid = uuid.UUID(sched_id)
        with Session(engine) as s:
            s.add(
                RuntimeScheduleDispatch(
                    tenant_id=tenant_id,
                    workspace_id=ws_id,
                    schedule_id=sched_uuid,
                    owner_user_id=user_id,
                    trigger_kind="scheduled",
                    status="running",
                    request_id="req-in-flight",
                    started_at=datetime.now(UTC),
                )
            )
            row = s.get(RuntimeSchedule, sched_uuid)
            assert row is not None
            row.next_run_at = datetime.now(UTC) - timedelta(minutes=5)
            row.lease_owner = None
            row.lease_until = None
            s.add(row)
            s.commit()

        conflict_res = client.post(f"/api/v1/ai/schedules/{sched_id}/run")
        assert conflict_res.status_code == 409
        assert conflict_res.json()["code"] == "PREVIOUS_RUN_ACTIVE"

        # Clean synthetic running dispatch and test dual-worker lease claim exact-once
        with Session(engine) as s:
            for d in s.exec(select(RuntimeScheduleDispatch)).all():
                if d.status == "running":
                    s.delete(d)
            s.commit()

        # Also exercise workspace_ids=None via list_active_workspace_ids + WorkspaceUnitOfWork:
        # archived workspaces are automatically excluded from schedule discovery.
        archived_ws_id = uuid.uuid4()
        _seed_workspaces(engine, tenant_id, archived_ws_id, status="archived")
        with Session(engine) as s:
            archived_sched = RuntimeSchedule(
                tenant_id=tenant_id,
                workspace_id=archived_ws_id,
                owner_user_id=user_id,
                owner_display_name="Actor",
                name="Archived Should Skip",
                description="",
                agent_id=uuid.UUID(agent["id"]),
                credential_id=uuid.UUID(cred["id"]),
                model="gpt-4o-mini",
                prompt="should never run",
                interval_minutes=60,
                enabled=True,
                status="active",
                status_reason="",
                next_run_at=datetime.now(UTC) - timedelta(minutes=10),
            )
            s.add(archived_sched)
            s.commit()

        with Session(engine) as s1, Session(engine) as s2:
            # First worker claims via list_active_workspace_ids (workspace_ids=None) and
            # executes; second worker runs right after and finds nothing due / skips archived.
            async def _compete():
                r1 = await claim_and_run_due_schedules(
                    s1,
                    tenant_id,
                    runtime=runtime,
                    gateway=gateway,
                    worker_id="worker-1",
                    workspace_ids=None,
                    permission_checker=lambda *_a, **_k: True,
                )
                r2 = await claim_and_run_due_schedules(
                    s2,
                    tenant_id,
                    runtime=runtime,
                    gateway=gateway,
                    worker_id="worker-2",
                    workspace_ids=None,
                    permission_checker=lambda *_a, **_k: True,
                )
                return r1, r2

            dispatches_1, dispatches_2 = asyncio.run(_compete())
            assert len(dispatches_1) == 1
            assert dispatches_1[0].schedule_id == sched_uuid
            assert dispatches_1[0].trigger_kind == "scheduled"
            assert dispatches_1[0].status == "succeeded"
            assert dispatches_2 == []

        # Live permission revocation -> paused_revoked + revoked dispatch + no auto-resurrect
        with Session(engine) as s:
            row = s.get(RuntimeSchedule, sched_uuid)
            assert row is not None
            row.next_run_at = datetime.now(UTC) - timedelta(minutes=2)
            row.lease_owner = None
            row.lease_until = None
            s.add(row)
            s.commit()

            revoked_res = asyncio.run(
                claim_and_run_due_schedules(
                    s,
                    tenant_id,
                    runtime=runtime,
                    gateway=gateway,
                    worker_id="worker-rev",
                    workspace_ids=[ws_id],
                    permission_checker=lambda *_a, **_k: False,
                )
            )
            assert len(revoked_res) == 1
            assert revoked_res[0].status == "revoked"

            # Even if permissions return True, schedule stays paused_revoked!
            resurrect_attempt = asyncio.run(
                claim_and_run_due_schedules(
                    s,
                    tenant_id,
                    runtime=runtime,
                    gateway=gateway,
                    worker_id="worker-resurrect",
                    workspace_ids=[ws_id],
                    permission_checker=lambda *_a, **_k: True,
                )
            )
            assert resurrect_attempt == []
            s.expire_all()
            sched_after = s.get(RuntimeSchedule, sched_uuid)
            assert sched_after is not None
            assert sched_after.status == "paused_revoked"
            assert sched_after.enabled is False

        # Manual re-enable recovers schedule -> then test real outbox cascade (member revoked & workspace archived)
        re_enable = client.patch(
            f"/api/v1/ai/schedules/{sched_id}",
            json={"enabled": True},
        )
        assert re_enable.status_code == 200
        assert re_enable.json()["status"] == "active"

        # Seed active personal session & schedule, then dispatch outbox WorkspaceMemberRevokedV1
        sess_res = client.post(
            "/api/v1/ai/sessions",
            json={
                "agent_id": agent["id"],
                "credential_id": cred["id"],
                "model": "gpt-4o-mini",
            },
        )
        assert sess_res.status_code == 201

        saved_handlers_rev = EVENT_HANDLERS.get("platform.workspace_member.revoked")
        saved_handlers_arc = EVENT_HANDLERS.get("platform.workspace.archived")
        register_event_handler(
            "platform.workspace_member.revoked",
            "test-agentscope-member-revoked",
            lambda sess, ev, pl: handle_workspace_member_revoked(
                sess, ev, pl, runtime=runtime
            ),
        )
        register_event_handler(
            "platform.workspace.archived",
            "test-agentscope-workspace-archived",
            lambda sess, ev, pl: handle_workspace_archived(
                sess, ev, pl, runtime=runtime
            ),
        )
        try:
            with Session(engine) as s:
                enqueue_event(
                    session=s,
                    module_code="platform",
                    event_type="platform.workspace_member.revoked",
                    tenant_id=tenant_id,
                    aggregate_id=f"{ws_id}:{user_id}",
                    payload={
                        "tenant_id": str(tenant_id),
                        "workspace_id": str(ws_id),
                        "user_id": str(user_id),
                        "reason": "removed",
                    },
                )
                s.commit()
                delivered, failed = dispatch_pending_events(session=s)
                s.commit()
                assert (delivered, failed) == (1, 0)
                s.expire_all()
                sched_row = s.get(RuntimeSchedule, sched_uuid)
                assert sched_row is not None
                assert sched_row.status == "paused_revoked"
                assert sched_row.enabled is False
                assert len(runtime.interrupted_sessions) >= 1

                # Re-enable schedule then test platform.workspace.archived
                assert sched_row is not None
                sched_row.status = "active"
                sched_row.enabled = True
                s.add(sched_row)
                s.commit()

                enqueue_event(
                    session=s,
                    module_code="platform",
                    event_type="platform.workspace.archived",
                    tenant_id=tenant_id,
                    aggregate_id=str(ws_id),
                    payload={
                        "tenant_id": str(tenant_id),
                        "workspace_id": str(ws_id),
                    },
                )
                s.commit()
                delivered_arc, failed_arc = dispatch_pending_events(session=s)
                s.commit()
                assert (delivered_arc, failed_arc) == (1, 0)
                s.expire_all()
                sched_row_arc = s.get(RuntimeSchedule, sched_uuid)
                assert sched_row_arc is not None
                assert sched_row_arc.status == "paused_revoked"
                assert sched_row_arc.enabled is False
        finally:
            if saved_handlers_rev is None:
                EVENT_HANDLERS.pop("platform.workspace_member.revoked", None)
            else:
                EVENT_HANDLERS["platform.workspace_member.revoked"] = saved_handlers_rev
            if saved_handlers_arc is None:
                EVENT_HANDLERS.pop("platform.workspace.archived", None)
            else:
                EVENT_HANDLERS["platform.workspace.archived"] = saved_handlers_arc
