import inspect
from importlib.metadata import version
from types import SimpleNamespace
from uuid import uuid4

import pytest
from agentscope.app import create_app
from agentscope.app.rag.knowledge_base_manager import CollectionPerKbManager
from agentscope.app.storage import KnowledgeDocumentStatus
from agentscope.middleware import RAGMiddleware
from agentscope.rag import (
    ApproxTokenChunker,
    PDFParser,
    QdrantStore,
    TextParser,
    WordParser,
)
from extensions.native_rag import (
    CitableKnowledge,
    GatewayKnowledgeCredential,
    rag_middlewares,
    rag_options,
)


def test_agent_scope_native_rag_contract(monkeypatch, tmp_path):
    assert version("agentscope") == "2.0.13"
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
