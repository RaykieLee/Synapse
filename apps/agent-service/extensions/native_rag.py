"""AgentScope's native RAG with scoped, renewable Model Gateway access."""

from __future__ import annotations

import hashlib
import json
import math
import os
import time
import uuid
from typing import Literal

import httpx
from agentscope.app.rag.blob_store import LocalBlobStore, S3BlobStore
from agentscope.app.rag.knowledge_base_manager import CollectionPerKbManager
from agentscope.credential import CredentialBase
from agentscope.embedding import EmbeddingModelBase, EmbeddingResponse
from agentscope.middleware import RAGMiddleware
from agentscope.rag import (
    ApproxTokenChunker,
    PDFParser,
    QdrantStore,
    TextParser,
    WordParser,
)
from pydantic import BaseModel
from security.signature import (
    SynapseRequestContext,
    body_sha256_hex,
    canonical_request_string,
    compute_signature,
    get_current_synapse_context,
)


class GatewayKnowledgeCredential(CredentialBase):
    """Reference to a Synapse KB. This record contains no provider credential."""

    type: Literal["synapse_gateway_embedding"] = "synapse_gateway_embedding"
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    knowledge_base_id: uuid.UUID

    @classmethod
    def get_embedding_model_class(cls):
        return GatewayEmbeddingModel

    @classmethod
    def get_chat_model_classes(cls):
        return []

    def owner_context(self) -> SynapseRequestContext:
        tenant, workspace, actor = map(
            str, (self.tenant_id, self.workspace_id, self.owner_user_id)
        )
        owner = hashlib.sha256(f"workspace:{tenant}:{workspace}".encode()).hexdigest()
        return SynapseRequestContext(
            owner, tenant, workspace, owner, actor, uuid.uuid4().hex, 0
        )


async def call_synapse(
    context: SynapseRequestContext,
    suffix: str,
    payload: dict,
    *,
    submodule: str = "rag",
) -> httpx.Response:
    path = f"/api/v1/ai/internal/{submodule}/" + suffix
    body = json.dumps(payload, separators=(",", ":")).encode()
    secret = os.getenv("AGENTSCOPE_INTERNAL_TOKEN")
    if not secret:
        raise RuntimeError("AGENTSCOPE_INTERNAL_TOKEN is required for Synapse calls")
    signed = {
        "x-user-id": context.runtime_owner_id,
        "x-synapse-tenant-id": context.tenant_id,
        "x-synapse-workspace-id": context.workspace_id,
        "x-synapse-workspace-owner-id": context.workspace_owner_id,
        "x-synapse-actor-id": context.actor_user_id,
        "x-synapse-request-id": context.request_id,
        "x-synapse-timestamp": str(int(time.time())),
    }
    signature = compute_signature(
        secret,
        canonical_request_string("POST", path, "", body_sha256_hex(body), signed),
    )
    base_url = os.getenv("AGENTSCOPE_SYNAPSE_API_URL")
    if not base_url:
        raise RuntimeError("AGENTSCOPE_SYNAPSE_API_URL is required for Synapse calls")
    url = base_url.rstrip("/") + path
    async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
        return await client.post(
            url,
            content=body,
            headers={
                **signed,
                "Content-Type": "application/json",
                "X-Synapse-Signature": signature,
                "X-Tenant-ID": context.tenant_id,
                "Authorization": f"Bearer {secret}",
            },
        )


class GatewayEmbeddingModel(EmbeddingModelBase[str]):
    credential: GatewayKnowledgeCredential

    def __init__(
        self, credential, model, dimensions, parameters=None, context_size=8192
    ):
        super().__init__(
            credential, model, dimensions, parameters, context_size, 32, 0, 0
        )

    @classmethod
    def list_models(cls, custom_yaml_dir=None):
        return []  # The Synapse Gateway API advertises the actual workspace models.

    async def _call_api(self, inputs: list[str], **kwargs) -> EmbeddingResponse:
        owner = self.credential.owner_context()
        active = get_current_synapse_context()
        if active is not None and (active.tenant_id, active.workspace_id) != (
            owner.tenant_id,
            owner.workspace_id,
        ):
            raise ValueError(
                "Embedding request workspace does not match the knowledge base"
            )
        try:
            token = await call_synapse(
                active or owner,
                "embedding-token",
                {
                    "knowledge_base_id": str(self.credential.knowledge_base_id),
                    "model": self.model,
                },
            )
            if token.is_error:
                raise ValueError(
                    "Knowledge base embedding credential is unavailable or access was revoked"
                )
            gateway_base = os.getenv("AGENTSCOPE_MODEL_BASE_URL")
            if not gateway_base:
                raise ValueError("Model Gateway URL is not configured")
            gateway = gateway_base.rstrip("/")
            async with httpx.AsyncClient(timeout=60, trust_env=False) as client:
                response = await client.post(
                    gateway + "/embeddings",
                    headers={
                        "Authorization": "Bearer " + token.json()["execution_token"],
                        "X-Request-ID": (active or owner).request_id,
                    },
                    json={"model": self.model, "input": inputs},
                )
            if response.is_error:
                raise ValueError(
                    f"Model Gateway embeddings failed (HTTP {response.status_code})"
                )
            data = sorted(response.json()["data"], key=lambda entry: entry["index"])
            vectors = [entry["embedding"] for entry in data]
            if [entry["index"] for entry in data] != list(range(len(inputs))) or any(
                len(vector) != self.dimensions
                or not all(math.isfinite(value) for value in vector)
                for vector in vectors
            ):
                raise ValueError(
                    "Model Gateway returned inconsistent embedding dimensions or indexes"
                )
        except (
            httpx.HTTPError,
            KeyError,
            IndexError,
            TypeError,
            json.JSONDecodeError,
        ) as exc:
            raise ValueError(
                "Model Gateway embedding response is unavailable or invalid"
            ) from exc
        return EmbeddingResponse(embeddings=vectors)


class RagBindings(BaseModel):
    native_ids: list[str]
    automatic: bool
    active: bool


class SynapseKnowledgeBaseManager(CollectionPerKbManager):
    async def get_knowledge(
        self, user_id: str, knowledge_base_id: str, *, lazy: bool = False
    ):
        # CollectionPerKbManager resolves this opaque reference on each process.
        knowledge = await super().get_knowledge(user_id, knowledge_base_id, lazy=True)
        model = await knowledge.get_embedding_model()
        if not isinstance(model, GatewayEmbeddingModel):
            raise TypeError("Knowledge embeddings must use the Synapse Model Gateway")
        return knowledge

    async def create_knowledge_base(
        self, user_id, name, description, embedding_model_config, chunker_config=None
    ):
        if embedding_model_config.type != "synapse_gateway_embedding":
            raise ValueError("Knowledge embeddings must use the Synapse Model Gateway")
        return await super().create_knowledge_base(
            user_id, name, description, embedding_model_config, chunker_config
        )


def rag_options(storage, url: str, api_key: str | None) -> dict:
    if not url.startswith(("http://", "https://")):
        raise RuntimeError("QDRANT_URL must point to a Qdrant HTTP service")
    if not os.getenv("AGENTSCOPE_MODEL_BASE_URL") or not os.getenv(
        "AGENTSCOPE_SYNAPSE_API_URL"
    ):
        raise RuntimeError("Qdrant RAG requires Synapse API and Model Gateway URLs")
    bucket = os.getenv("AGENTSCOPE_BLOB_S3_BUCKET")
    if bucket:
        blobs = S3BlobStore(
            bucket,
            endpoint_url=os.getenv("AGENTSCOPE_BLOB_S3_ENDPOINT"),
            region_name=os.getenv("AWS_REGION"),
        )
    elif os.getenv("AGENTSCOPE_WORKSPACE_BACKEND", "k8s") == "local":
        blobs = LocalBlobStore(os.getenv("AGENTSCOPE_BLOB_ROOT", "/data/blobs"))
    else:
        raise RuntimeError(
            "Distributed RAG requires a shared S3-compatible blob bucket"
        )
    return {
        "knowledge_base_manager": SynapseKnowledgeBaseManager(
            storage, QdrantStore(url=url, api_key=api_key)
        ),
        "knowledge_parsers": [
            TextParser(),
            PDFParser(),
            WordParser(include_image=False),
        ],
        "knowledge_chunkers": [ApproxTokenChunker],
        "blob_store": blobs,
        "extra_credentials": [GatewayKnowledgeCredential],
    }


class CitableKnowledge:
    """Enrich the source shown by both native RAG modes without altering stored chunks."""

    def __init__(self, knowledge):
        self.knowledge = knowledge
        self.name = knowledge.name
        self.description = knowledge.description

    async def search(self, **kwargs):
        results = await self.knowledge.search(**kwargs)
        name = " ".join(self.name.splitlines())
        return [
            hit.model_copy(
                update={
                    "chunk": hit.chunk.model_copy(
                        update={
                            "source": f"{' '.join(hit.chunk.source.splitlines())} · {name} · score {hit.score:.4f}",
                        }
                    )
                }
            )
            for hit in results
        ]


async def rag_middlewares(
    manager, context: SynapseRequestContext, session_id: str
) -> list[RAGMiddleware]:
    result = await call_synapse(context, "bindings", {"session_id": session_id})
    if result.status_code in {403, 404}:
        return []
    result.raise_for_status()
    binding = RagBindings.model_validate(result.json())
    knowledge = [
        CitableKnowledge(await manager.get_knowledge(context.workspace_owner_id, kb))
        for kb in binding.native_ids
    ]
    return [
        RAGMiddleware(
            knowledge_bases=knowledge, parameters=RAGMiddleware.Parameters(mode=mode)
        )
        for mode, enabled in (
            ("static", binding.automatic),
            ("agentic", binding.active),
        )
        if knowledge and enabled
    ]
