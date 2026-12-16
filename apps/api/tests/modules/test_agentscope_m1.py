"""Offline M1 test suite: Alembic head, DDD scope, HMAC, services, and SSE routes."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.api import deps as api_deps
from app.main import http_exception_handler
from app.modules.agentscope.application.agent_service import AgentService
from app.modules.agentscope.application.credential_service import CredentialService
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
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeValidationError,
    CredentialValidationError,
    ResourceConflictError,
    ResourceNotFoundError,
    actor_owner_id,
    can_read_scoped_resource,
    can_write_scoped_resource,
    mask_gateway_key,
    resolve_request_id,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeResource,
    RuntimeToolPolicy,
)
from app.modules.agentscope.infrastructure.runtime.signature import (
    build_signed_headers,
    canonical_request_string,
    compute_signature,
)
from app.modules.agentscope.routes import (
    agents_router,
    credentials_router,
    models_router,
    sessions_router,
)
from app.modules.agentscope.routes.dependencies import (
    get_gateway_model_client,
    get_runtime_port,
)
from app.modules.gateway.public_api.execution_tokens import GatewayExecutionToken
from app.platform.web_api import WorkspaceContext


def _sqlite_workspace_engine():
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
                "UNIQUE (id, tenant_id))"
            )
        )
    SQLModel.metadata.create_all(
        engine,
        tables=[
            RuntimeCredential.__table__,
            RuntimeResource.__table__,
            RuntimeToolPolicy.__table__,
        ],
    )
    return engine


class _FakeRuntime(AgentRuntimePort):
    def __init__(self) -> None:
        self.calls: list[tuple[str, Any]] = []
        self.counter = 0
        self.running_sessions: set[str] = set()
        self.db_closed_on_stream: bool | None = None
        self.spy_session: Any = None
        self.stream_chunks: list[bytes] = [
            b'id: evt-1\nevent: REPLY_START\ndata: {"reply_id":"r1"}\n\n',
            b'id: evt-2\nevent: TEXT_BLOCK_DELTA\ndata: {"reply_id":"r1","delta":"ok"}\n\n',
            b'id: evt-3\nevent: REPLY_END\ndata: {"reply_id":"r1"}\n\n',
        ]

    def _next(self, prefix: str) -> str:
        self.counter += 1
        return f"{prefix}-{self.counter}"

    async def create_agent(
        self, ctx: RuntimeRequestContext, payload: RuntimeAgentPayload
    ) -> RuntimeAgentResult:
        rid = self._next("rt-agent")
        self.calls.append(("create_agent", (ctx, payload, rid)))
        return RuntimeAgentResult(runtime_resource_id=rid)

    async def update_agent(
        self,
        ctx: RuntimeRequestContext,
        runtime_agent_id: str,
        payload: RuntimeAgentPayload,
    ) -> RuntimeAgentResult:
        self.calls.append(("update_agent", (ctx, runtime_agent_id, payload)))
        return RuntimeAgentResult(runtime_resource_id=runtime_agent_id)

    async def delete_agent(
        self, ctx: RuntimeRequestContext, runtime_agent_id: str
    ) -> None:
        self.calls.append(("delete_agent", (ctx, runtime_agent_id)))

    async def create_credential(
        self, ctx: RuntimeRequestContext, payload: RuntimeCredentialPayload
    ) -> RuntimeCredentialResult:
        cid = self._next("rt-cred")
        self.calls.append(("create_credential", (ctx, payload, cid)))
        return RuntimeCredentialResult(runtime_credential_id=cid)

    async def update_credential(
        self,
        ctx: RuntimeRequestContext,
        runtime_credential_id: str,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult:
        self.calls.append(
            ("update_credential", (ctx, runtime_credential_id, payload))
        )
        return RuntimeCredentialResult(runtime_credential_id=runtime_credential_id)

    async def delete_credential(
        self, ctx: RuntimeRequestContext, runtime_credential_id: str
    ) -> None:
        self.calls.append(("delete_credential", (ctx, runtime_credential_id)))

    async def create_session(
        self, ctx: RuntimeRequestContext, payload: RuntimeSessionPayload
    ) -> RuntimeSessionResult:
        sid = self._next("rt-sess")
        self.calls.append(("create_session", (ctx, payload, sid)))
        return RuntimeSessionResult(runtime_session_id=sid, status="idle")

    async def update_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        payload: RuntimeSessionPayload,
        *,
        runtime_agent_id: str,
    ) -> RuntimeSessionResult:
        self.calls.append(
            ("update_session", (ctx, runtime_session_id, payload, runtime_agent_id))
        )
        return RuntimeSessionResult(runtime_session_id=runtime_session_id, status="idle")

    async def delete_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> None:
        if runtime_session_id in self.running_sessions:
            raise ResourceConflictError(
                "该会话正在生成回复，请先停止生成后再删除", code="SESSION_RUNNING"
            )
        self.calls.append(
            ("delete_session", (ctx, runtime_session_id, runtime_agent_id))
        )

    async def list_session_messages(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> list[RuntimeMessageRecord]:
        self.calls.append(
            ("list_messages", (ctx, runtime_session_id, runtime_agent_id))
        )
        return [
            RuntimeMessageRecord(
                id="m1",
                role="assistant",
                content=[{"type": "text", "text": "hello from runtime"}],
            )
        ]

    async def get_session_status(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> str:
        return "running" if runtime_session_id in self.running_sessions else "idle"

    async def send_message(
        self,
        ctx: RuntimeRequestContext,
        *,
        runtime_agent_id: str,
        runtime_session_id: str,
        content: str,
        sender_name: str | None = None,
    ) -> dict[str, Any]:
        self.calls.append(
            ("send_message", (ctx, runtime_agent_id, runtime_session_id, content, sender_name))
        )
        return {"accepted": True}

    async def interrupt_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> bool:
        self.calls.append(
            ("interrupt", (ctx, runtime_session_id, runtime_agent_id))
        )
        self.running_sessions.discard(runtime_session_id)
        return True

    async def open_session_stream(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
        last_event_id: str | None = None,
    ) -> RuntimeStreamHandle:
        if self.spy_session is not None:
            self.db_closed_on_stream = self.spy_session.closed
        self.calls.append(
            (
                "open_stream",
                (ctx, runtime_session_id, runtime_agent_id, last_event_id),
            )
        )

        async def _chunks() -> AsyncIterator[bytes]:
            for chunk in self.stream_chunks:
                yield chunk

        return RuntimeStreamHandle(
            chunks=_chunks(),
            headers={"X-Request-ID": ctx.request_id},
        )


@dataclass
class _FakeGateway(GatewayModelClient):
    valid_keys: dict[str, list[GatewayModelItem]] = field(default_factory=dict)
    calls: list[tuple[str, uuid.UUID, uuid.UUID, str]] = field(default_factory=list)
    issued_tokens: list[str] = field(default_factory=list)

    async def list_models(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayModelItem]:
        self.calls.append((api_key, tenant_id, workspace_id, request_id))
        if api_key not in self.valid_keys:
            raise CredentialValidationError("Invalid gateway API key")
        return self.valid_keys[api_key]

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
        if api_key not in self.valid_keys:
            raise CredentialValidationError("Invalid gateway API key")
        token = f"syn_exec_v1.fake.{len(self.issued_tokens) + 1}"
        self.issued_tokens.append(token)
        return GatewayExecutionToken(
            execution_token=token,
            key_id=str(uuid.uuid4()),
            expires_at=2_000_000_000,
            ttl_seconds=ttl_seconds,
        )


class _SpySession:
    """Thin Session proxy tracking close() calls before streaming."""

    def __init__(self, inner: Session) -> None:
        self._inner = inner
        self.closed = False

    def __getattr__(self, item: str) -> Any:
        return getattr(self._inner, item)

    def close(self) -> None:
        self.closed = True
        self._inner.close()


def _seed_workspaces(engine, tenant_id: uuid.UUID, *workspace_ids: uuid.UUID) -> None:
    with engine.begin() as conn:
        for wid in workspace_ids:
            conn.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id) VALUES (:wid, :tid)"
                ),
                {"wid": wid.hex, "tid": tenant_id.hex},
            )


def test_alembic_agentscope_single_head_is_runtime_core() -> None:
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
    rev = script.get_revision("agentscope_runtime_core")
    assert rev is not None
    assert rev.down_revision == "agentscope_schedule_runtime"


def test_domain_scoping_masking_and_signature_primitives() -> None:
    t_id, ws_id, user_a, user_b = (
        uuid.uuid4(),
        uuid.uuid4(),
        uuid.uuid4(),
        uuid.uuid4(),
    )
    a_owner = actor_owner_id(t_id, ws_id, user_a)
    ws_owner = workspace_owner_id(t_id, ws_id)
    assert len(a_owner) == 64
    assert len(ws_owner) == 64
    assert a_owner != ws_owner

    assert can_read_scoped_resource("workspace", owner_user_id=user_a, actor_user_id=user_b)
    assert not can_read_scoped_resource("personal", owner_user_id=user_a, actor_user_id=user_b)
    assert can_write_scoped_resource(
        "workspace",
        owner_user_id=user_a,
        actor_user_id=user_b,
        has_write_permission=True,
        is_workspace_writable=True,
    )
    assert not can_write_scoped_resource(
        "workspace",
        owner_user_id=user_a,
        actor_user_id=user_b,
        has_write_permission=True,
        is_workspace_writable=False,
    )
    assert not can_write_scoped_resource(
        "personal",
        owner_user_id=user_a,
        actor_user_id=user_b,
        has_write_permission=True,
        is_workspace_writable=True,
    )

    assert mask_gateway_key("sk-synapse-secret-9876") == "sk-syn...****9876"
    assert mask_gateway_key("abcd") == "****"
    assert resolve_request_id("req-valid_1.2:3") == "req-valid_1.2:3"
    assert len(resolve_request_id("bad header with space!")) == 32

    headers = build_signed_headers(
        secret="s" * 40,
        method="POST",
        path="/sessions/",
        body_bytes=b"{}",
        runtime_owner_id=a_owner,
        workspace_owner_id=ws_owner,
        tenant_id=str(t_id),
        workspace_id=str(ws_id),
        actor_user_id=str(user_a),
        request_id="req-1",
        timestamp=1_700_000_000,
    )
    expected_canonical = canonical_request_string(
        "POST",
        "/sessions/",
        "",
        "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
        headers,
    )
    assert headers["X-Synapse-Signature"] == compute_signature("s" * 40, expected_canonical)


def test_credential_service_encryption_gateway_validation_and_isolation() -> None:
    async def _run() -> None:
        engine = _sqlite_workspace_engine()
        tenant_id = uuid.uuid4()
        ws_1, ws_2 = uuid.uuid4(), uuid.uuid4()
        user_a, user_b = uuid.uuid4(), uuid.uuid4()
        _seed_workspaces(engine, tenant_id, ws_1, ws_2)

        runtime = _FakeRuntime()
        gateway = _FakeGateway(
            valid_keys={
                "sk-valid-shared-1234": [GatewayModelItem(id="gpt-4o-mini", owned_by="openai")],
                "sk-valid-personal-5678": [GatewayModelItem(id="claude-3-7", owned_by="anthropic")],
            }
        )
        service = CredentialService(runtime=runtime, gateway=gateway)

        ctx_a_ws1 = WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_1,
            workspace_slug="ws-1",
            workspace_status="active",
            user_id=user_a,
            workspace_role="member",
        )
        ctx_b_ws1 = WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_1,
            workspace_slug="ws-1",
            workspace_status="active",
            user_id=user_b,
            workspace_role="member",
        )
        ctx_a_ws2 = WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_2,
            workspace_slug="ws-2",
            workspace_status="active",
            user_id=user_a,
            workspace_role="owner",
        )

        with Session(engine) as session:
            with pytest.raises(CredentialValidationError):
                await service.create_credential(
                    session,
                    workspace=ctx_a_ws1,
                    name="invalid",
                    scope="workspace",
                    api_key="sk-bad-key",
                    owner_display_name="Alice",
                    request_id="req-bad",
                    has_configure=True,
                    is_workspace_writable=True,
                )

            shared = await service.create_credential(
                session,
                workspace=ctx_a_ws1,
                name="Shared Key",
                scope="workspace",
                api_key="sk-valid-shared-1234",
                owner_display_name="Alice",
                request_id="req-shared",
                has_configure=True,
                is_workspace_writable=True,
            )
            assert shared.key_prefix_masked == "sk-val...****1234"
            assert "1234" in shared.key_prefix_masked and "sk-valid-shared-1234" not in shared.key_prefix_masked

            personal_a = await service.create_credential(
                session,
                workspace=ctx_a_ws1,
                name="Alice Key",
                scope="personal",
                api_key="sk-valid-personal-5678",
                owner_display_name="Alice",
                request_id="req-personal",
                has_configure=True,
                is_workspace_writable=True,
            )

            b_list = service.list_credentials(
                session,
                workspace=ctx_b_ws1,
                has_configure=False,
                is_workspace_writable=True,
            )
            assert [c.id for c in b_list] == [shared.id]
            assert not b_list[0].can_edit
            assert not b_list[0].can_delete

            with pytest.raises(ResourceNotFoundError):
                await service.list_models_for_credential(
                    session,
                    workspace=ctx_b_ws1,
                    credential_id=personal_a.id,
                    request_id="req-b-forbid",
                )

            with pytest.raises(ResourceNotFoundError):
                await service.list_models_for_credential(
                    session,
                    workspace=ctx_a_ws2,
                    credential_id=shared.id,
                    request_id="req-cross-ws",
                )

            # Cross-scope Fernet ciphertext substitution fails closed
            from app.modules.agentscope.application.credential_service import (
                _encode_bound_key,
            )

            with Session(engine) as tamper_session:
                row = tamper_session.get(RuntimeCredential, shared.id)
                assert row is not None
                row.encrypted_gateway_key = _encode_bound_key(
                    tenant_id=uuid.uuid4(),
                    workspace_id=ws_1,
                    credential_id=shared.id,
                    api_key="sk-valid-shared-1234",
                )
                tamper_session.add(row)
                tamper_session.commit()

            session.expire_all()
            with pytest.raises(CredentialValidationError):
                await service.list_models_for_credential(
                    session,
                    workspace=ctx_b_ws1,
                    credential_id=shared.id,
                    request_id="req-tamper",
                )

            with Session(engine) as restore_session:
                row = restore_session.get(RuntimeCredential, shared.id)
                assert row is not None
                row.encrypted_gateway_key = _encode_bound_key(
                    tenant_id=tenant_id,
                    workspace_id=ws_1,
                    credential_id=shared.id,
                    api_key="sk-valid-shared-1234",
                )
                restore_session.add(row)
                restore_session.commit()
            session.expire_all()

            models = await service.list_models_for_credential(
                session,
                workspace=ctx_b_ws1,
                credential_id=shared.id,
                request_id="req-b-models",
            )
            assert [m.id for m in models] == ["gpt-4o-mini"]

    asyncio.run(_run())


def test_agent_service_rejects_personal_credential_on_workspace_agent() -> None:
    async def _run() -> None:
        engine = _sqlite_workspace_engine()
        tenant_id, ws_1, user_a = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
        _seed_workspaces(engine, tenant_id, ws_1)

        runtime = _FakeRuntime()
        gateway = _FakeGateway(
            valid_keys={"sk-personal-key-0001": [GatewayModelItem(id="model-1")]}
        )
        cred_svc = CredentialService(runtime=runtime, gateway=gateway)
        agent_svc = AgentService(runtime=runtime)
        ctx_a = WorkspaceContext(
            tenant_id=tenant_id,
            workspace_id=ws_1,
            workspace_slug="ws-1",
            workspace_status="active",
            user_id=user_a,
            workspace_role="owner",
        )

        with Session(engine) as session:
            personal_cred = await cred_svc.create_credential(
                session,
                workspace=ctx_a,
                name="Personal Only",
                scope="personal",
                api_key="sk-personal-key-0001",
                owner_display_name="Alice",
                request_id="r1",
                has_configure=True,
                is_workspace_writable=True,
            )
            with pytest.raises(AgentScopeValidationError):
                await agent_svc.create_agent(
                    session,
                    workspace=ctx_a,
                    name="Shared Agent",
                    description="",
                    system_prompt="hi",
                    scope="workspace",
                    default_credential_id=personal_cred.id,
                    default_model="model-1",
                    owner_display_name="Alice",
                    request_id="r2",
                    has_configure=True,
                    is_workspace_writable=True,
                )

    asyncio.run(_run())


@contextmanager
def _build_m1_route_client(
    *,
    engine,
    runtime: _FakeRuntime,
    gateway: _FakeGateway,
    workspace_ctx_holder: dict[str, WorkspaceContext],
    granted_permissions: set[str],
):
    from fastapi import HTTPException

    app = FastAPI()
    app.add_exception_handler(HTTPException, http_exception_handler)
    for r in (agents_router, credentials_router, models_router, sessions_router):
        app.include_router(r, prefix="/api/v1")

    def override_get_db():
        with Session(engine) as s:
            spy = _SpySession(s)
            runtime.spy_session = spy
            yield spy

    def override_workspace_ctx():
        return workspace_ctx_holder["current"]

    app.dependency_overrides[api_deps.get_db] = override_get_db
    app.dependency_overrides[api_deps.get_current_workspace_context] = (
        override_workspace_ctx
    )
    app.dependency_overrides[get_runtime_port] = lambda: runtime
    app.dependency_overrides[get_gateway_model_client] = lambda: gateway

    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(
            "app.api.deps.evaluate_module_access",
            lambda session, tenant_id, module_code: type("Decision", (), {"allowed": True, "error_code": None})(),
        )
        mp.setattr(
            "app.api.deps.user_has_permission",
            lambda session, current_user, tenant_id, permission_code: permission_code in granted_permissions,
        )
        mp.setattr(
            "app.modules.agentscope.routes.dependencies.workspace_actor_has_module_access",
            lambda session, *, tenant_id, workspace_id, user_id, module_code, permission_code, write=False: permission_code in granted_permissions,
        )
        mp.setattr(
            "app.modules.agentscope.routes.dependencies.resolve_actor_display_name",
            lambda user_directory, workspace: "Actor",
        )
        # Override FastAPI CurrentUser + CurrentTenant inside require_module_access closure
        from app.platform.web_api import UserDirectoryDep

        app.dependency_overrides[api_deps.get_current_user] = lambda: type(
            "U",
            (),
            {
                "id": workspace_ctx_holder["current"].user_id,
                "is_active": True,
                "is_superuser": False,
            },
        )()
        app.dependency_overrides[api_deps.get_current_tenant_context] = lambda: type(
            "T",
            (),
            {"tenant_id": workspace_ctx_holder["current"].tenant_id},
        )()
        app.dependency_overrides[UserDirectoryDep.__metadata__[0].dependency] = lambda: type(
            "UD", (), {"get_users": lambda self, ids: []}
        )()

        with TestClient(app) as client:
            yield client


def test_routes_permissions_models_stream_db_close_and_isolation() -> None:
    engine = _sqlite_workspace_engine()
    tenant_id = uuid.uuid4()
    ws_1 = uuid.uuid4()
    user_a, user_b = uuid.uuid4(), uuid.uuid4()
    _seed_workspaces(engine, tenant_id, ws_1)

    runtime = _FakeRuntime()
    gateway = _FakeGateway(
        valid_keys={"sk-gateway-valid-abcd": [GatewayModelItem(id="deepseek-chat")]}
    )
    ctx_a = WorkspaceContext(
        tenant_id=tenant_id,
        workspace_id=ws_1,
        workspace_slug="ws-1",
        workspace_status="active",
        user_id=user_a,
        workspace_role="owner",
    )
    ctx_b = WorkspaceContext(
        tenant_id=tenant_id,
        workspace_id=ws_1,
        workspace_slug="ws-1",
        workspace_status="active",
        user_id=user_b,
        workspace_role="member",
    )
    ctx_viewer = WorkspaceContext(
        tenant_id=tenant_id,
        workspace_id=ws_1,
        workspace_slug="ws-1",
        workspace_status="active",
        user_id=user_b,
        workspace_role="viewer",
    )
    holder = {"current": ctx_a}
    granted = {"agent:read", "agent:configure", "agent:execute"}

    with _build_m1_route_client(
        engine=engine,
        runtime=runtime,
        gateway=gateway,
        workspace_ctx_holder=holder,
        granted_permissions=granted,
    ) as client:
        # 1. Invalid key rejected with 422 + X-Request-ID
        bad_cred = client.post(
            "/api/v1/ai/credentials",
            headers={"X-Request-ID": "req-cred-bad"},
            json={"name": "Bad", "scope": "workspace", "api_key": "sk-nope"},
        )
        assert bad_cred.status_code == 422
        assert bad_cred.headers["x-request-id"] == "req-cred-bad"

        # 2. Valid workspace credential + models discovery
        ok_cred = client.post(
            "/api/v1/ai/credentials",
            headers={"X-Request-ID": "req-cred-ok"},
            json={
                "name": "Workspace Gateway",
                "scope": "workspace",
                "api_key": "sk-gateway-valid-abcd",
            },
        )
        assert ok_cred.status_code == 201
        cred_id = ok_cred.json()["id"]
        assert "sk-gateway-valid-abcd" not in ok_cred.text

        models_resp = client.get(f"/api/v1/ai/models?credential_id={cred_id}")
        assert models_resp.status_code == 200
        assert [m["id"] for m in models_resp.json()["models"]] == ["deepseek-chat"]

        # 3. Create workspace agent + personal session for user A
        agent_resp = client.post(
            "/api/v1/ai/agents",
            json={
                "name": "Workspace Bot",
                "scope": "workspace",
                "system_prompt": "Be concise",
                "default_credential_id": cred_id,
                "default_model": "deepseek-chat",
            },
        )
        assert agent_resp.status_code == 201
        agent_id = agent_resp.json()["id"]

        sess_resp = client.post(
            "/api/v1/ai/sessions",
            json={"agent_id": agent_id, "name": "Alice Session"},
        )
        assert sess_resp.status_code == 201
        session_id = sess_resp.json()["id"]
        create_session_call = next(
            call for call in runtime.calls if call[0] == "create_session"
        )
        expected_runtime_agent_id = create_session_call[1][1].runtime_agent_id
        assert expected_runtime_agent_id.startswith("rt-agent-")

        # 4. Stream SSE forwards Last-Event-ID & closes DB session BEFORE stream opens
        stream_resp = client.get(
            f"/api/v1/ai/sessions/{session_id}/stream",
            headers={"Last-Event-ID": "evt-0", "X-Request-ID": "req-stream-1"},
        )
        assert stream_resp.status_code == 200
        assert "text/event-stream" in stream_resp.headers["content-type"]
        assert stream_resp.headers["x-request-id"] == "req-stream-1"
        assert "REPLY_START" in stream_resp.text
        assert "REPLY_END" in stream_resp.text
        assert runtime.db_closed_on_stream is True
        assert runtime.calls[-1][0] == "open_stream"
        assert runtime.calls[-1][1][3] == "evt-0"
        assert runtime.calls[-1][1][2] == expected_runtime_agent_id

        msg_resp = client.get(f"/api/v1/ai/sessions/{session_id}/messages")
        assert msg_resp.status_code == 200
        assert runtime.calls[-1][0] == "list_messages"
        assert runtime.calls[-1][1][2] == expected_runtime_agent_id

        other_agent_resp = client.post(
            "/api/v1/ai/agents",
            json={
                "name": "Other Bot",
                "scope": "workspace",
                "system_prompt": "Other",
            },
        )
        assert other_agent_resp.status_code == 201
        switch_resp = client.patch(
            f"/api/v1/ai/sessions/{session_id}",
            json={"agent_id": other_agent_resp.json()["id"]},
        )
        assert switch_resp.status_code == 422
        assert switch_resp.json()["code"] == "SESSION_AGENT_IMMUTABLE"

        rename_resp = client.patch(
            f"/api/v1/ai/sessions/{session_id}",
            json={"name": "Renamed Session"},
        )
        assert rename_resp.status_code == 200
        assert rename_resp.json()["name"] == "Renamed Session"
        assert runtime.calls[-1][0] == "update_session"
        assert runtime.calls[-1][1][3] == expected_runtime_agent_id

        # 5. Viewer is strictly 403 on write endpoints
        holder["current"] = ctx_viewer
        viewer_send = client.post(
            f"/api/v1/ai/sessions/{session_id}/messages",
            json={"content": "hello"},
        )
        assert viewer_send.status_code == 403

        # 6. User B cannot access User A's personal session (404 isolation)
        holder["current"] = ctx_b
        other_sess = client.get(f"/api/v1/ai/sessions/{session_id}")
        assert other_sess.status_code == 404
        other_stream = client.get(f"/api/v1/ai/sessions/{session_id}/stream")
        assert other_stream.status_code == 404

        # 7. User A can interrupt cleanly
        holder["current"] = ctx_a
        int_resp = client.post(f"/api/v1/ai/sessions/{session_id}/interrupt")
        assert int_resp.status_code == 200
        assert int_resp.json()["interrupted"] is True
        assert runtime.calls[-1][0] == "interrupt"
        assert runtime.calls[-1][1][2] == expected_runtime_agent_id
