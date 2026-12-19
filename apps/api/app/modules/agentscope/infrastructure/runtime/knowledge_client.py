"""Version-specific native KB HTTP bindings. The Synapse API imports no SDK."""

from typing import Any
from uuid import UUID

from app.modules.agentscope.application.runtime_port import RuntimeRequestContext
from app.modules.agentscope.domain.resource_scope import ResourceConflictError
from app.modules.agentscope.infrastructure.runtime.http_client import (
    HttpAgentScopeRuntimeClient,
)


class NativeKnowledgeClient(HttpAgentScopeRuntimeClient):
    async def create_embedding_reference(
        self, ctx: RuntimeRequestContext, kb_id: UUID, name: str
    ) -> str:
        result = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/credential/",
            payload={
                "data": {
                    "type": "synapse_gateway_embedding",
                    "name": name,
                    "tenant_id": str(ctx.tenant_id),
                    "workspace_id": str(ctx.workspace_id),
                    "owner_user_id": str(ctx.actor_user_id),
                    "knowledge_base_id": str(kb_id),
                },
            },
        )
        return result["credential_id"]

    async def create_base(
        self,
        ctx: RuntimeRequestContext,
        *,
        name: str,
        description: str,
        credential: str,
        model: str,
        dimensions: int,
        chunk_size: int,
        overlap: int,
    ) -> str:
        result = await self._request_json(
            ctx=ctx,
            method="POST",
            path="/knowledge_bases/",
            payload={
                "name": name,
                "description": description,
                "embedding_model_config": {
                    "type": "synapse_gateway_embedding",
                    "credential_id": credential,
                    "model": model,
                    "dimensions": dimensions,
                },
                "chunker_config": {
                    "type": "approx_token",
                    "parameters": {"chunk_size": chunk_size, "overlap": overlap},
                },
            },
        )
        return result["knowledge_base_id"]

    async def stats(self, ctx: RuntimeRequestContext, native_id: str) -> dict[str, Any]:
        result = await self._request_json(
            ctx=ctx, method="GET", path="/knowledge_bases/", query={"id": native_id}
        )
        return next(iter(result["knowledge_bases"]), {})

    async def update_base(
        self, ctx: RuntimeRequestContext, native_id: str, *, name: str, description: str
    ) -> None:
        await self._request_json(
            ctx=ctx,
            method="PATCH",
            path=f"/knowledge_bases/{native_id}",
            payload={"name": name, "description": description},
        )

    async def delete_base(self, ctx: RuntimeRequestContext, native_id: str) -> None:
        await self._request_json(
            ctx=ctx,
            method="DELETE",
            path=f"/knowledge_bases/{native_id}",
            allow_404_on_delete=True,
        )

    async def list_documents(
        self, ctx: RuntimeRequestContext, native_id: str, page: int, page_size: int
    ) -> dict[str, Any]:
        return await self._request_json(
            ctx=ctx,
            method="GET",
            path=f"/knowledge_bases/{native_id}/documents",
            query={"page": str(page), "page_size": str(page_size)},
        )

    async def upload(
        self, ctx: RuntimeRequestContext, native_id: str, file: tuple[str, bytes, str]
    ) -> dict[str, Any]:
        return await self._request_json(
            ctx=ctx,
            method="POST",
            path=f"/knowledge_bases/{native_id}/documents",
            multipart=file,
        )

    async def retry(
        self, ctx: RuntimeRequestContext, native_id: str, document_id: UUID
    ) -> dict[str, Any]:
        return await self._request_json(
            ctx=ctx,
            method="POST",
            path=f"/knowledge_bases/{native_id}/documents/{document_id.hex}/retry",
        )

    async def delete_document(
        self, ctx: RuntimeRequestContext, native_id: str, document_id: UUID
    ) -> None:
        status = await self._request_json(
            ctx=ctx,
            method="GET",
            path=f"/knowledge_bases/{native_id}/documents/status",
            query={"ids": document_id.hex},
        )
        if any(row["status"] not in {"ready", "error"} for row in status["items"]):
            raise ResourceConflictError(
                "文档正在索引，请在索引结束后删除",
                code="KNOWLEDGE_DOCUMENT_INDEXING",
            )
        await self._request_json(
            ctx=ctx,
            method="DELETE",
            path=f"/knowledge_bases/{native_id}/documents/{document_id.hex}",
            allow_404_on_delete=True,
        )

    async def chunks(
        self,
        ctx: RuntimeRequestContext,
        native_id: str,
        document_id: UUID,
        page: int,
        page_size: int,
    ) -> dict[str, Any]:
        return await self._request_json(
            ctx=ctx,
            method="GET",
            path=f"/knowledge_bases/{native_id}/documents/{document_id.hex}/chunks",
            query={"page": str(page), "page_size": str(page_size)},
        )

    async def search(
        self, ctx: RuntimeRequestContext, native_id: str, query: str, top_k: int
    ) -> dict[str, Any]:
        return await self._request_json(
            ctx=ctx,
            method="POST",
            path=f"/knowledge_bases/{native_id}/search",
            timeout_seconds=90,
            payload={"query": query, "top_k": top_k},
        )
