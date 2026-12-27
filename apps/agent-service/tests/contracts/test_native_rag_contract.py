import inspect
import logging
from importlib.metadata import version
from types import SimpleNamespace
from uuid import uuid4

import httpx
import os
import pytest
from agentscope.app import create_app
from agentscope.app.rag.knowledge_base_manager import CollectionPerKbManager
from agentscope.app.storage import KnowledgeDocumentStatus
from agentscope.message import TextBlock
from agentscope.middleware import RAGMiddleware
from agentscope.rag import (
    ApproxTokenChunker,
    Chunk,
    PDFParser,
    QdrantStore,
    TextParser,
    VectorSearchResult,
    WordParser,
)
from extensions.native_rag import (
    CitableKnowledge,
    GatewayKnowledgeCredential,
    KnowledgeRerankConfig,
    rag_middlewares,
    rag_options,
)


def test_agent_scope_native_rag_contract(monkeypatch, tmp_path):
    assert version("agentscope") == os.environ.get("SYNAPSE_EXPECTED_SDK", "2.0.13")
    assert {
        "knowledge_base_manager",
        "knowledge_parsers",
        "knowledge_chunkers",
        "blob_store",
        "extra_credentials",
        "enable_index_worker",
    } <= set(inspect.signature(create_app).parameters)
    assert set(KnowledgeDocumentStatus.__args__) == {
        "pending",
        "parsing",
        "chunking",
        "indexing",
        "ready",
        "error",
    }
    assert {"text/plain", "text/markdown", "text/csv", "application/json"} <= set(
        TextParser.supported_media_types
    )
    assert PDFParser.supported_extensions() == [".pdf"]
    assert WordParser.supported_extensions() == [".docx"]
    assert ApproxTokenChunker.chunker_type == "approx_token"
    monkeypatch.setenv("AGENTSCOPE_SYNAPSE_API_URL", "http://api:8000")
    monkeypatch.setenv("AGENTSCOPE_MODEL_BASE_URL", "http://gateway:8000/v1")
    monkeypatch.setenv("AGENTSCOPE_WORKSPACE_BACKEND", "local")
    monkeypatch.setenv("AGENTSCOPE_BLOB_ROOT", str(tmp_path))
    options = rag_options(object(), "http://qdrant:6333", None)
    assert isinstance(options["knowledge_base_manager"], CollectionPerKbManager)
    assert isinstance(options["knowledge_base_manager"]._vector_store, QdrantStore)
    assert options["extra_credentials"] == [GatewayKnowledgeCredential]


def test_credential_contains_only_scoped_reference_and_no_token():
    credential = GatewayKnowledgeCredential(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        owner_user_id=uuid4(),
        knowledge_base_id=uuid4(),
    )
    assert {"api_key", "base_url", "execution_token"}.isdisjoint(
        credential.model_dump()
    )
    assert (
        credential.owner_context().workspace_owner_id
        == credential.owner_context().runtime_owner_id
    )


@pytest.mark.asyncio
async def test_rag_attachment_uses_both_native_modes_from_fresh_signed_binding(
    monkeypatch,
):
    from extensions import native_rag

    credential = GatewayKnowledgeCredential(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        owner_user_id=uuid4(),
        knowledge_base_id=uuid4(),
    )
    ctx = credential.owner_context()
    kb = SimpleNamespace(name="Knowledge", description="Documents")

    async def resolve(context, suffix, body):
        assert (context, suffix, body) == (
            ctx,
            "bindings",
            {"session_id": "private-session"},
        )
        return SimpleNamespace(
            status_code=200,
            raise_for_status=lambda: None,
            json=lambda: {
                "native_ids": ["authorized"],
                "automatic": True,
                "active": True,
            },
        )

    class Manager:
        async def get_knowledge(self, owner, native_id):
            assert (owner, native_id) == (ctx.workspace_owner_id, "authorized")
            return kb

    monkeypatch.setattr(native_rag, "call_synapse", resolve)
    middlewares = await rag_middlewares(Manager(), ctx, "private-session")
    assert all(isinstance(mw, RAGMiddleware) for mw in middlewares)
    assert [mw._parameters.mode for mw in middlewares] == ["static", "agentic"]
    assert all(
        isinstance(mw._knowledge_bases[0], CitableKnowledge) for mw in middlewares
    )
    assert middlewares[0]._knowledge_bases[0].rerank_config is None


def _make_hit(idx: int, score: float, text: str) -> VectorSearchResult:
    return VectorSearchResult(
        document_id="doc-1",
        score=score,
        chunk=Chunk(
            chunk_index=idx,
            total_chunks=3,
            source=f"guide-{idx}.md",
            content=TextBlock(text=text),
            metadata={"page": idx + 1},
        ),
    )


@pytest.mark.asyncio
async def test_rag_middlewares_wires_rerank_config_and_agentic_search_reranks(
    monkeypatch,
):
    from extensions import native_rag

    kb_id = str(uuid4())
    credential = GatewayKnowledgeCredential(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        owner_user_id=uuid4(),
        knowledge_base_id=uuid4(),
    )
    ctx = credential.owner_context()
    seen_top_k: list[int] = []

    class FakeKnowledge:
        name = "Security KB"
        description = "Internal security docs"

        async def search(self, queries, top_k=5, score_threshold=None):
            _ = (queries, score_threshold)
            seen_top_k.append(top_k)
            return [
                _make_hit(0, 0.90, "generic intro"),
                _make_hit(1, 0.85, "exact zero-trust policy answer"),
                _make_hit(2, 0.80, "unrelated footer"),
            ][:top_k]

    async def fake_call_synapse(context, suffix, body):
        assert context == ctx
        if suffix == "bindings":
            return SimpleNamespace(
                status_code=200,
                raise_for_status=lambda: None,
                json=lambda: {
                    "native_ids": ["native-1"],
                    "automatic": True,
                    "active": True,
                    "rerank_configs": {
                        "native-1": {
                            "knowledge_base_id": kb_id,
                            "native_id": "native-1",
                            "rerank_model": "BAAI/bge-reranker-v2-m3",
                        }
                    },
                },
            )
        assert suffix == "rerank-token"
        assert body == {
            "knowledge_base_id": kb_id,
            "model": "BAAI/bge-reranker-v2-m3",
        }
        return SimpleNamespace(
            status_code=200,
            is_error=False,
            json=lambda: {"execution_token": "syn_exec_v1.test"},
        )

    class _FakeAsyncClient:
        def __init__(self, **_kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def post(self, url, *, headers=None, json=None):
            assert url == "http://gateway:8000/v1/rerank"
            assert headers["Authorization"] == "Bearer syn_exec_v1.test"
            assert json["model"] == "BAAI/bge-reranker-v2-m3"
            assert len(json["documents"]) == 3
            return httpx.Response(
                200,
                json={
                    "results": [
                        {"index": 1, "relevance_score": 0.9876},
                        {"index": 0, "relevance_score": 0.4321},
                    ]
                },
            )

    class Manager:
        async def get_knowledge(self, owner, native_id):
            assert (owner, native_id) == (ctx.workspace_owner_id, "native-1")
            return FakeKnowledge()

    monkeypatch.setenv("AGENTSCOPE_MODEL_BASE_URL", "http://gateway:8000/v1")
    monkeypatch.setattr(native_rag, "call_synapse", fake_call_synapse)
    monkeypatch.setattr(native_rag.httpx, "AsyncClient", _FakeAsyncClient)

    middlewares = await rag_middlewares(Manager(), ctx, "sess-1")
    agentic_mw = next(mw for mw in middlewares if mw._parameters.mode == "agentic")
    tools = await agentic_mw.list_tools()
    assert len(tools) == 1
    chunk = await tools[0].call(query="zero-trust policy")
    rendered = "\n".join(b.text for b in chunk.content if isinstance(b, TextBlock))
    # Widened recall to max(5*3, 20)=20
    assert seen_top_k == [20]
    # Hit 1 promoted to #1 with rerank + vector score citations
    assert (
        "[1] (source: guide-1.md · Security KB · rerank 0.9876 (vec 0.8500)" in rendered
    )
    assert "exact zero-trust policy answer" in rendered


@pytest.mark.asyncio
async def test_citable_knowledge_rerank_failure_logs_warning_and_falls_back(
    monkeypatch, caplog
):
    from extensions import native_rag

    credential = GatewayKnowledgeCredential(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        owner_user_id=uuid4(),
        knowledge_base_id=uuid4(),
    )
    ctx = credential.owner_context()

    class FakeKnowledge:
        name = "Ops KB"
        description = "Ops"

        async def search(self, queries, top_k=5, score_threshold=None):
            _ = (queries, score_threshold)
            return [
                _make_hit(0, 0.92, "first vector hit"),
                _make_hit(1, 0.81, "second vector hit"),
                _make_hit(2, 0.70, "third vector hit"),
            ][:top_k]

    async def failing_synapse(*_args, **_kwargs):
        return SimpleNamespace(status_code=503, is_error=True, json=lambda: {})

    monkeypatch.setenv("AGENTSCOPE_MODEL_BASE_URL", "http://gateway:8000/v1")
    monkeypatch.setattr(native_rag, "call_synapse", failing_synapse)

    citable = CitableKnowledge(
        FakeKnowledge(),
        rerank_config=KnowledgeRerankConfig(
            knowledge_base_id=str(uuid4()),
            native_id="native-1",
            rerank_model="bge-reranker-v2-m3",
        ),
        context=ctx,
    )
    with caplog.at_level(logging.WARNING):
        hits = await citable.search(queries=["ops query"], top_k=2)

    assert len(hits) == 2
    assert [h.chunk.chunk_index for h in hits] == [0, 1]
    assert "score 0.9200" in hits[0].chunk.source
    assert any(
        "agentscope.native_rag.rerank_fallback" in r.message for r in caplog.records
    )


@pytest.mark.asyncio
async def test_citable_knowledge_rerank_skips_call_when_empty_hits(monkeypatch):
    from extensions import native_rag

    credential = GatewayKnowledgeCredential(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        owner_user_id=uuid4(),
        knowledge_base_id=uuid4(),
    )
    ctx = credential.owner_context()
    called = False

    async def should_not_call(*_args, **_kwargs):
        nonlocal called
        called = True
        raise AssertionError("Should not request rerank token for empty results")

    class EmptyKnowledge:
        name = "Empty KB"
        description = "Empty"

        async def search(self, queries, top_k=5, score_threshold=None):
            _ = (queries, top_k, score_threshold)
            return []

    monkeypatch.setattr(native_rag, "call_synapse", should_not_call)
    citable = CitableKnowledge(
        EmptyKnowledge(),
        rerank_config=KnowledgeRerankConfig(
            knowledge_base_id=str(uuid4()),
            native_id="native-empty",
            rerank_model="bge-reranker-v2-m3",
        ),
        context=ctx,
    )
    assert await citable.search(queries=["nothing"], top_k=5) == []
    assert called is False
