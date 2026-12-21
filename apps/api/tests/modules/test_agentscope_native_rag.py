"""Offline unit & route tests for native RAG and Rerank pipeline."""

from __future__ import annotations

import asyncio
from contextlib import nullcontext
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.modules.agentscope.application import native_knowledge as nk_app
from app.modules.agentscope.domain.native_rag import (
    NativeBaseCreate,
    NativeBaseUpdate,
    NativeSearchRequest,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeValidationError,
    actor_owner_id,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeKnowledgeBase,
    RuntimeResource,
)
from app.modules.agentscope.routes import native_knowledge as nk_routes
from app.modules.agentscope.routes import rag_runtime
from app.modules.agentscope.routes.dependencies import get_gateway_model_client
from app.modules.agentscope.routes.native_knowledge import (
    knowledge_client,
    public_chunk,
    public_document,
)
from app.modules.agentscope.routes.native_knowledge import (
    router as kb_router,
)
from app.modules.agentscope.routes.rag_runtime import internal_router, signed_context
from app.modules.gateway.public_api.execution_tokens import GatewayExecutionToken
from app.platform.web_api import CurrentWorkspace, SessionDep, WorkspaceContext


def _workspace(user_id: UUID | None = None) -> WorkspaceContext:
    return WorkspaceContext(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        user_id=user_id or uuid4(),
        workspace_slug="ws",
        workspace_status="active",
        workspace_role="member",
    )


def _credential(ws: WorkspaceContext, *, scope: str = "personal") -> RuntimeCredential:
    return RuntimeCredential(
        id=uuid4(),
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        owner_user_id=ws.user_id,
        owner_display_name="Owner",
        scope=scope,
        name=f"cred-{scope}",
        key_prefix_masked="sk-****",
        encrypted_gateway_key="enc",
        runtime_owner_id=workspace_owner_id(ws.tenant_id, ws.workspace_id),
        runtime_credential_id="rt-cred",
        status="active",
    )


def _kb_row(
    ws: WorkspaceContext,
    *,
    scope: str = "personal",
    embedding_cred_id: UUID,
    rerank_cred_id: UUID | None = None,
    rerank_model: str | None = None,
) -> RuntimeKnowledgeBase:
    now = datetime.now(UTC)
    return RuntimeKnowledgeBase(
        id=uuid4(),
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        owner_user_id=ws.user_id,
        owner_display_name="Owner",
        resource_scope=scope,
        name="Test KB",
        description="desc",
        embedding_credential_id=embedding_cred_id,
        embedding_model="text-embedding-3-small",
        embedding_dimensions=1536,
        rerank_credential_id=rerank_cred_id,
        rerank_model=rerank_model,
        native_id="native-kb-1",
        native_credential_id="native-cred-1",
        chunk_size=512,
        chunk_overlap=50,
        status="active",
        version=1,
        created_at=now,
        updated_at=now,
    )


class _ExecResult:
    def __init__(self, value) -> None:
        self._value = value

    def first(self):
        return self._value

    def all(self):
        if isinstance(self._value, list):
            return self._value
        return [] if self._value is None else [self._value]

    def __iter__(self):
        return iter(self.all())


class _DummySession:
    def __init__(self, exec_results: list | None = None) -> None:
        self._exec_results = list(exec_results or [])
        self.added: list = []
        self.committed = False
        self.closed = False

    def add(self, obj) -> None:
        self.added.append(obj)

    def flush(self) -> None:
        pass

    def commit(self) -> None:
        self.committed = True

    def refresh(self, _obj) -> None:
        pass

    def rollback(self) -> None:
        pass

    def close(self) -> None:
        self.closed = True

    def exec(self, _stmt):
        val = self._exec_results.pop(0) if self._exec_results else None
        return _ExecResult(val)


class _FakeGateway:
    def __init__(self, token: str = "syn_exec_v1.fake-token") -> None:
        self.token = token
        self.issued_calls: list[dict] = []

    async def issue_execution_token(self, **kwargs) -> GatewayExecutionToken:
        self.issued_calls.append(kwargs)
        return GatewayExecutionToken(
            execution_token=self.token,
            key_id="k1",
            expires_at=9999999999,
            ttl_seconds=120,
        )

    async def issue_workspace_route_execution_token(
        self, **kwargs
    ) -> GatewayExecutionToken:
        self.issued_calls.append(kwargs)
        return GatewayExecutionToken(
            execution_token=self.token,
            key_id="k-ws",
            expires_at=9999999999,
            ttl_seconds=120,
        )


@pytest.mark.parametrize(
    ("native", "public"),
    [
        ("pending", "pending"),
        ("parsing", "indexing"),
        ("chunking", "indexing"),
        ("indexing", "indexing"),
        ("ready", "ready"),
        ("error", "failed"),
    ],
)
def test_native_document_state_projection(native, public):
    raw = {
        "id": uuid4().hex,
        "filename": "file.md",
        "status": native,
        "error": "X" * 1000 if native == "error" else None,
    }
    document = public_document(raw)
    assert document.status == public
    assert document.error == ("X" * 600 if native == "error" else None)


def test_chunk_projection_preserves_supported_parser_metadata():
    projection = public_chunk(
        {
            "chunk_index": 0,
            "source": "file.pdf",
            "content": {"type": "text", "text": "sample"},
            "metadata": {"page": 2},
        }
    )
    assert projection.model_dump() == {
        "chunk_index": 0,
        "source": "file.pdf",
        "text": "sample",
        "metadata": {"page": 2},
    }


def test_native_request_rejects_invalid_chunking_rerank_and_search():
    with pytest.raises(ValidationError, match="overlap must be smaller"):
        NativeBaseCreate(
            name="Valid",
            embedding_credential_id=uuid4(),
            embedding_model="route",
            chunk_size=64,
            chunk_overlap=64,
        )
    with pytest.raises(ValidationError, match="Rerank credential and model"):
        NativeBaseCreate(
            name="PartialCred",
            embedding_credential_id=uuid4(),
            embedding_model="route",
            rerank_credential_id=uuid4(),
        )
    with pytest.raises(ValidationError, match="Rerank credential and model"):
        NativeBaseCreate(
            name="PartialModel",
            embedding_credential_id=uuid4(),
            embedding_model="route",
            rerank_model="bge-reranker-v2-m3",
        )
    # Blank rerank_model is normalized to None and accepted when credential is None
    valid_blank = NativeBaseCreate(
        name="NoRerank",
        embedding_credential_id=uuid4(),
        embedding_model="route",
        rerank_model="   ",
    )
    assert valid_blank.rerank_model is None
    assert valid_blank.rerank_credential_id is None

    # Valid paired rerank config
    cred_id = uuid4()
    valid_rerank = NativeBaseCreate(
        name="WithRerank",
        embedding_credential_id=uuid4(),
        embedding_model="route",
        rerank_credential_id=cred_id,
        rerank_model="BAAI/bge-reranker-v2-m3",
    )
    assert valid_rerank.rerank_credential_id == cred_id
    assert valid_rerank.rerank_model == "BAAI/bge-reranker-v2-m3"

    with pytest.raises(ValidationError):
        NativeSearchRequest(query="   ")


def test_rerank_candidate_k_bounds():
    assert nk_app.rerank_candidate_k(1) == 20
    assert nk_app.rerank_candidate_k(5) == 20
    assert nk_app.rerank_candidate_k(10) == 30
    assert nk_app.rerank_candidate_k(20) == 50
    assert nk_app.rerank_candidate_k(50) == 50


def test_create_and_update_enforce_workspace_shared_rerank_credential(monkeypatch):
    async def _run():
        ws = _workspace()
        ws_cred = _credential(ws, scope="workspace")
        personal_cred = _credential(ws, scope="personal")
        creds = {ws_cred.id: ws_cred, personal_cred.id: personal_cred}

        monkeypatch.setattr(nk_app, "uow", lambda *_a, **_kw: nullcontext())
        monkeypatch.setattr(
            nk_app,
            "resolve_visible_credential_in_uow",
            lambda _s, *, workspace, credential_id: creds[credential_id],
        )

        service = nk_app.NativeKnowledgeService(runtime=SimpleNamespace())
        session = _DummySession()

        # Creating a workspace-shared KB with a personal rerank credential is forbidden
        body_bad = NativeBaseCreate(
            name="Shared KB",
            scope="workspace",
            embedding_credential_id=ws_cred.id,
            embedding_model="embed-1",
            rerank_credential_id=personal_cred.id,
            rerank_model="bge-reranker",
        )
        with pytest.raises(AgentScopeValidationError) as exc_info:
            await service.create(
                session, ws, nk_app.runtime_context(ws, "req-1"),
                body=body_bad, owner_name="Owner", gateway=_FakeGateway(),
            )
        assert exc_info.value.code == "WORKSPACE_KB_PERSONAL_CREDENTIAL_FORBIDDEN"

        # Promoting a personal KB (with workspace embed cred + personal rerank cred) to workspace fails
        row = _kb_row(
            ws,
            scope="personal",
            embedding_cred_id=ws_cred.id,
            rerank_cred_id=personal_cred.id,
            rerank_model="bge-reranker",
        )
        monkeypatch.setattr(nk_app, "visible_base", lambda *_a, **_kw: row)
        with pytest.raises(AgentScopeValidationError) as exc_info:
            await service.update(
                session, ws, nk_app.runtime_context(ws, "req-2"),
                row.id, NativeBaseUpdate(scope="workspace"),
            )
        assert exc_info.value.code == "WORKSPACE_KB_PERSONAL_CREDENTIAL_FORBIDDEN"

        # Partial rerank update (setting rerank_model=None while keeping rerank_credential_id) fails
        with pytest.raises(AgentScopeValidationError) as exc_info:
            await service.update(
                session, ws, nk_app.runtime_context(ws, "req-3"),
                row.id, NativeBaseUpdate(rerank_model=None),
            )
        assert exc_info.value.code == "INVALID_RERANK_CONFIG"

        # Updating only description preserves existing rerank config
        async def _no_stats(*_a, **_kw):
            return None

        async def _no_update_base(*_a, **_kw):
            return None

        service.runtime = SimpleNamespace(stats=_no_stats, update_base=_no_update_base)
        updated = await service.update(
            session, ws, nk_app.runtime_context(ws, "req-4"),
            row.id, NativeBaseUpdate(description="new desc"),
        )
        assert updated.rerank_credential_id == personal_cred.id
        assert updated.rerank_model == "bge-reranker"

        # Explicitly clearing both rerank fields disables rerank
        cleared = await service.update(
            session, ws, nk_app.runtime_context(ws, "req-5"),
            row.id, NativeBaseUpdate(rerank_credential_id=None, rerank_model=None),
        )
        assert cleared.rerank_credential_id is None
        assert cleared.rerank_model is None

    asyncio.run(_run())


def _build_search_test_app(
    *,
    ws: WorkspaceContext,
    search_calls: list[tuple[str, str, int]],
    vector_results: list[dict],
    gateway: _FakeGateway,
):
    app = FastAPI()
    app.include_router(kb_router)

    class _FakeClient:
        async def search(self, _ctx, rid: str, query: str, top_k: int):
            search_calls.append((rid, query, top_k))
            return {"results": vector_results[:top_k]}

    # Bypass module access & workspace dependencies
    for dep in kb_router.dependencies:
        app.dependency_overrides[dep.dependency] = lambda: None
    app.dependency_overrides[CurrentWorkspace.__metadata__[0].dependency] = lambda: ws
    app.dependency_overrides[SessionDep.__metadata__[0].dependency] = lambda: _DummySession()
    app.dependency_overrides[knowledge_client] = lambda: _FakeClient()
    app.dependency_overrides[get_gateway_model_client] = lambda: gateway
    return app


def _make_vector_hits(count: int) -> list[dict]:
    doc_id = str(uuid4())
    return [
        {
            "document_id": doc_id,
            "score": round(0.95 - i * 0.05, 4),
            "chunk": {
                "chunk_index": i,
                "source": f"doc-{i}.md",
                "content": {"type": "text", "text": f"chunk text number {i}"},
                "metadata": {"page": i + 1},
            },
        }
        for i in range(count)
    ]


def test_search_without_rerank_is_backward_compatible_and_rejects_forced_rerank(
    monkeypatch,
):
    ws = _workspace()
    embed_cred = _credential(ws, scope="personal")
    kb = _kb_row(ws, embedding_cred_id=embed_cred.id)
    search_calls: list[tuple[str, str, int]] = []
    gateway = _FakeGateway()

    monkeypatch.setattr(nk_routes, "uow", lambda *_a, **_kw: nullcontext())
    monkeypatch.setattr(nk_routes, "visible_base", lambda *_a, **_kw: kb)

    app = _build_search_test_app(
        ws=ws,
        search_calls=search_calls,
        vector_results=_make_vector_hits(6),
        gateway=gateway,
    )
    with TestClient(app) as client:
        resp = client.post(
            f"/ai/knowledge-bases/{kb.id}/search",
            json={"query": "test query", "top_k": 3},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["reranked"] is False
        assert body["rerank_model"] is None
        assert body["rerank_error"] is None
        assert len(body["items"]) == 3
        assert body["items"][0]["vector_score"] == body["items"][0]["score"]
        assert body["items"][0]["rerank_score"] is None
        # Recalled exact top_k without widening
        assert search_calls == [("native-kb-1", "test query", 3)]

        # Explicitly requesting use_rerank=True when KB has no rerank config -> 422
        resp_err = client.post(
            f"/ai/knowledge-bases/{kb.id}/search",
            json={"query": "test query", "top_k": 3, "use_rerank": True},
        )
        assert resp_err.status_code == 422
        assert resp_err.json()["detail"]["code"] == "RERANK_NOT_CONFIGURED"


def test_search_with_rerank_widens_recall_reorders_truncates_and_supports_toggle_and_fallback(
    monkeypatch,
):
    ws = _workspace()
    embed_cred = _credential(ws, scope="workspace")
    rerank_cred = _credential(ws, scope="workspace")
    kb = _kb_row(
        ws,
        scope="workspace",
        embedding_cred_id=embed_cred.id,
        rerank_cred_id=rerank_cred.id,
        rerank_model="BAAI/bge-reranker-v2-m3",
    )
    search_calls: list[tuple[str, str, int]] = []
    rerank_calls: list[dict] = []
    gateway = _FakeGateway()

    monkeypatch.setattr(nk_routes, "uow", lambda *_a, **_kw: nullcontext())
    monkeypatch.setattr(nk_routes, "visible_base", lambda *_a, **_kw: kb)
    monkeypatch.setattr(nk_routes, "embedding_credential", lambda *_a, **_kw: rerank_cred)

    async def _fake_rerank(_gw, _workspace, _cred, model, query, docs, *, top_n, request_id):
        _ = request_id
        rerank_calls.append({"model": model, "query": query, "doc_count": len(docs), "top_n": top_n})
        # Reverse priority: chunk 4 beats chunk 2 beats chunk 0
        return [(4, 0.991), (2, 0.875)][:top_n]

    monkeypatch.setattr(nk_routes, "rerank_documents", _fake_rerank)

    app = _build_search_test_app(
        ws=ws,
        search_calls=search_calls,
        vector_results=_make_vector_hits(6),
        gateway=gateway,
    )
    with TestClient(app) as client:
        # 1. Default (use_rerank omitted) uses KB's rerank, widens recall to max(2*3, 20)=20, truncates to 2
        resp = client.post(
            f"/ai/knowledge-bases/{kb.id}/search",
            json={"query": "important policy", "top_k": 2},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["reranked"] is True
        assert body["rerank_model"] == "BAAI/bge-reranker-v2-m3"
        assert body["rerank_error"] is None
        assert search_calls[-1] == ("native-kb-1", "important policy", 20)
        assert rerank_calls[-1] == {
            "model": "BAAI/bge-reranker-v2-m3",
            "query": "important policy",
            "doc_count": 6,
            "top_n": 2,
        }
        assert [item["chunk_index"] for item in body["items"]] == [4, 2]
        assert body["items"][0]["score"] == pytest.approx(0.991)
        assert body["items"][0]["rerank_score"] == pytest.approx(0.991)
        assert body["items"][0]["vector_score"] == pytest.approx(0.75)

        # 2. Explicit use_rerank=False disables rerank for side-by-side comparison
        resp_off = client.post(
            f"/ai/knowledge-bases/{kb.id}/search",
            json={"query": "important policy", "top_k": 2, "use_rerank": False},
        )
        assert resp_off.status_code == 200
        body_off = resp_off.json()
        assert body_off["reranked"] is False
        assert body_off["rerank_model"] is None
        assert search_calls[-1] == ("native-kb-1", "important policy", 2)
        assert [item["chunk_index"] for item in body_off["items"]] == [0, 1]
        assert len(rerank_calls) == 1

        # 3. Rerank failure degrades gracefully to vector order with clear rerank_error
        async def _failing_rerank(*_a, **_kw):
            raise ValueError("Model Gateway rerank HTTP 502: upstream timeout")

        monkeypatch.setattr(nk_routes, "rerank_documents", _failing_rerank)
        resp_fb = client.post(
            f"/ai/knowledge-bases/{kb.id}/search",
            json={"query": "important policy", "top_k": 2, "use_rerank": True},
        )
        assert resp_fb.status_code == 200
        body_fb = resp_fb.json()
        assert body_fb["reranked"] is False
        assert body_fb["rerank_model"] == "BAAI/bge-reranker-v2-m3"
        assert "upstream timeout" in (body_fb["rerank_error"] or "")
        assert [item["chunk_index"] for item in body_fb["items"]] == [0, 1]
        assert body_fb["items"][0]["rerank_score"] is None


def test_search_with_rerank_skips_gateway_call_when_vector_recall_empty(monkeypatch):
    ws = _workspace()
    embed_cred = _credential(ws, scope="personal")
    rerank_cred = _credential(ws, scope="personal")
    kb = _kb_row(
        ws,
        embedding_cred_id=embed_cred.id,
        rerank_cred_id=rerank_cred.id,
        rerank_model="bge-reranker",
    )
    called = False

    async def _should_not_call(*_a, **_kw):
        nonlocal called
        called = True
        return []

    monkeypatch.setattr(nk_routes, "uow", lambda *_a, **_kw: nullcontext())
    monkeypatch.setattr(nk_routes, "visible_base", lambda *_a, **_kw: kb)
    monkeypatch.setattr(nk_routes, "embedding_credential", lambda *_a, **_kw: rerank_cred)
    monkeypatch.setattr(nk_routes, "rerank_documents", _should_not_call)

    app = _build_search_test_app(
        ws=ws,
        search_calls=[],
        vector_results=[],
        gateway=_FakeGateway(),
    )
    with TestClient(app) as client:
        resp = client.post(
            f"/ai/knowledge-bases/{kb.id}/search",
            json={"query": "nothing here", "top_k": 5},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["items"] == []
        assert body["reranked"] is False
        assert called is False


def test_callback_requires_verified_context_before_workspace_access(monkeypatch):
    app = FastAPI()
    app.include_router(internal_router)
    app.dependency_overrides[SessionDep.__metadata__[0].dependency] = lambda: object()
    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", "t" * 40)
    with TestClient(app) as client:
        for path in ("/ai/internal/rag/embedding-token", "/ai/internal/rag/rerank-token"):
            body = {"knowledge_base_id": str(uuid4()), "model": "workspace-route"}
            assert client.post(path, json=body).status_code == 401
            assert (
                client.post(
                    path, json=body, headers={"Authorization": "Bearer " + "t" * 40}
                ).status_code
                == 403
            )
            assert path not in client.get("/openapi.json").json()["paths"]


def test_internal_rag_rerank_token_and_bindings_callbacks(monkeypatch):
    ws = _workspace()
    embed_cred = _credential(ws, scope="workspace")
    rerank_cred = _credential(ws, scope="workspace")
    kb_with_rerank = _kb_row(
        ws,
        scope="workspace",
        embedding_cred_id=embed_cred.id,
        rerank_cred_id=rerank_cred.id,
        rerank_model="bge-reranker-v2-m3",
    )
    kb_plain = _kb_row(ws, scope="workspace", embedding_cred_id=embed_cred.id)
    kb_plain.native_id = "native-kb-2"

    actor_owner = actor_owner_id(ws.tenant_id, ws.workspace_id, ws.user_id)
    ws_owner = workspace_owner_id(ws.tenant_id, ws.workspace_id)
    ctx = nk_app.RuntimeRequestContext(
        ws.tenant_id, ws.workspace_id, ws.user_id, actor_owner, ws_owner, "req-cb"
    )
    gateway = _FakeGateway(token="syn_exec_v1.rerank-tok")

    monkeypatch.setattr(rag_runtime, "uow", lambda *_a, **_kw: nullcontext())
    monkeypatch.setattr(rag_runtime, "visible_base", lambda *_a, **_kw: kb_with_rerank)
    monkeypatch.setattr(rag_runtime, "embedding_credential", lambda *_a, **_kw: rerank_cred)
    monkeypatch.setattr(
        nk_app, "decode_bound_gateway_key", lambda _cred: "gw-raw-key"
    )

    agent_id = uuid4()
    session_row = RuntimeResource(
        id=uuid4(),
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        owner_user_id=ws.user_id,
        resource_type="session",
        resource_scope="personal",
        name="s1",
        runtime_owner_id=actor_owner,
        runtime_resource_id="rt-sess-1",
        config_json={"agent_id": str(agent_id)},
    )
    agent_row = RuntimeResource(
        id=agent_id,
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        owner_user_id=ws.user_id,
        resource_type="agent",
        resource_scope="workspace",
        name="a1",
        runtime_owner_id=ws_owner,
        runtime_resource_id="rt-agent-1",
        config_json={
            "rag_binding": {
                "knowledge_base_ids": [str(kb_with_rerank.id), str(kb_plain.id)],
                "automatic": True,
                "active": True,
            }
        },
    )

    app = FastAPI()
    app.include_router(internal_router)
    app.dependency_overrides[signed_context] = lambda: ctx
    app.dependency_overrides[get_gateway_model_client] = lambda: gateway
    app.dependency_overrides[SessionDep.__metadata__[0].dependency] = lambda: _DummySession(
        [session_row, agent_row, [kb_with_rerank, kb_plain]]
    )

    with TestClient(app) as client:
        # 1. Bindings include rerank_configs only for KBs with rerank configured
        bind_resp = client.post(
            "/ai/internal/rag/bindings", json={"session_id": "rt-sess-1"}
        )
        assert bind_resp.status_code == 200
        bind_data = bind_resp.json()
        assert bind_data["native_ids"] == ["native-kb-1", "native-kb-2"]
        assert bind_data["rerank_configs"] == {
            "native-kb-1": {
                "knowledge_base_id": str(kb_with_rerank.id),
                "native_id": "native-kb-1",
                "rerank_model": "bge-reranker-v2-m3",
            }
        }

        # 2. Rerank token succeeds with matching model and sets Cache-Control: no-store
        tok_resp = client.post(
            "/ai/internal/rag/rerank-token",
            json={
                "knowledge_base_id": str(kb_with_rerank.id),
                "model": "bge-reranker-v2-m3",
            },
        )
        assert tok_resp.status_code == 200
        assert tok_resp.headers["cache-control"] == "no-store"
        assert tok_resp.json() == {"execution_token": "syn_exec_v1.rerank-tok"}

        # 3. Rerank token rejects mismatched model with 403
        bad_resp = client.post(
            "/ai/internal/rag/rerank-token",
            json={
                "knowledge_base_id": str(kb_with_rerank.id),
                "model": "other-model",
            },
        )
        assert bad_resp.status_code == 403
