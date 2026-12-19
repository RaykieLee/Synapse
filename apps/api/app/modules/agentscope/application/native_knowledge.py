"""Keep RAG ownership in Synapse and indexing state in the native data plane."""

import asyncio
import logging
from datetime import UTC, datetime
from uuid import UUID

import httpx
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.modules.agentscope.application.credential_service import (
    decode_bound_gateway_key,
    is_workspace_route_credential,
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.application.runtime_port import (
    GatewayModelClient,
    RuntimeRequestContext,
)
from app.modules.agentscope.domain.native_rag import (
    NativeBasePublic,
    NativeBaseStats,
    RagBinding,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
    PermissionDeniedError,
    ResourceConflictError,
    ResourceNotFoundError,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeKnowledgeBase,
)
from app.modules.gateway.public_api.execution_tokens import gateway_base_url
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork

logger = logging.getLogger(__name__)


def kb_query(tenant_id: UUID, workspace_id: UUID, actor: UUID):
    return select(RuntimeKnowledgeBase).where(
        RuntimeKnowledgeBase.tenant_id == tenant_id,
        RuntimeKnowledgeBase.workspace_id == workspace_id,
        RuntimeKnowledgeBase.status == "active",
        col(RuntimeKnowledgeBase.native_id).is_not(None),
        (
            (RuntimeKnowledgeBase.resource_scope == "workspace")
            | (
                (RuntimeKnowledgeBase.resource_scope == "personal")
                & (RuntimeKnowledgeBase.owner_user_id == actor)
            )
        ),
    )


def authorize_binding(
    session: Session,
    workspace: WorkspaceContext,
    binding: RagBinding,
    *,
    shared_agent: bool,
) -> None:
    ids = set(binding.knowledge_base_ids)
    if not ids:
        return
    query = kb_query(
        workspace.tenant_id, workspace.workspace_id, workspace.user_id
    ).where(col(RuntimeKnowledgeBase.id).in_(ids))
    if shared_agent:
        query = query.where(RuntimeKnowledgeBase.resource_scope == "workspace")
    if {row.id for row in session.exec(query)} != ids:
        raise AgentScopeValidationError(
            "知识库不可见，或私有知识库不能绑定到共享智能体",
            code="KNOWLEDGE_BINDING_FORBIDDEN",
        )


def uow(session: Session, workspace: WorkspaceContext) -> WorkspaceUnitOfWork:
    return WorkspaceUnitOfWork(
        session=session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    )


def visible_base(
    session: Session,
    workspace: WorkspaceContext,
    kb_id: UUID,
    *,
    write: bool = False,
    lock: bool = False,
) -> RuntimeKnowledgeBase:
    query = kb_query(
        workspace.tenant_id, workspace.workspace_id, workspace.user_id
    ).where(RuntimeKnowledgeBase.id == kb_id)
    result = session.exec(query.with_for_update() if lock else query).first()
    if result is None:
        raise ResourceNotFoundError(
            "知识库不存在或当前账号无权访问", code="KNOWLEDGE_BASE_NOT_FOUND"
        )
    if write and workspace.user_id != result.owner_user_id:
        raise PermissionDeniedError("该知识库由其他工作区成员共享，当前账号只能读取")
    return result


def runtime_context(
    workspace: WorkspaceContext, request_id: str
) -> RuntimeRequestContext:
    owner = workspace_owner_id(workspace.tenant_id, workspace.workspace_id)
    return RuntimeRequestContext(
        workspace.tenant_id,
        workspace.workspace_id,
        workspace.user_id,
        owner,
        owner,
        request_id,
    )


def embedding_credential(
    session: Session, workspace: WorkspaceContext, credential_id: UUID, scope: str
) -> RuntimeCredential:
    credential = resolve_visible_credential_in_uow(
        session, workspace=workspace, credential_id=credential_id
    )
    if scope == "workspace" and credential.scope != "workspace":
        raise AgentScopeValidationError(
            "共享知识库须使用工作区共享的模型凭据",
            code="WORKSPACE_KB_PERSONAL_CREDENTIAL_FORBIDDEN",
        )
    return credential


async def issue_embedding_token(
    gateway: GatewayModelClient,
    workspace: WorkspaceContext,
    credential: RuntimeCredential,
    request_id: str,
):
    scope = {
        "tenant_id": workspace.tenant_id,
        "workspace_id": workspace.workspace_id,
        "actor_user_id": workspace.user_id,
        "request_id": request_id,
        "ttl_seconds": 120,
    }
    if is_workspace_route_credential(credential):
        return await gateway.issue_workspace_route_execution_token(**scope)
    return await gateway.issue_execution_token(
        api_key=decode_bound_gateway_key(credential), **scope
    )


async def probe_embedding(
    gateway: GatewayModelClient,
    workspace: WorkspaceContext,
    credential: RuntimeCredential,
    model: str,
    request_id: str,
) -> int:
    token = await issue_embedding_token(gateway, workspace, credential, request_id)
    try:
        async with httpx.AsyncClient(timeout=30, trust_env=False) as client:
            response = await client.post(
                gateway_base_url() + "/v1/embeddings",
                headers={
                    "Authorization": "Bearer " + token.execution_token,
                    "X-Request-ID": request_id,
                },
                json={"model": model, "input": ["Synapse embedding dimension probe"]},
            )
        response.raise_for_status()
        vector = response.json()["data"][0]["embedding"]
        if not isinstance(vector, list) or not 1 <= len(vector) <= 65536:
            raise ValueError("Invalid embedding vector")
        return len(vector)
    except (httpx.HTTPError, TypeError, KeyError, IndexError, ValueError) as exc:
        raise AgentScopeValidationError(
            "网关未能为所选模型生成 Embedding，请检查凭据及模型路由",
            code="EMBEDDING_MODEL_UNAVAILABLE",
        ) from exc


def base_projection(
    row: RuntimeKnowledgeBase,
    workspace: WorkspaceContext,
    writable: bool,
    stats: NativeBaseStats | None,
) -> NativeBasePublic:
    return NativeBasePublic.model_validate(
        {
            "id": row.id,
            "name": row.name,
            "description": row.description,
            "scope": row.resource_scope,
            "owner_display_name": row.owner_display_name,
            "embedding_credential_id": row.embedding_credential_id,
            "embedding_model": row.embedding_model,
            "embedding_dimensions": row.embedding_dimensions,
            "chunk_size": row.chunk_size,
            "chunk_overlap": row.chunk_overlap,
            "can_edit": writable and row.owner_user_id == workspace.user_id,
            "stats": stats,
            "updated_at": row.updated_at,
        }
    )


class NativeKnowledgeService:
    def __init__(self, runtime):
        self.runtime = runtime

    async def stats(self, context, native_id: str) -> NativeBaseStats | None:
        try:
            result = await self.runtime.stats(context, native_id)
        except AgentScopeError:
            return None
        if not result:
            return None
        counts = result.get("status_counts") or {}
        return NativeBaseStats(
            document_count=result.get("document_count", 0),
            chunk_count=result.get("chunk_count", 0),
            pending=counts.get("pending", 0),
            ready=counts.get("ready", 0),
            failed=counts.get("error", 0),
            indexing=sum(
                counts.get(stage, 0) for stage in ("parsing", "chunking", "indexing")
            ),
        )

    async def list(
        self, session, workspace, context, *, scope, page, page_size, writable
    ):
        with uow(session, workspace):
            query = kb_query(
                workspace.tenant_id, workspace.workspace_id, workspace.user_id
            )
            if scope == "personal":
                query = query.where(
                    RuntimeKnowledgeBase.owner_user_id == workspace.user_id
                )
            elif scope == "workspace":
                query = query.where(RuntimeKnowledgeBase.resource_scope == "workspace")
            count = session.exec(
                select(func.count()).select_from(query.subquery())
            ).one()
            records = session.exec(
                query.order_by(
                    col(RuntimeKnowledgeBase.updated_at).desc(),
                    col(RuntimeKnowledgeBase.id),
                )
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
            views = [base_projection(row, workspace, writable, None) for row in records]
            ids = [row.native_id for row in records]
        session.close()
        stats = await asyncio.gather(
            *(self.stats(context, runtime_id) for runtime_id in ids)
        )
        return [
            view.model_copy(update={"stats": state})
            for view, state in zip(views, stats, strict=True)
        ], count

    async def create(self, session, workspace, context, *, body, owner_name, gateway):
        with uow(session, workspace):
            credential = embedding_credential(
                session, workspace, body.embedding_credential_id, body.scope
            )
        session.close()
        dimensions = await probe_embedding(
            gateway, workspace, credential, body.embedding_model, context.request_id
        )
        record = RuntimeKnowledgeBase(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_user_id=workspace.user_id,
            owner_display_name=owner_name,
            resource_scope=body.scope,
            name=body.name,
            description=body.description,
            embedding_credential_id=body.embedding_credential_id,
            embedding_model=body.embedding_model,
            embedding_dimensions=dimensions,
            chunk_size=body.chunk_size,
            chunk_overlap=body.chunk_overlap,
        )
        reference = await self.runtime.create_embedding_reference(
            context, record.id, body.name
        )
        native_id = None
        try:
            native_id = await self.runtime.create_base(
                context,
                name=body.name,
                description=body.description,
                credential=reference,
                model=body.embedding_model,
                dimensions=dimensions,
                chunk_size=body.chunk_size,
                overlap=body.chunk_overlap,
            )
            record.native_id, record.native_credential_id = native_id, reference
            with uow(session, workspace):
                session.add(record)
                session.commit()
                session.refresh(record)
                return base_projection(record, workspace, True, NativeBaseStats())
        except Exception as exc:
            session.rollback()
            try:
                if native_id:
                    await self.runtime.delete_base(context, native_id)
                await self.runtime.delete_credential(context, reference)
            except AgentScopeError:
                logger.exception(
                    "Failed to clean up native knowledge provisioning for %s", record.id
                )
            if isinstance(exc, IntegrityError):
                raise ResourceConflictError(
                    "同一归属范围内已存在同名知识库", code="KNOWLEDGE_NAME_CONFLICT"
                ) from exc
            raise

    async def update(self, session, workspace, context, kb_id, body):
        try:
            with uow(session, workspace):
                row = visible_base(session, workspace, kb_id, write=True, lock=True)
                old_name, old_desc = row.name, row.description
                if body.scope is not None and body.scope != row.resource_scope:
                    embedding_credential(
                        session, workspace, row.embedding_credential_id, body.scope
                    )
                    row.resource_scope = body.scope
                if body.name is not None:
                    row.name = body.name
                if body.description is not None:
                    row.description = body.description
                row.updated_at = datetime.now(UTC)
                row.version += 1
                session.add(row)
                session.flush()
                native_id = row.native_id
                if (old_name, old_desc) != (row.name, row.description):
                    await self.runtime.update_base(
                        context, native_id, name=row.name, description=row.description
                    )
                session.commit()
                session.refresh(row)
                view = base_projection(row, workspace, True, None)
        except IntegrityError as exc:
            raise ResourceConflictError(
                "同一归属范围内已存在同名知识库", code="KNOWLEDGE_NAME_CONFLICT"
            ) from exc
        session.close()
        return view.model_copy(update={"stats": await self.stats(context, native_id)})

    async def delete(self, session, workspace, context, kb_id):
        with uow(session, workspace):
            row = visible_base(session, workspace, kb_id, write=True, lock=True)
            await self.runtime.delete_base(context, row.native_id)
            await self.runtime.delete_credential(context, row.native_credential_id)
            session.delete(row)
            session.commit()
