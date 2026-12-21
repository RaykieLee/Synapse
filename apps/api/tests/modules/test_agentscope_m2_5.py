"""Offline M2.5 test suite: Knowledge Base, Gateway embeddings, signed downloads & hardening."""

from __future__ import annotations

import time
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.api import deps as api_deps
from app.main import http_exception_handler
from app.modules.agentscope.application import schedule_service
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
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeKnowledgeBase,
    RuntimeKnowledgeDocument,
    RuntimeResource,
    RuntimeSchedule,
    RuntimeScheduleDispatch,
    RuntimeToolAudit,
    RuntimeToolPolicy,
)
from app.modules.agentscope.routes import (
    agents_router,
    credentials_router,
)
from app.modules.agentscope.routes.dependencies import (
    get_gateway_model_client,
    get_runtime_port,
)
from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.domain.execution_token import issue_execution_token
from app.modules.gateway.infrastructure.models import ApiKey, GatewayBase, Provider
from app.modules.gateway.interfaces.openai_routes import router as gateway_openai_router
from app.modules.gateway.public_api.execution_tokens import GatewayExecutionToken
from app.platform.infra.file_directory import (
    SqlFileAssetDirectory,
    compute_file_download_signature,
)
from app.platform.infra.file_models import FileAsset
from app.platform.infra.files_router import router as platform_files_router
from app.platform.web_api import (
    FileAssetDirectoryDep,
    UserDirectoryDep,
    WorkspaceContext,
)


def _sqlite_m2_5_engine():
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
        conn.execute(text("CREATE TABLE tenant (id CHAR(32) PRIMARY KEY)"))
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
            FileAsset.__table__,
            RuntimeCredential.__table__,
            RuntimeResource.__table__,
            RuntimeSchedule.__table__,
            RuntimeScheduleDispatch.__table__,
            RuntimeToolPolicy.__table__,
            RuntimeToolAudit.__table__,
            RuntimeKnowledgeBase.__table__,
            RuntimeKnowledgeDocument.__table__,
        ],
    )
    return engine


def _seed_tenant_workspace(
    engine,
    tenant_id: uuid.UUID,
    *workspace_ids: uuid.UUID,
    status: str = "active",
) -> None:
    with engine.begin() as conn:
        conn.execute(
            text("INSERT OR IGNORE INTO tenant (id) VALUES (:tid)"),
            {"tid": tenant_id.hex},
        )
        for wid in workspace_ids:
            conn.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, status) "
                    "VALUES (:wid, :tid, :status)"
                ),
                {"wid": wid.hex, "tid": tenant_id.hex, "status": status},
            )


class _FakeGateway(GatewayModelClient):
    async def list_models(
        self,
        *,
        api_key: str,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayModelItem]:
        return [
            GatewayModelItem(id="text-embedding-3-small", owned_by="synapse"),
            GatewayModelItem(id="gpt-4o-mini", owned_by="synapse"),
        ]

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
        return GatewayExecutionToken(
            execution_token=f"syn_exec_v1.fake.{uuid.uuid4().hex[:8]}",
            key_id=uuid.uuid4(),
            expires_at=2_000_000_000,
            ttl_seconds=ttl_seconds,
        )


class _FakeRuntime(AgentRuntimePort):
    def __init__(self) -> None:
        self.counter = 0

    def _next(self, prefix: str) -> str:
        self.counter += 1
        return f"{prefix}-{self.counter}"

    async def create_agent(
        self, ctx: RuntimeRequestContext, payload: RuntimeAgentPayload
    ) -> RuntimeAgentResult:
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
        return None

    async def create_credential(
        self, ctx: RuntimeRequestContext, payload: RuntimeCredentialPayload
    ) -> RuntimeCredentialResult:
        return RuntimeCredentialResult(runtime_credential_id=self._next("cred"))

    async def update_credential(
        self,
        ctx: RuntimeRequestContext,
        runtime_credential_id: str,
        payload: RuntimeCredentialPayload,
    ) -> RuntimeCredentialResult:
        return RuntimeCredentialResult(runtime_credential_id=runtime_credential_id)

    async def delete_credential(
        self, ctx: RuntimeRequestContext, runtime_credential_id: str
    ) -> None:
        return None

    async def create_session(
        self, ctx: RuntimeRequestContext, payload: RuntimeSessionPayload
    ) -> RuntimeSessionResult:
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
        return None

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
        return {"status": "accepted"}

    async def interrupt_session(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
    ) -> bool:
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
        return {"status": "ok", "tool_name": "bash"}

    async def open_session_stream(
        self,
        ctx: RuntimeRequestContext,
        runtime_session_id: str,
        *,
        runtime_agent_id: str,
        last_event_id: str | None = None,
    ) -> RuntimeStreamHandle:
        async def _chunks():
            yield b'id: e1\nevent: REPLY_END\ndata: {"reply_id":"r1"}\n\n'

        return RuntimeStreamHandle(
            chunks=_chunks(),
            headers={"X-Request-ID": ctx.request_id},
        )


@contextmanager
def _patch_permissions(monkeypatch, actor_state: dict[str, Any]):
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


def _build_m2_5_app(
    engine,
    actor_state: dict[str, Any],
    runtime: _FakeRuntime,
    gateway: _FakeGateway,
) -> FastAPI:
    app = FastAPI()
    app.add_exception_handler(HTTPException, http_exception_handler)
    app.include_router(agents_router, prefix="/api/v1")
    app.include_router(credentials_router, prefix="/api/v1")
    app.include_router(platform_files_router, prefix="/api/v1")

    def _override_session():
        with Session(engine) as s:
            yield s

    app.dependency_overrides[api_deps.get_db] = _override_session
    app.dependency_overrides[api_deps.get_current_workspace_context] = (
        lambda: actor_state["workspace"]
    )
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
        "T", (), {"tenant_id": actor_state["workspace"].tenant_id}
    )()
    app.dependency_overrides[api_deps.get_optional_current_user] = lambda: None
    app.dependency_overrides[api_deps.get_optional_tenant_id] = lambda: None
    app.dependency_overrides[UserDirectoryDep.__metadata__[0].dependency] = (
        lambda: type("UD", (), {"get_users": lambda _self, _ids: []})()
    )
    app.dependency_overrides[FileAssetDirectoryDep.__metadata__[0].dependency] = (
        lambda: SqlFileAssetDirectory(Session(engine))
    )
    app.dependency_overrides[get_runtime_port] = lambda: runtime
    app.dependency_overrides[get_gateway_model_client] = lambda: gateway
    return app


def test_alembic_m2_5_single_head_and_dual_rls_migration() -> None:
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
    assert script.get_heads() == ["agentscope_p6_sop"]
    assert script.get_revision("agentscope_p6_sop").down_revision == "agentscope_p5_channels"
    assert script.get_revision("agentscope_p5_channels").down_revision == "agentscope_p4_cron"
    assert script.get_revision("agentscope_p4_cron").down_revision == "agentscope_p1_native_rag"
    assert script.get_revision("agentscope_p1_native_rag").down_revision == "agentscope_m2_5_knowledge"
    rev = script.get_revision("agentscope_m2_5_knowledge")
    assert rev is not None
    assert rev.down_revision == "agentscope_m2_governance"

    mig_source = (
        migrations_dir / "versions" / "agentscope_m2_5_knowledge.py"
    ).read_text(encoding="utf-8")
    for tbl in ("runtime_knowledge_base", "runtime_knowledge_document"):
        assert f'_enable_workspace_rls("{tbl}")' in mig_source
    assert "ENABLE ROW LEVEL SECURITY" in mig_source
    assert "FORCE ROW LEVEL SECURITY" in mig_source


def test_platform_signed_file_directory_and_download_route(
    monkeypatch, tmp_path: Path
) -> None:
    engine = _sqlite_m2_5_engine()
    tenant_a, tenant_b = uuid.uuid4(), uuid.uuid4()
    _seed_tenant_workspace(engine, tenant_a, uuid.uuid4())
    _seed_tenant_workspace(engine, tenant_b, uuid.uuid4())

    sample_file = tmp_path / "handbook.txt"
    sample_file.write_text("synapse-signed-payload", encoding="utf-8")
    monkeypatch.setattr("app.platform.infra.storage_impl.get_upload_root", lambda: tmp_path)

    file_a_id, file_b_id = uuid.uuid4(), uuid.uuid4()
    with Session(engine) as s:
        s.add(
            FileAsset(
                id=file_a_id,
                tenant_id=tenant_a,
                original_name="handbook-arch.txt",
                stored_name="handbook.txt",
                content_type="text/plain",
                extension="txt",
                size=22,
                sha256="a" * 64,
                storage_provider="local",
                storage_path="handbook.txt",
                is_public=False,
            )
        )
        s.add(
            FileAsset(
                id=file_b_id,
                tenant_id=tenant_b,
                original_name="other-arch.txt",
                stored_name="other.txt",
                content_type="text/plain",
                extension="txt",
                size=10,
                sha256="b" * 64,
                storage_provider="local",
                storage_path="other.txt",
                is_public=False,
            )
        )
        s.commit()

        directory = SqlFileAssetDirectory(s)
        listed_a = directory.list_accessible_files(tenant_id=tenant_a, q="arch")
        assert [row.id for row in listed_a] == [file_a_id]
        assert directory.issue_signed_download(tenant_id=tenant_a, file_id=file_b_id) is None

        signed = directory.issue_signed_download(
            tenant_id=tenant_a, file_id=file_a_id, expires_in_seconds=120
        )
        assert signed is not None
        assert signed.download_url.startswith(f"/api/v1/files/{file_a_id}/download?")

    actor_state: dict[str, Any] = {
        "workspace": WorkspaceContext(
            tenant_id=tenant_a,
            workspace_id=uuid.uuid4(),
            workspace_slug="ws",
            workspace_status="active",
            user_id=uuid.uuid4(),
            workspace_role="member",
        ),
        "permissions": {"agent:read"},
    }
    app = _build_m2_5_app(engine, actor_state, _FakeRuntime(), _FakeGateway())
    client = TestClient(app)

    ok_res = client.get(signed.download_url)
    assert ok_res.status_code == 200
    assert ok_res.text == "synapse-signed-payload"

    tampered = signed.download_url[:-1] + ("0" if signed.download_url[-1] != "0" else "1")
    assert client.get(tampered).status_code == 403

    expired_exp = int(time.time()) - 10
    expired_sig = compute_file_download_signature(
        tenant_id=tenant_a, file_id=file_a_id, exp=expired_exp
    )
    assert (
        client.get(
            f"/api/v1/files/{file_a_id}/download?exp={expired_exp}&sig={expired_sig}"
        ).status_code
        == 403
    )


def test_gateway_v1_embeddings_mock_and_execution_token_isolation(monkeypatch) -> None:
    secret = "e" * 40
    monkeypatch.setattr(
        "app.modules.gateway.interfaces.openai_routes.settings.GATEWAY_INTERNAL_SECRET",
        secret,
    )
    gw_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"gateway": None}},
    )
    GatewayBase.metadata.create_all(gw_engine)

    tenant_id = uuid.uuid4()
    ws_a, ws_b = uuid.uuid4(), uuid.uuid4()
    actor_id, key_id = uuid.uuid4(), uuid.uuid4()
    raw_key = "sk-synapse-embed-mock-123"
    key_hash = hash_api_key(raw_key)

    with Session(gw_engine) as s:
        s.add(
            Provider(
                tenant_id=tenant_id,
                name="Mock Embed Provider",
                slug="mock-embed",
                protocol="mock",
                models=["text-embedding-3-small"],
                enabled=True,
            )
        )
        s.add(
            ApiKey(
                id=key_id,
                tenant_id=tenant_id,
                workspace_id=ws_a,
                name="Embed Key",
                key_hash=key_hash,
                key_prefix=raw_key[:10],
                enabled=True,
                allowed_groups=[],
            )
        )
        s.commit()

    @contextmanager
    def _fake_gw_session(_tid):
        with Session(gw_engine) as db:
            yield db

    monkeypatch.setattr(
        "app.modules.gateway.interfaces.openai_routes.gateway_tenant_session",
        _fake_gw_session,
    )
    monkeypatch.setattr(
        "app.modules.gateway.interfaces.openai_routes.resolve_api_key_tenant_id",
        lambda kh: tenant_id if kh == key_hash else None,
    )

    gw_app = FastAPI()
    gw_app.include_router(gateway_openai_router)
    client = TestClient(gw_app)

    res_key = client.post(
        "/v1/embeddings",
        headers={"Authorization": f"Bearer {raw_key}"},
        json={"model": "mock-embed/text-embedding-3-small", "input": ["hello synapse"]},
    )
    assert res_key.status_code == 200
    body_key = res_key.json()
    assert body_key["object"] == "list"
    assert len(body_key["data"]) == 1
    assert isinstance(body_key["data"][0]["embedding"], list)
    assert len(body_key["data"][0]["embedding"]) > 0

    exec_tok, _exp = issue_execution_token(
        secret=secret,
        tenant_id=tenant_id,
        workspace_id=ws_a,
        actor_user_id=actor_id,
        key_id=key_id,
        key_hash=key_hash,
        ttl_seconds=300,
    )

    res_tok = client.post(
        "/v1/embeddings",
        headers={
            "Authorization": f"Bearer {exec_tok}",
            "X-Synapse-Key-Tenant": str(tenant_id),
            "X-Synapse-Key-Workspace": str(ws_a),
        },
        json={"model": "mock-embed/text-embedding-3-small", "input": ["doc one", "doc two"]},
    )
    assert res_tok.status_code == 200
    assert len(res_tok.json()["data"]) == 2

    res_wrong_ws = client.post(
        "/v1/embeddings",
        headers={
            "Authorization": f"Bearer {exec_tok}",
            "X-Synapse-Key-Tenant": str(tenant_id),
            "X-Synapse-Key-Workspace": str(ws_b),
        },
        json={"model": "mock-embed/text-embedding-3-small", "input": ["cross ws"]},
    )
    assert res_wrong_ws.status_code == 403


def test_deployment_manifests_and_schedule_handler_session_release(monkeypatch) -> None:
    repo_root = Path(__file__).resolve().parents[4]
    k8s_text = (repo_root / "deploy" / "agentscope" / "kubernetes.yaml").read_text(
        encoding="utf-8"
    )
    for required in (
        "kind: NetworkPolicy",
        "runAsNonRoot: true",
        "readOnlyRootFilesystem: true",
        "AGENTSCOPE_WORKSPACE_BACKEND",
        "value: k8s",
        "AGENTSCOPE_ALLOWED_STDIO_COMMANDS",
        'AGENTSCOPE_ENABLE_SCHEDULER\n              value: "false"',
    ):
        assert required in k8s_text

    compose_text = (repo_root / "docker-compose.yml").read_text(encoding="utf-8")
    for required in (
        'AGENTSCOPE_DISABLE_LOCAL_DANGEROUS_TOOLS: "true"',
        'AGENTSCOPE_ENABLE_SCHEDULER: "false"',
        "AGENTSCOPE_SYNAPSE_API_URL: http://api:8000",
        "GATEWAY_INTERNAL_SECRET:",
    ):
        assert required in compose_text

    # Regression check: production run_due_schedule_handler releases DB tx before HTTP
    engine = _sqlite_m2_5_engine()
    tenant_id, ws_id, user_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    _seed_tenant_workspace(engine, tenant_id, ws_id)

    cred_id, agent_id, sched_id = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    now = datetime.now(UTC)
    with Session(engine) as s:
        s.add(
            RuntimeCredential(
                id=cred_id,
                tenant_id=tenant_id,
                workspace_id=ws_id,
                owner_user_id=user_id,
                owner_display_name="Actor",
                scope="workspace",
                name="Cred",
                key_prefix_masked="sk-t...ched",
                encrypted_gateway_key="plain:sk-test-sched",
                runtime_owner_id="owner-1",
                runtime_credential_id="rcred-1",
                status="active",
            )
        )
        s.add(
            RuntimeResource(
                id=agent_id,
                tenant_id=tenant_id,
                workspace_id=ws_id,
                owner_user_id=user_id,
                owner_display_name="Actor",
                resource_type="agent",
                resource_scope="workspace",
                name="Sched Agent",
                runtime_provider="agentscope",
                runtime_owner_id="owner-1",
                runtime_resource_id="ag-1",
                status="active",
                version=1,
            )
        )
        s.add(
            RuntimeSchedule(
                id=sched_id,
                tenant_id=tenant_id,
                workspace_id=ws_id,
                owner_user_id=user_id,
                owner_display_name="Actor",
                name="Hourly Check",
                agent_id=agent_id,
                credential_id=cred_id,
                model="gpt-4o-mini",
                prompt="check status",
                interval_minutes=60,
                enabled=True,
                status="active",
                next_run_at=now - timedelta(minutes=1),
            )
        )
        s.commit()

    observed_in_tx: list[bool] = []
    with Session(engine) as worker_session:

        class _CheckingRuntime(_FakeRuntime):
            async def send_message(self, ctx, *, runtime_agent_id, runtime_session_id, content, sender_name=None):
                observed_in_tx.append(worker_session.in_transaction())
                return await super().send_message(
                    ctx,
                    runtime_agent_id=runtime_agent_id,
                    runtime_session_id=runtime_session_id,
                    content=content,
                    sender_name=sender_name,
                )

        monkeypatch.setattr(schedule_service, "HttpAgentScopeRuntimeClient", _CheckingRuntime)
        monkeypatch.setattr(schedule_service, "HttpGatewayModelClient", _FakeGateway)
        monkeypatch.setattr(
            schedule_service,
            "workspace_actor_has_module_access",
            lambda *_a, **_k: True,
        )
        from app.modules.agentscope.application import session_service

        monkeypatch.setattr(
            session_service,
            "decode_bound_gateway_key",
            lambda _cred: "sk-test-sched",
        )

        schedule_service.run_due_schedule_handler(worker_session, tenant_id)
        assert observed_in_tx == [False]
        assert worker_session.in_transaction() is False
