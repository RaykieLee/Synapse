"""Typed control-plane routes for native distributed RAG."""

import logging
from collections.abc import Awaitable
from pathlib import PurePath
from time import monotonic
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, File, Query, Response, UploadFile

from app.modules.agentscope.application.native_knowledge import (
    NativeKnowledgeService,
    base_projection,
    embedding_credential,
    rerank_candidate_k,
    rerank_documents,
    runtime_context,
    uow,
    visible_base,
)
from app.modules.agentscope.domain.native_rag import (
    MAX_DOCUMENT_BYTES,
    MEDIA_TYPES,
    NativeBaseCreate,
    NativeBasePage,
    NativeBasePublic,
    NativeBaseUpdate,
    NativeChunkPage,
    NativeChunkPublic,
    NativeDocumentPage,
    NativeDocumentPublic,
    NativeSearchHit,
    NativeSearchRequest,
    NativeSearchResult,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
)
from app.modules.agentscope.infrastructure.runtime.knowledge_client import (
    NativeKnowledgeClient,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import ScopeLiteral
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/ai/knowledge-bases",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


def knowledge_client() -> NativeKnowledgeClient:
    return NativeKnowledgeClient()


NativeClient = Annotated[NativeKnowledgeClient, Depends(knowledge_client)]
PageNumber = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]


async def upstream[T](operation: Awaitable[T], request_id: str) -> T:
    try:
        return await operation
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


def native_id(session, workspace, kb_id, request_id, *, write: bool = False) -> str:
    if write:
        enforce_write_permission(
            session, workspace, permission_code="agent:configure", request_id=request_id
        )
    try:
        with uow(session, workspace):
            value = visible_base(session, workspace, kb_id, write=write).native_id
        session.close()
        assert value is not None  # visible_base selects only native knowledge bases.
        return value
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


def public_document(raw: dict) -> NativeDocumentPublic:
    status = {
        "pending": "pending",
        "parsing": "indexing",
        "chunking": "indexing",
        "indexing": "indexing",
        "ready": "ready",
        "error": "failed",
    }[raw["status"]]
    return NativeDocumentPublic.model_validate(
        {
            **raw,
            "id": raw.get("id") or raw.get("document_id"),
            "status": status,
            "error": raw.get("error", "")[:600] if raw.get("error") else None,
        }
    )


def public_chunk(raw: dict) -> NativeChunkPublic:
    return NativeChunkPublic(
        chunk_index=raw["chunk_index"],
        source=raw["source"],
        text=raw["content"].get("text", ""),
        metadata=raw.get("metadata") or {},
    )


@router.get("", response_model=NativeBasePage)
async def list_native_knowledge_bases(
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
    scope: ScopeLiteral | None = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
):
    result, total = await upstream(
        NativeKnowledgeService(client).list(
            session,
            workspace,
            runtime_context(workspace, request_id),
            scope=scope,
            page=page,
            page_size=page_size,
            writable=all(check_workspace_configure(session, workspace)),
        ),
        request_id,
    )
    return NativeBasePage(items=result, total=total, page=page, page_size=page_size)


@router.post("", status_code=201, response_model=NativeBasePublic)
async def create_native_knowledge_base(
    body: NativeBaseCreate,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    user_directory: UserDirectoryDep,
    gateway: GatewayModelClientDep,
    client: NativeClient,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    return await upstream(
        NativeKnowledgeService(client).create(
            session,
            workspace,
            runtime_context(workspace, request_id),
            body=body,
            gateway=gateway,
            owner_name=resolve_actor_display_name(user_directory, workspace),
        ),
        request_id,
    )


@router.get("/{kb_id}", response_model=NativeBasePublic)
async def get_native_knowledge_base(
    kb_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
):
    writable = all(check_workspace_configure(session, workspace))
    try:
        with uow(session, workspace):
            row = visible_base(session, workspace, kb_id)
            base, runtime_id = (
                base_projection(row, workspace, writable, None),
                row.native_id,
            )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    session.close()
    stats = await NativeKnowledgeService(client).stats(
        runtime_context(workspace, request_id), runtime_id
    )
    return base.model_copy(update={"stats": stats})


@router.patch("/{kb_id}", response_model=NativeBasePublic)
async def update_native_knowledge_base(
    kb_id: UUID,
    body: NativeBaseUpdate,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    return await upstream(
        NativeKnowledgeService(client).update(
            session, workspace, runtime_context(workspace, request_id), kb_id, body
        ),
        request_id,
    )


@router.delete("/{kb_id}", status_code=204)
async def delete_native_knowledge_base(
    kb_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    await upstream(
        NativeKnowledgeService(client).delete(
            session, workspace, runtime_context(workspace, request_id), kb_id
        ),
        request_id,
    )
    return Response(status_code=204)


@router.get("/{kb_id}/documents", response_model=NativeDocumentPage)
async def list_native_knowledge_documents(
    kb_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
    page: PageNumber = 1,
    page_size: PageSize = 20,
):
    rid = native_id(session, workspace, kb_id, request_id)
    raw = await upstream(
        client.list_documents(
            runtime_context(workspace, request_id), rid, page, page_size
        ),
        request_id,
    )
    return NativeDocumentPage(
        items=[public_document(doc) for doc in raw["documents"]],
        total=raw["total"],
        page=page,
        page_size=page_size,
    )


@router.post("/{kb_id}/documents", status_code=201, response_model=NativeDocumentPublic)
async def upload_native_knowledge_document(
    kb_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
    file: Annotated[UploadFile, File()],
):
    rid = native_id(session, workspace, kb_id, request_id, write=True)
    filename = PurePath((file.filename or "").replace(chr(92), "/")).name
    media_type = MEDIA_TYPES.get(PurePath(filename).suffix.lower())
    if not media_type or len(filename) > 200:
        raise_domain_http_error(
            AgentScopeValidationError(
                "文件格式不受支持或文件名过长", code="KNOWLEDGE_FILE_FORMAT"
            ),
            request_id=request_id,
        )
    data = await file.read(MAX_DOCUMENT_BYTES + 1)
    if not 0 < len(data) <= MAX_DOCUMENT_BYTES:
        raise_domain_http_error(
            AgentScopeValidationError(
                "文件须大于 0 字节且不超过 20 MB", code="KNOWLEDGE_FILE_SIZE"
            ),
            request_id=request_id,
        )
    raw = await upstream(
        client.upload(
            runtime_context(workspace, request_id), rid, (filename, data, media_type)
        ),
        request_id,
    )
    return public_document({**raw, "size": len(data), "content_type": media_type})


@router.post(
    "/{kb_id}/documents/{doc_id}/retry",
    status_code=202,
    response_model=NativeDocumentPublic,
)
async def retry_native_knowledge_document(
    kb_id: UUID,
    doc_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
):
    rid = native_id(session, workspace, kb_id, request_id, write=True)
    return public_document(
        await upstream(
            client.retry(runtime_context(workspace, request_id), rid, doc_id),
            request_id,
        )
    )


@router.delete("/{kb_id}/documents/{doc_id}", status_code=204)
async def delete_native_knowledge_document(
    kb_id: UUID,
    doc_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
):
    rid = native_id(session, workspace, kb_id, request_id, write=True)
    await upstream(
        client.delete_document(runtime_context(workspace, request_id), rid, doc_id),
        request_id,
    )
    return Response(status_code=204)


@router.get("/{kb_id}/documents/{doc_id}/chunks", response_model=NativeChunkPage)
async def list_native_knowledge_chunks(
    kb_id: UUID,
    doc_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    client: NativeClient,
    page: PageNumber = 1,
    page_size: PageSize = 20,
):
    rid = native_id(session, workspace, kb_id, request_id)
    raw = await upstream(
        client.chunks(
            runtime_context(workspace, request_id), rid, doc_id, page, page_size
        ),
        request_id,
    )
    return NativeChunkPage(
        items=[public_chunk(item) for item in raw["chunks"]],
        total=raw["total"],
        page=page,
        page_size=page_size,
    )


@router.post("/{kb_id}/search", response_model=NativeSearchResult)
async def search_native_knowledge_base(
    kb_id: UUID,
    body: NativeSearchRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    gateway: GatewayModelClientDep,
    client: NativeClient,
):
    rerank_cred = None
    rerank_error: str | None = None
    try:
        with uow(session, workspace):
            row = visible_base(session, workspace, kb_id)
            rid = row.native_id
            assert rid is not None  # visible_base selects only native knowledge bases.
            kb_rerank_cred_id = row.rerank_credential_id
            kb_rerank_model = row.rerank_model
            has_rerank_config = bool(kb_rerank_cred_id and kb_rerank_model)
            if body.use_rerank is True and not has_rerank_config:
                raise AgentScopeValidationError(
                    "当前知识库未配置 Rerank 模型，请先在「设置与共享」中配置",
                    code="RERANK_NOT_CONFIGURED",
                )
            want_rerank = (
                has_rerank_config if body.use_rerank is None else bool(body.use_rerank)
            )
            if want_rerank and kb_rerank_cred_id is not None:
                try:
                    rerank_cred = embedding_credential(
                        session, workspace, kb_rerank_cred_id, row.resource_scope
                    )
                except AgentScopeError as exc:
                    logger.warning(
                        "agentscope.knowledge.search.rerank_credential_unavailable "
                        "kb_id=%s model=%s request_id=%s code=%s",
                        kb_id,
                        kb_rerank_model,
                        request_id,
                        exc.code,
                    )
                    rerank_error = f"Rerank 凭据不可用，已降级为向量检索结果：{exc.message}"
        session.close()
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)

    start = monotonic()
    recall_k = (
        rerank_candidate_k(body.top_k)
        if (want_rerank and rerank_cred is not None)
        else body.top_k
    )
    raw = await upstream(
        client.search(
            runtime_context(workspace, request_id), rid, body.query, recall_k
        ),
        request_id,
    )
    candidates = [
        NativeSearchHit(
            **public_chunk(item["chunk"]).model_dump(),
            score=item["score"],
            vector_score=item["score"],
            rerank_score=None,
            document_id=item["document_id"],
        )
        for item in raw["results"]
        if body.score_threshold is None or item["score"] >= body.score_threshold
    ]

    if want_rerank and rerank_cred is not None and kb_rerank_model and candidates:
        try:
            ranked = await rerank_documents(
                gateway,
                workspace,
                rerank_cred,
                kb_rerank_model,
                body.query,
                [hit.text for hit in candidates],
                top_n=body.top_k,
                request_id=request_id,
            )
            reranked_items = [
                candidates[idx].model_copy(
                    update={"score": rscore, "rerank_score": rscore}
                )
                for idx, rscore in ranked
            ]
            return NativeSearchResult(
                elapsed_ms=round((monotonic() - start) * 1000),
                items=reranked_items,
                reranked=True,
                rerank_model=kb_rerank_model,
            )
        except (AgentScopeError, httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            logger.warning(
                "agentscope.knowledge.search.rerank_fallback "
                "kb_id=%s model=%s request_id=%s error=%s",
                kb_id,
                kb_rerank_model,
                request_id,
                exc,
            )
            rerank_error = f"Rerank 调用失败，已降级为向量检索结果：{str(exc)[:200]}"

    return NativeSearchResult(
        elapsed_ms=round((monotonic() - start) * 1000),
        items=candidates[: body.top_k],
        reranked=False,
        rerank_model=kb_rerank_model if want_rerank else None,
        rerank_error=rerank_error,
    )
