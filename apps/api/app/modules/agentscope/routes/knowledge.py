"""Permissioned Knowledge Base routes backed by Platform FileAsset."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Response

from app.modules.agentscope.application.knowledge_service import KnowledgeService
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import (
    KnowledgeBaseCreateRequest,
    KnowledgeBaseListResponse,
    KnowledgeBasePublic,
    KnowledgeBaseUpdateRequest,
    KnowledgeDocumentCreateRequest,
    KnowledgeDocumentDownloadResponse,
    KnowledgeDocumentListResponse,
    KnowledgeDocumentPublic,
    KnowledgeSearchHitPublic,
    KnowledgeSearchRequest,
    KnowledgeSearchResponse,
    PlatformFileOptionListResponse,
    PlatformFileOptionPublic,
    ScopeLiteral,
)
from app.platform.web_api import (
    CurrentWorkspace,
    FileAssetDirectoryDep,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/knowledge",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("/files", response_model=PlatformFileOptionListResponse)
def list_tenant_platform_files(
    workspace: CurrentWorkspace,
    file_directory: FileAssetDirectoryDep,
    q: str | None = Query(default=None, max_length=120),
) -> PlatformFileOptionListResponse:
    rows = file_directory.list_accessible_files(
        tenant_id=workspace.tenant_id, q=q, limit=50
    )
    return PlatformFileOptionListResponse(
        items=[
            PlatformFileOptionPublic(
                id=row.id,
                original_name=row.original_name,
                content_type=row.content_type,
                size=row.size,
            )
            for row in rows
        ]
    )


@router.get("/bases", response_model=KnowledgeBaseListResponse)
def list_knowledge_bases(
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    scope: ScopeLiteral | None = Query(default=None),
) -> KnowledgeBaseListResponse:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    service = KnowledgeService()
    try:
        items = service.list_bases(
            session,
            workspace=workspace,
            scope=scope,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return KnowledgeBaseListResponse(
        items=[
            KnowledgeBasePublic.model_validate(item, from_attributes=True)
            for item in items
        ]
    )


@router.post("/bases", status_code=201, response_model=KnowledgeBasePublic)
def create_knowledge_base(
    body: KnowledgeBaseCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    request_id: RequestIdDep,
) -> KnowledgeBasePublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    service = KnowledgeService()
    try:
        view = service.create_base(
            session,
            workspace=workspace,
            name=body.name,
            description=body.description,
            scope=body.scope,
            embedding_credential_id=body.embedding_credential_id,
            embedding_model=body.embedding_model,
            owner_display_name=owner_name,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return KnowledgeBasePublic.model_validate(view, from_attributes=True)


@router.patch("/bases/{kb_id}", response_model=KnowledgeBasePublic)
def update_knowledge_base(
    kb_id: uuid.UUID,
    body: KnowledgeBaseUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> KnowledgeBasePublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    service = KnowledgeService()
    try:
        view = service.update_base(
            session,
            workspace=workspace,
            kb_id=kb_id,
            name=body.name,
            description=body.description,
            scope=body.scope,
            embedding_credential_id=body.embedding_credential_id,
            embedding_model=body.embedding_model,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return KnowledgeBasePublic.model_validate(view, from_attributes=True)


@router.delete("/bases/{kb_id}", status_code=204)
def delete_knowledge_base(
    kb_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    service = KnowledgeService()
    try:
        service.delete_base(session, workspace=workspace, kb_id=kb_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


@router.get("/bases/{kb_id}/documents", response_model=KnowledgeDocumentListResponse)
def list_knowledge_documents(
    kb_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> KnowledgeDocumentListResponse:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    service = KnowledgeService()
    try:
        items = service.list_documents(
            session,
            workspace=workspace,
            kb_id=kb_id,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return KnowledgeDocumentListResponse(
        knowledge_base_id=kb_id,
        items=[
            KnowledgeDocumentPublic.model_validate(item, from_attributes=True)
            for item in items
        ],
    )


@router.post(
    "/bases/{kb_id}/documents",
    status_code=201,
    response_model=KnowledgeDocumentPublic,
)
def add_knowledge_document(
    kb_id: uuid.UUID,
    body: KnowledgeDocumentCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    file_directory: FileAssetDirectoryDep,
    request_id: RequestIdDep,
) -> KnowledgeDocumentPublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    service = KnowledgeService()
    try:
        view = service.add_document(
            session,
            workspace=workspace,
            kb_id=kb_id,
            title=body.title,
            scope=body.scope,
            file_asset_id=body.file_asset_id,
            content_text=body.content_text,
            owner_display_name=owner_name,
            file_directory=file_directory,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return KnowledgeDocumentPublic.model_validate(view, from_attributes=True)


@router.delete("/bases/{kb_id}/documents/{doc_id}", status_code=204)
def delete_knowledge_document(
    kb_id: uuid.UUID,
    doc_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    service = KnowledgeService()
    try:
        service.delete_document(
            session, workspace=workspace, kb_id=kb_id, doc_id=doc_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


@router.get(
    "/bases/{kb_id}/documents/{doc_id}/download",
    response_model=KnowledgeDocumentDownloadResponse,
)
def issue_knowledge_document_download(
    kb_id: uuid.UUID,
    doc_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    file_directory: FileAssetDirectoryDep,
    request_id: RequestIdDep,
) -> KnowledgeDocumentDownloadResponse:
    service = KnowledgeService()
    try:
        signed = service.issue_document_download(
            session,
            workspace=workspace,
            kb_id=kb_id,
            doc_id=doc_id,
            file_directory=file_directory,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return KnowledgeDocumentDownloadResponse.model_validate(
        signed, from_attributes=True
    )


@router.post("/search", response_model=KnowledgeSearchResponse)
def search_knowledge_bases(
    body: KnowledgeSearchRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> KnowledgeSearchResponse:
    service = KnowledgeService()
    try:
        hits = service.search_knowledge(
            session,
            workspace=workspace,
            query=body.query,
            knowledge_base_id=body.knowledge_base_id,
            top_k=body.top_k,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return KnowledgeSearchResponse(
        query=body.query.strip(),
        total=len(hits),
        hits=[
            KnowledgeSearchHitPublic.model_validate(hit, from_attributes=True)
            for hit in hits
        ],
    )
