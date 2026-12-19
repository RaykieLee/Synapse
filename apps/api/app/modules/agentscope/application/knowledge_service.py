"""Workspace & row-level permissioned Knowledge Base service backed by FileAsset."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, func, select

from app.modules.agentscope.domain.resource_scope import (
    VALID_SCOPES,
    AgentScopeValidationError,
    ResourceConflictError,
    ResourceNotFoundError,
    can_read_scoped_resource,
    can_write_scoped_resource,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeKnowledgeBase,
    RuntimeKnowledgeDocument,
)
from app.modules.agentscope.public_api.contracts import ResourceScope
from app.platform.public_api import FileAssetDirectory, SignedFileDownload
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork

_TOKEN_RE = re.compile(r"[A-Za-z0-9_\u4e00-\u9fff]+")


@dataclass(frozen=True, slots=True)
class KnowledgeBaseView:
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ResourceScope
    name: str
    description: str
    embedding_credential_id: uuid.UUID | None
    embedding_credential_name: str | None
    embedding_model: str | None
    document_count: int
    status: str
    version: int
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class KnowledgeDocumentView:
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    knowledge_base_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ResourceScope
    title: str
    file_asset_id: uuid.UUID | None
    content_preview: str
    chunk_count: int
    status: str
    can_delete: bool
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class KnowledgeSearchHit:
    knowledge_base_id: uuid.UUID
    knowledge_base_name: str
    document_id: uuid.UUID
    title: str
    scope: ResourceScope
    file_asset_id: uuid.UUID | None
    snippet: str
    score: float


def _estimate_chunks(text: str) -> int:
    cleaned = text.strip()
    if not cleaned:
        return 1
    return max(1, (len(cleaned) + 499) // 500)


def _score_text_match(query: str, title: str, content: str) -> tuple[float, str]:
    cleaned_query = query.strip().lower()
    if not cleaned_query:
        return 0.0, ""
    haystack_title = title.lower()
    haystack_body = content.lower()
    tokens = [tok for tok in _TOKEN_RE.findall(cleaned_query) if tok]
    score = 0.0
    if cleaned_query in haystack_title:
        score += 3.0
    if cleaned_query in haystack_body:
        score += 2.0
    for tok in tokens:
        if tok in haystack_title:
            score += 1.2
        if tok in haystack_body:
            score += 0.8

    if score <= 0.0:
        return 0.0, ""

    idx = haystack_body.find(cleaned_query)
    if idx < 0 and tokens:
        for tok in tokens:
            idx = haystack_body.find(tok)
            if idx >= 0:
                break
    if idx < 0:
        snippet = content[:240]
    else:
        start = max(0, idx - 60)
        end = min(len(content), start + 240)
        prefix = "…" if start > 0 else ""
        suffix = "…" if end < len(content) else ""
        snippet = f"{prefix}{content[start:end]}{suffix}"
    return round(score, 4), snippet or title


class KnowledgeService:
    """Manages permissioned knowledge bases, FileAsset links, and row-filtered search."""

    def _validate_embedding_binding(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_scope: ResourceScope,
        credential_id: uuid.UUID | None,
        model: str | None,
    ) -> tuple[uuid.UUID | None, RuntimeCredential | None, str | None]:
        cleaned_model = (
            model.strip() if isinstance(model, str) and model.strip() else None
        )
        if credential_id is None:
            return None, None, None
        cred = db_session.exec(
            select(RuntimeCredential).where(
                RuntimeCredential.id == credential_id,
                RuntimeCredential.status == "active",
            )
        ).first()
        if cred is None or not can_read_scoped_resource(
            cred.scope,
            owner_user_id=cred.owner_user_id,
            actor_user_id=workspace.user_id,
        ):
            raise ResourceNotFoundError(
                "所选向量模型凭据不存在或无权访问",
                code="CREDENTIAL_NOT_FOUND",
            )
        if kb_scope == "workspace" and cred.scope != "workspace":
            raise AgentScopeValidationError(
                "空间共享知识库仅可绑定空间共享模型凭据，不能使用个人私有凭据",
                code="WORKSPACE_KB_PERSONAL_CREDENTIAL_FORBIDDEN",
            )
        if not cleaned_model:
            raise AgentScopeValidationError(
                "绑定凭据后请选择有效的 Embedding 模型",
                code="EMBEDDING_MODEL_REQUIRED",
            )
        return cred.id, cred, cleaned_model

    def _to_base_view(
        self,
        record: RuntimeKnowledgeBase,
        *,
        workspace: WorkspaceContext,
        cred_names: dict[uuid.UUID, str],
        doc_counts: dict[uuid.UUID, int],
        has_configure: bool,
        is_workspace_writable: bool,
    ) -> KnowledgeBaseView:
        scope: ResourceScope = (
            "workspace" if record.resource_scope == "workspace" else "personal"
        )
        writable = can_write_scoped_resource(
            scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
            has_write_permission=has_configure,
            is_workspace_writable=is_workspace_writable,
        )
        return KnowledgeBaseView(
            id=record.id,
            tenant_id=record.tenant_id,
            workspace_id=record.workspace_id,
            owner_user_id=record.owner_user_id,
            owner_display_name=record.owner_display_name,
            scope=scope,
            name=record.name,
            description=record.description,
            embedding_credential_id=record.embedding_credential_id,
            embedding_credential_name=(
                cred_names.get(record.embedding_credential_id)
                if record.embedding_credential_id
                else None
            ),
            embedding_model=record.embedding_model,
            document_count=doc_counts.get(record.id, 0),
            status=record.status,
            version=record.version,
            can_edit=writable,
            can_delete=writable,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )

    def _to_doc_view(
        self,
        record: RuntimeKnowledgeDocument,
        *,
        workspace: WorkspaceContext,
        has_configure: bool,
        is_workspace_writable: bool,
    ) -> KnowledgeDocumentView:
        scope: ResourceScope = (
            "workspace" if record.resource_scope == "workspace" else "personal"
        )
        writable = can_write_scoped_resource(
            scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
            has_write_permission=has_configure,
            is_workspace_writable=is_workspace_writable,
        )
        preview = (
            record.content_text[:240]
            if len(record.content_text) <= 240
            else f"{record.content_text[:240]}…"
        )
        return KnowledgeDocumentView(
            id=record.id,
            tenant_id=record.tenant_id,
            workspace_id=record.workspace_id,
            knowledge_base_id=record.knowledge_base_id,
            owner_user_id=record.owner_user_id,
            owner_display_name=record.owner_display_name,
            scope=scope,
            title=record.title,
            file_asset_id=record.file_asset_id,
            content_preview=preview,
            chunk_count=record.chunk_count,
            status=record.status,
            can_delete=writable,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )

    def _get_visible_base(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_id: uuid.UUID,
    ) -> RuntimeKnowledgeBase:
        record = db_session.exec(
            select(RuntimeKnowledgeBase).where(
                RuntimeKnowledgeBase.id == kb_id,
                col(RuntimeKnowledgeBase.native_id).is_(None),
            )
        ).first()
        if record is None or not can_read_scoped_resource(
            record.resource_scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
        ):
            raise ResourceNotFoundError(
                "知识库不存在、已删除或当前账号无权访问",
                code="KNOWLEDGE_BASE_NOT_FOUND",
            )
        return record

    def list_bases(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        scope: ResourceScope | None = None,
        has_configure: bool = False,
        is_workspace_writable: bool = False,
    ) -> list[KnowledgeBaseView]:
        if scope is not None and scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Unsupported scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            stmt = select(RuntimeKnowledgeBase).where(
                RuntimeKnowledgeBase.status == "active",
                col(RuntimeKnowledgeBase.native_id).is_(None),
            )
            if scope == "workspace":
                stmt = stmt.where(RuntimeKnowledgeBase.resource_scope == "workspace")
            elif scope == "personal":
                stmt = stmt.where(
                    RuntimeKnowledgeBase.resource_scope == "personal",
                    RuntimeKnowledgeBase.owner_user_id == workspace.user_id,
                )
            else:
                stmt = stmt.where(
                    (RuntimeKnowledgeBase.resource_scope == "workspace")
                    | (
                        (RuntimeKnowledgeBase.resource_scope == "personal")
                        & (RuntimeKnowledgeBase.owner_user_id == workspace.user_id)
                    )
                )
            rows = list(
                db_session.exec(
                    stmt.order_by(col(RuntimeKnowledgeBase.updated_at).desc())
                ).all()
            )
            kb_ids = [r.id for r in rows]
            cred_ids = [
                r.embedding_credential_id
                for r in rows
                if r.embedding_credential_id is not None
            ]
            cred_names: dict[uuid.UUID, str] = {}
            if cred_ids:
                creds = db_session.exec(
                    select(RuntimeCredential).where(
                        col(RuntimeCredential.id).in_(cred_ids)
                    )
                ).all()
                cred_names = {c.id: c.name for c in creds}
            doc_counts: dict[uuid.UUID, int] = {}
            if kb_ids:
                docs = db_session.exec(
                    select(
                        RuntimeKnowledgeDocument.knowledge_base_id,
                        func.count(RuntimeKnowledgeDocument.id),
                    )
                    .where(
                        col(RuntimeKnowledgeDocument.knowledge_base_id).in_(kb_ids),
                        (RuntimeKnowledgeDocument.resource_scope == "workspace")
                        | (
                            (RuntimeKnowledgeDocument.resource_scope == "personal")
                            & (
                                RuntimeKnowledgeDocument.owner_user_id
                                == workspace.user_id
                            )
                        ),
                    )
                    .group_by(RuntimeKnowledgeDocument.knowledge_base_id)
                ).all()
                doc_counts = {kb_uuid: int(cnt) for kb_uuid, cnt in docs}
            return [
                self._to_base_view(
                    r,
                    workspace=workspace,
                    cred_names=cred_names,
                    doc_counts=doc_counts,
                    has_configure=has_configure,
                    is_workspace_writable=is_workspace_writable,
                )
                for r in rows
            ]

    def create_base(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        name: str,
        description: str,
        scope: ResourceScope,
        embedding_credential_id: uuid.UUID | None,
        embedding_model: str | None,
        owner_display_name: str,
        has_configure: bool = True,
        is_workspace_writable: bool = True,
    ) -> KnowledgeBaseView:
        cleaned_name = name.strip()
        if not cleaned_name or len(cleaned_name) > 120:
            raise AgentScopeValidationError(
                "知识库名称需为 1–120 个字符", code="INVALID_KB_NAME"
            )
        if scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Unsupported scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )
        now = datetime.now(UTC)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            cred_id, cred_row, cleaned_model = self._validate_embedding_binding(
                db_session,
                workspace=workspace,
                kb_scope=scope,
                credential_id=embedding_credential_id,
                model=embedding_model,
            )
            record = RuntimeKnowledgeBase(
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                owner_user_id=workspace.user_id,
                owner_display_name=owner_display_name,
                resource_scope=scope,
                name=cleaned_name,
                description=description.strip(),
                embedding_credential_id=cred_id,
                embedding_model=cleaned_model,
                status="active",
                version=1,
                created_at=now,
                updated_at=now,
            )
            db_session.add(record)
            try:
                db_session.commit()
            except IntegrityError as exc:
                db_session.rollback()
                raise ResourceConflictError(
                    "当前作用域下已存在同名知识库",
                    code="KB_NAME_CONFLICT",
                ) from exc
            db_session.refresh(record)
            cred_names = {cred_row.id: cred_row.name} if cred_row else {}
            return self._to_base_view(
                record,
                workspace=workspace,
                cred_names=cred_names,
                doc_counts={record.id: 0},
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    def update_base(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_id: uuid.UUID,
        name: str | None,
        description: str | None,
        scope: str | None,
        embedding_credential_id: uuid.UUID | None,
        embedding_model: str | None,
        has_configure: bool = True,
        is_workspace_writable: bool = True,
    ) -> KnowledgeBaseView:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_base(
                db_session, workspace=workspace, kb_id=kb_id
            )
            if scope is not None and scope != record.resource_scope:
                raise AgentScopeValidationError(
                    "知识库作用域创建后不可更改", code="RESOURCE_SCOPE_IMMUTABLE"
                )
            kb_scope: ResourceScope = (
                "workspace" if record.resource_scope == "workspace" else "personal"
            )
            next_name = record.name if name is None else name.strip()
            if not next_name or len(next_name) > 120:
                raise AgentScopeValidationError(
                    "知识库名称需为 1–120 个字符", code="INVALID_KB_NAME"
                )
            next_cred_id = (
                embedding_credential_id
                if embedding_credential_id is not None
                else record.embedding_credential_id
            )
            next_model = (
                embedding_model
                if embedding_model is not None
                else record.embedding_model
            )
            cred_id, cred_row, cleaned_model = self._validate_embedding_binding(
                db_session,
                workspace=workspace,
                kb_scope=kb_scope,
                credential_id=next_cred_id,
                model=next_model,
            )
            record.name = next_name
            if description is not None:
                record.description = description.strip()
            record.embedding_credential_id = cred_id
            record.embedding_model = cleaned_model
            record.version += 1
            record.updated_at = datetime.now(UTC)
            db_session.add(record)
            try:
                db_session.commit()
            except IntegrityError as exc:
                db_session.rollback()
                raise ResourceConflictError(
                    "当前作用域下已存在同名知识库",
                    code="KB_NAME_CONFLICT",
                ) from exc
            db_session.refresh(record)
            cred_names = {cred_row.id: cred_row.name} if cred_row else {}
            cnt = int(
                db_session.exec(
                    select(func.count(RuntimeKnowledgeDocument.id)).where(
                        RuntimeKnowledgeDocument.knowledge_base_id == record.id
                    )
                ).one()
            )
            return self._to_base_view(
                record,
                workspace=workspace,
                cred_names=cred_names,
                doc_counts={record.id: cnt},
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    def delete_base(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_id: uuid.UUID,
    ) -> None:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_base(
                db_session, workspace=workspace, kb_id=kb_id
            )
            db_session.delete(record)
            db_session.commit()

    def list_documents(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_id: uuid.UUID,
        has_configure: bool = False,
        is_workspace_writable: bool = False,
    ) -> list[KnowledgeDocumentView]:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            self._get_visible_base(db_session, workspace=workspace, kb_id=kb_id)
            rows = db_session.exec(
                select(RuntimeKnowledgeDocument)
                .where(
                    RuntimeKnowledgeDocument.knowledge_base_id == kb_id,
                    (RuntimeKnowledgeDocument.resource_scope == "workspace")
                    | (
                        (RuntimeKnowledgeDocument.resource_scope == "personal")
                        & (RuntimeKnowledgeDocument.owner_user_id == workspace.user_id)
                    ),
                )
                .order_by(col(RuntimeKnowledgeDocument.updated_at).desc())
            ).all()
            return [
                self._to_doc_view(
                    r,
                    workspace=workspace,
                    has_configure=has_configure,
                    is_workspace_writable=is_workspace_writable,
                )
                for r in rows
            ]

    def add_document(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_id: uuid.UUID,
        title: str,
        scope: ResourceScope,
        file_asset_id: uuid.UUID | None,
        content_text: str,
        owner_display_name: str,
        file_directory: FileAssetDirectory,
        has_configure: bool = True,
        is_workspace_writable: bool = True,
    ) -> KnowledgeDocumentView:
        cleaned_title = title.strip()
        cleaned_text = content_text.strip()
        if not cleaned_title or len(cleaned_title) > 200:
            raise AgentScopeValidationError(
                "文档标题需为 1–200 个字符", code="INVALID_DOC_TITLE"
            )
        if scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Unsupported scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )
        if file_asset_id is not None:
            asset = file_directory.get_accessible_file(
                tenant_id=workspace.tenant_id, file_id=file_asset_id
            )
            if asset is None:
                raise ResourceNotFoundError(
                    "关联文件不存在或不属于当前租户",
                    code="FILE_ASSET_NOT_FOUND",
                )
            if not cleaned_text:
                cleaned_text = f"关联平台文件：{asset.original_name}"
        elif not cleaned_text:
            raise AgentScopeValidationError(
                "请绑定平台文件或输入文档正文内容", code="EMPTY_DOCUMENT_CONTENT"
            )

        now = datetime.now(UTC)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            kb = self._get_visible_base(db_session, workspace=workspace, kb_id=kb_id)
            if kb.resource_scope == "personal" and scope == "workspace":
                raise AgentScopeValidationError(
                    "个人私有知识库下不可创建空间共享文档",
                    code="INVALID_DOCUMENT_SCOPE",
                )
            doc = RuntimeKnowledgeDocument(
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                knowledge_base_id=kb.id,
                owner_user_id=workspace.user_id,
                owner_display_name=owner_display_name,
                resource_scope=scope,
                title=cleaned_title,
                file_asset_id=file_asset_id,
                content_text=cleaned_text,
                chunk_count=_estimate_chunks(cleaned_text),
                status="active",
                created_at=now,
                updated_at=now,
            )
            db_session.add(doc)
            db_session.commit()
            db_session.refresh(doc)
            return self._to_doc_view(
                doc,
                workspace=workspace,
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    def delete_document(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_id: uuid.UUID,
        doc_id: uuid.UUID,
    ) -> None:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            self._get_visible_base(db_session, workspace=workspace, kb_id=kb_id)
            doc = db_session.exec(
                select(RuntimeKnowledgeDocument).where(
                    RuntimeKnowledgeDocument.id == doc_id,
                    RuntimeKnowledgeDocument.knowledge_base_id == kb_id,
                )
            ).first()
            if doc is None or not can_read_scoped_resource(
                doc.resource_scope,
                owner_user_id=doc.owner_user_id,
                actor_user_id=workspace.user_id,
            ):
                raise ResourceNotFoundError(
                    "文档不存在、已删除或无权访问",
                    code="DOCUMENT_NOT_FOUND",
                )
            db_session.delete(doc)
            db_session.commit()

    def issue_document_download(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kb_id: uuid.UUID,
        doc_id: uuid.UUID,
        file_directory: FileAssetDirectory,
    ) -> SignedFileDownload:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            self._get_visible_base(db_session, workspace=workspace, kb_id=kb_id)
            doc = db_session.exec(
                select(RuntimeKnowledgeDocument).where(
                    RuntimeKnowledgeDocument.id == doc_id,
                    RuntimeKnowledgeDocument.knowledge_base_id == kb_id,
                )
            ).first()
            if doc is None or not can_read_scoped_resource(
                doc.resource_scope,
                owner_user_id=doc.owner_user_id,
                actor_user_id=workspace.user_id,
            ):
                raise ResourceNotFoundError(
                    "文档不存在、已删除或无权访问",
                    code="DOCUMENT_NOT_FOUND",
                )
            if doc.file_asset_id is None:
                raise AgentScopeValidationError(
                    "该文档为纯文本条目，未关联可下载平台文件",
                    code="NO_LINKED_FILE_ASSET",
                )
            file_id = doc.file_asset_id

        signed = file_directory.issue_signed_download(
            tenant_id=workspace.tenant_id, file_id=file_id
        )
        if signed is None:
            raise ResourceNotFoundError(
                "关联平台文件已删除或不可访问",
                code="FILE_ASSET_NOT_FOUND",
            )
        return signed

    def search_knowledge(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        query: str,
        knowledge_base_id: uuid.UUID | None = None,
        top_k: int = 5,
    ) -> list[KnowledgeSearchHit]:
        cleaned_query = query.strip()
        if not cleaned_query:
            raise AgentScopeValidationError(
                "检索关键词不能为空", code="EMPTY_SEARCH_QUERY"
            )
        bounded_top_k = max(1, min(top_k, 20))
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            base_stmt = select(RuntimeKnowledgeBase).where(
                RuntimeKnowledgeBase.status == "active",
                col(RuntimeKnowledgeBase.native_id).is_(None),
                (RuntimeKnowledgeBase.resource_scope == "workspace")
                | (
                    (RuntimeKnowledgeBase.resource_scope == "personal")
                    & (RuntimeKnowledgeBase.owner_user_id == workspace.user_id)
                ),
            )
            if knowledge_base_id is not None:
                base_stmt = base_stmt.where(
                    RuntimeKnowledgeBase.id == knowledge_base_id
                )
            bases = db_session.exec(base_stmt).all()
            if knowledge_base_id is not None and not bases:
                raise ResourceNotFoundError(
                    "指定知识库不存在或无权访问",
                    code="KNOWLEDGE_BASE_NOT_FOUND",
                )
            base_map = {b.id: b for b in bases}
            if not base_map:
                return []

            docs = db_session.exec(
                select(RuntimeKnowledgeDocument).where(
                    col(RuntimeKnowledgeDocument.knowledge_base_id).in_(
                        list(base_map.keys())
                    ),
                    RuntimeKnowledgeDocument.status == "active",
                    (RuntimeKnowledgeDocument.resource_scope == "workspace")
                    | (
                        (RuntimeKnowledgeDocument.resource_scope == "personal")
                        & (RuntimeKnowledgeDocument.owner_user_id == workspace.user_id)
                    ),
                )
            ).all()

            hits: list[KnowledgeSearchHit] = []
            for doc in docs:
                score, snippet = _score_text_match(
                    cleaned_query, doc.title, doc.content_text
                )
                if score <= 0.0:
                    continue
                kb = base_map[doc.knowledge_base_id]
                scope: ResourceScope = (
                    "workspace" if doc.resource_scope == "workspace" else "personal"
                )
                hits.append(
                    KnowledgeSearchHit(
                        knowledge_base_id=kb.id,
                        knowledge_base_name=kb.name,
                        document_id=doc.id,
                        title=doc.title,
                        scope=scope,
                        file_asset_id=doc.file_asset_id,
                        snippet=snippet,
                        score=score,
                    )
                )
            hits.sort(key=lambda item: item.score, reverse=True)
            return hits[:bounded_top_k]
