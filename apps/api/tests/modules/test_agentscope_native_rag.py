from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.modules.agentscope.domain.native_rag import (
    NativeBaseCreate,
    NativeSearchRequest,
)
from app.modules.agentscope.routes.native_knowledge import public_chunk, public_document
from app.modules.agentscope.routes.rag_runtime import internal_router
from app.platform.web_api import SessionDep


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


def test_native_request_rejects_invalid_chunking_and_search():
    with pytest.raises(ValidationError, match="overlap must be smaller"):
        NativeBaseCreate(
            name="Valid",
            embedding_credential_id=uuid4(),
            embedding_model="route",
            chunk_size=64,
            chunk_overlap=64,
        )
    with pytest.raises(ValidationError):
        NativeSearchRequest(query="   ")


def test_callback_requires_verified_context_before_workspace_access(monkeypatch):
    app = FastAPI()
    app.include_router(internal_router)
    app.dependency_overrides[SessionDep.__metadata__[0].dependency] = lambda: object()
    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", "t" * 40)
    with TestClient(app) as client:
        path = "/ai/internal/rag/embedding-token"
        body = {"knowledge_base_id": str(uuid4()), "model": "workspace-route"}
        assert client.post(path, json=body).status_code == 401
        assert (
            client.post(
                path, json=body, headers={"Authorization": "Bearer " + "t" * 40}
            ).status_code
            == 403
        )
        assert path not in client.get("/openapi.json").json()["paths"]
