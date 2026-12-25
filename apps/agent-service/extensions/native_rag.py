"""AgentScope's native RAG with scoped, renewable Model Gateway access."""

from __future__ import annotations

import hashlib
import json
import logging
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
from pydantic import BaseModel, Field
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


logger = logging.getLogger(__name__)

RERANK_MAX_CANDIDATES = 50


class KnowledgeRerankConfig(BaseModel):
    knowledge_base_id: str
    native_id: str
    rerank_model: str


class RagBindings(BaseModel):
    native_ids: list[str]
    automatic: bool
    active: bool
    rerank_configs: dict[str, KnowledgeRerankConfig] = Field(default_factory=dict)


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


def _extract_query_text(queries) -> str:
    if not queries:
        return ""
    if isinstance(queries, str):
        return queries.strip()
    parts: list[str] = []
    for item in queries:
        if isinstance(item, str):
            text = item.strip()
        else:
            raw = getattr(item, "text", None)
            text = raw.strip() if isinstance(raw, str) else ""
        if text:
            parts.append(text)
    return "\n".join(parts)


def _extract_chunk_text(hit) -> str:
    chunk = getattr(hit, "chunk", None)
    content = getattr(chunk, "content", None)
    text = getattr(content, "text", None)
    if isinstance(text, str):
        return text
    if isinstance(content, str):
        return content
    return str(getattr(chunk, "source", "") or "")


async def _rerank_candidates(
    context: SynapseRequestContext,
    rerank_config: KnowledgeRerankConfig,
    query: str,
    candidates: list,
    *,
    top_k: int,
) -> list[tuple]:
    """Call Synapse rerank-token callback + Model Gateway /rerank."""
    token_resp = await call_synapse(
        context,
        "rerank-token",
        {
            "knowledge_base_id": rerank_config.knowledge_base_id,
            "model": rerank_config.rerank_model,
        },
    )
    if token_resp.is_error:
        raise ValueError(
            f"Knowledge base rerank credential unavailable (HTTP {token_resp.status_code})"
        )
    gateway_base = os.getenv("AGENTSCOPE_MODEL_BASE_URL")
    if not gateway_base:
        raise ValueError("Model Gateway URL is not configured")
    gateway = gateway_base.rstrip("/")
    documents = [_extract_chunk_text(hit) for hit in candidates]
    async with httpx.AsyncClient(timeout=30, trust_env=False) as client:
        response = await client.post(
            gateway + "/rerank",
            headers={
                "Authorization": "Bearer " + token_resp.json()["execution_token"],
                "X-Request-ID": context.request_id,
            },
            json={
                "model": rerank_config.rerank_model,
                "query": query,
                "documents": documents,
                "top_n": min(top_k, len(documents)),
                "return_documents": False,
            },
        )
    if response.is_error:
        raise ValueError(f"Model Gateway rerank failed (HTTP {response.status_code})")
    payload = response.json()
    raw_results = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(raw_results, list):
        raise ValueError("Model Gateway rerank response missing 'results'")

    ranked: list[tuple] = []
    seen: set[int] = set()
    doc_count = len(candidates)
    for entry in raw_results:
        if not isinstance(entry, dict):
            continue
        idx = entry.get("index")
        if isinstance(idx, bool) or not isinstance(idx, int) or not 0 <= idx < doc_count:
            continue
        if idx in seen:
            continue
        raw_score = entry.get("relevance_score")
        if raw_score is None:
            raw_score = entry.get("score")
        if isinstance(raw_score, bool) or not isinstance(raw_score, (int, float)):
            continue
        score = float(raw_score)
        if not math.isfinite(score):
            continue
        seen.add(idx)
        ranked.append((candidates[idx], score, float(candidates[idx].score)))

    if not ranked:
        raise ValueError("Model Gateway rerank returned no valid ranked entries")

    ranked.sort(key=lambda item: item[1], reverse=True)
    return ranked[:top_k]


class CitableKnowledge:
    """Enrich the source shown by both native RAG modes and apply optional KB rerank."""

    def __init__(
        self,
        knowledge,
        *,
        rerank_config: KnowledgeRerankConfig | None = None,
        context: SynapseRequestContext | None = None,
    ):
        self.knowledge = knowledge
        self.name = knowledge.name
        self.description = knowledge.description
        self.rerank_config = rerank_config
        self.context = context

    async def search(
        self,
        queries=None,
        *,
        top_k: int = 5,
        score_threshold: float | None = None,
        **kwargs,
    ):
        name = " ".join(self.name.splitlines())
        if self.rerank_config is not None:
            recall_k = (
                min(max(top_k * 3, 20), RERANK_MAX_CANDIDATES)
                if top_k <= RERANK_MAX_CANDIDATES
                else top_k
            )
            results = await self.knowledge.search(
                queries=queries,
                top_k=recall_k,
                score_threshold=score_threshold,
                **kwargs,
            )
            query_text = _extract_query_text(queries)
            active_ctx = get_current_synapse_context() or self.context
            if (
                active_ctx is not None
                and self.context is not None
                and (active_ctx.tenant_id, active_ctx.workspace_id)
                != (self.context.tenant_id, self.context.workspace_id)
            ):
                raise ValueError(
                    "Rerank request workspace does not match the knowledge base"
                )
            if results and query_text and active_ctx is not None:
                try:
                    ranked = await _rerank_candidates(
                        active_ctx,
                        self.rerank_config,
                        query_text,
                        results,
                        top_k=top_k,
                    )
                    return [
                        hit.model_copy(
                            update={
                                "score": rerank_score,
                                "chunk": hit.chunk.model_copy(
                                    update={
                                        "source": (
                                            f"{' '.join(hit.chunk.source.splitlines())} "
                                            f"· {name} · rerank {rerank_score:.4f} "
                                            f"(vec {vector_score:.4f})"
                                        ),
                                    }
                                ),
                            }
                        )
                        for hit, rerank_score, vector_score in ranked
                    ]
                except Exception as exc:  # pylint: disable=broad-except
                    logger.warning(
                        "agentscope.native_rag.rerank_fallback kb_id=%s native_id=%s "
                        "model=%s request_id=%s error=%s",
                        self.rerank_config.knowledge_base_id,
                        self.rerank_config.native_id,
                        self.rerank_config.rerank_model,
                        active_ctx.request_id,
                        exc,
                    )
            elif results and active_ctx is None:
                logger.warning(
                    "agentscope.native_rag.rerank_skipped_missing_context "
                    "kb_id=%s native_id=%s model=%s",
                    self.rerank_config.knowledge_base_id,
                    self.rerank_config.native_id,
                    self.rerank_config.rerank_model,
                )
            results = results[:top_k]
        else:
            results = await self.knowledge.search(
                queries=queries,
                top_k=top_k,
                score_threshold=score_threshold,
                **kwargs,
            )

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
        CitableKnowledge(
            await manager.get_knowledge(context.workspace_owner_id, kb),
            rerank_config=binding.rerank_configs.get(kb),
            context=context,
        )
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
