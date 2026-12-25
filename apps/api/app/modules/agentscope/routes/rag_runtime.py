"""Signed data-plane callbacks and private per-session RAG overrides."""

import hmac
import os
import time
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlmodel import col, select

from app.modules.agentscope.application.native_knowledge import (
    authorize_binding,
    embedding_credential,
    issue_embedding_token,
    kb_query,
    uow,
    visible_base,
)
from app.modules.agentscope.application.runtime_port import RuntimeRequestContext
from app.modules.agentscope.domain.native_rag import RagBinding
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    actor_owner_id,
    can_read_scoped_resource,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeKnowledgeBase,
    RuntimeResource,
)
from app.modules.agentscope.infrastructure.runtime.signature import build_signed_headers
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceContext,
    require_module_access,
    workspace_actor_has_module_access,
)

internal_router = APIRouter(
    prefix="/ai/internal/rag", tags=["agentscope"], include_in_schema=False
)
session_router = APIRouter(
    prefix="/ai/sessions",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


class EmbeddingAccess(BaseModel):
    knowledge_base_id: UUID
    model: str = Field(min_length=1, max_length=160)


class BindingLookup(BaseModel):
    session_id: str = Field(min_length=1, max_length=128)


class ResolvedKnowledgeRerank(BaseModel):
    knowledge_base_id: UUID
    native_id: str
    rerank_model: str


class ResolvedBinding(BaseModel):
    native_ids: list[str] = Field(default_factory=list)
    automatic: bool = False
    active: bool = False
    rerank_configs: dict[str, ResolvedKnowledgeRerank] = Field(default_factory=dict)


class ExecutionToken(BaseModel):
    execution_token: str


async def signed_context(
    request: Request, session: SessionDep
) -> RuntimeRequestContext:
    secret = os.environ.get("AGENTSCOPE_INTERNAL_TOKEN", "")
    headers = request.headers
    if len(secret) < 32 or not hmac.compare_digest(
        headers.get("authorization", "").encode(), f"Bearer {secret}".encode()
    ):
        raise HTTPException(status_code=401, detail="Invalid data-plane authentication")
    try:
        tenant = UUID(headers["x-synapse-tenant-id"])
        workspace = UUID(headers["x-synapse-workspace-id"])
        actor = UUID(headers["x-synapse-actor-id"])
        timestamp = int(headers["x-synapse-timestamp"])
        request_id = headers["x-synapse-request-id"]
        owner = headers["x-user-id"]
        workspace_owner = workspace_owner_id(tenant, workspace)
    except (KeyError, ValueError) as exc:
        raise HTTPException(
            status_code=403, detail="Invalid data-plane context"
        ) from exc
    if (
        abs(time.time() - timestamp) > 60
        or owner not in {workspace_owner, actor_owner_id(tenant, workspace, actor)}
        or headers.get("x-synapse-workspace-owner-id") != workspace_owner
        or headers.get("x-tenant-id") != str(tenant)
    ):
        raise HTTPException(status_code=403, detail="Invalid data-plane scope")
    expected = build_signed_headers(
        secret=secret,
        method=request.method,
        path=request.url.path,
        query=list(request.query_params.multi_items()),
        body_bytes=await request.body(),
        runtime_owner_id=owner,
        workspace_owner_id=workspace_owner,
        tenant_id=str(tenant),
        workspace_id=str(workspace),
        actor_user_id=str(actor),
        request_id=request_id,
        timestamp=timestamp,
    )["X-Synapse-Signature"]
    if not hmac.compare_digest(
        expected.encode(), headers.get("x-synapse-signature", "").encode()
    ):
        raise HTTPException(status_code=403, detail="Invalid data-plane signature")
    if not workspace_actor_has_module_access(
        session,
        tenant_id=tenant,
        workspace_id=workspace,
        user_id=actor,
        module_code="agentscope",
        permission_code="agent:read",
    ):
        raise HTTPException(status_code=403, detail="Workspace access revoked")
    return RuntimeRequestContext(
        tenant, workspace, actor, owner, workspace_owner, request_id
    )


SignedContext = Annotated[RuntimeRequestContext, Depends(signed_context)]


def _workspace(ctx: RuntimeRequestContext) -> WorkspaceContext:
    # Membership and module access were resolved by signed_context. These
    # callbacks only read scoped rows or request a short-lived execution token.
    return WorkspaceContext(
        tenant_id=ctx.tenant_id,
        workspace_id=ctx.workspace_id,
        user_id=ctx.actor_user_id,
        workspace_slug="",
        workspace_status="active",
        workspace_role="member",
    )


@internal_router.post("/embedding-token", response_model=ExecutionToken)
async def embedding_access(
    body: EmbeddingAccess,
    ctx: SignedContext,
    session: SessionDep,
    gateway: GatewayModelClientDep,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    workspace = _workspace(ctx)
    try:
        with uow(session, workspace):
            kb = visible_base(session, workspace, body.knowledge_base_id)
            if kb.embedding_model != body.model:
                raise HTTPException(
                    status_code=403, detail="Knowledge base model binding mismatch"
                )
            credential = embedding_credential(
                session, workspace, kb.embedding_credential_id, kb.resource_scope
            )
        session.close()
        token = await issue_embedding_token(
            gateway, workspace, credential, ctx.request_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=ctx.request_id)
    return ExecutionToken(execution_token=token.execution_token)


@internal_router.post("/rerank-token", response_model=ExecutionToken)
async def rerank_access(
    body: EmbeddingAccess,
    ctx: SignedContext,
    session: SessionDep,
    gateway: GatewayModelClientDep,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    workspace = _workspace(ctx)
    try:
        with uow(session, workspace):
            kb = visible_base(session, workspace, body.knowledge_base_id)
            if kb.rerank_credential_id is None or kb.rerank_model != body.model:
                raise HTTPException(
                    status_code=403,
                    detail="Knowledge base rerank model binding mismatch",
                )
            credential = embedding_credential(
                session, workspace, kb.rerank_credential_id, kb.resource_scope
            )
        session.close()
        token = await issue_embedding_token(
            gateway, workspace, credential, ctx.request_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=ctx.request_id)
    return ExecutionToken(execution_token=token.execution_token)


@internal_router.post("/visible", response_model=ResolvedBinding)
def visible_native_knowledge(ctx: SignedContext, session: SessionDep):
    with uow(session, _workspace(ctx)):
        rows = session.exec(
            kb_query(ctx.tenant_id, ctx.workspace_id, ctx.actor_user_id)
        ).all()
        return ResolvedBinding(
            native_ids=[row.native_id for row in rows if row.native_id]
        )


@internal_router.post("/bindings", response_model=ResolvedBinding)
def chat_knowledge(body: BindingLookup, ctx: SignedContext, session: SessionDep):
    if ctx.runtime_owner_id != actor_owner_id(
        ctx.tenant_id, ctx.workspace_id, ctx.actor_user_id
    ):
        raise HTTPException(
            status_code=403, detail="Chat requires a private runtime session"
        )
    with uow(session, _workspace(ctx)):
        runtime_session = session.exec(
            select(RuntimeResource).where(
                RuntimeResource.resource_type == "session",
                RuntimeResource.owner_user_id == ctx.actor_user_id,
                RuntimeResource.runtime_resource_id == body.session_id,
                RuntimeResource.runtime_owner_id == ctx.runtime_owner_id,
            )
        ).first()
        if runtime_session is None:
            return ResolvedBinding()
        cfg = runtime_session.config_json
        agent_id = cfg.get("agent_id")
        if not agent_id:
            return ResolvedBinding()
        agent = session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == UUID(agent_id),
                RuntimeResource.resource_type == "agent",
                RuntimeResource.status == "active",
            )
        ).first()
        if agent is None or not can_read_scoped_resource(
            agent.resource_scope,
            owner_user_id=agent.owner_user_id,
            actor_user_id=ctx.actor_user_id,
        ):
            return ResolvedBinding()
        overridden = "rag_override" in cfg
        binding = RagBinding.model_validate(
            cfg["rag_override"]
            if overridden
            else agent.config_json.get("rag_binding") or {}
        )
        if not binding.knowledge_base_ids:
            return ResolvedBinding()
        query = kb_query(ctx.tenant_id, ctx.workspace_id, ctx.actor_user_id).where(
            col(RuntimeKnowledgeBase.id).in_(binding.knowledge_base_ids)
        )
        if not overridden and agent.resource_scope == "workspace":
            query = query.where(RuntimeKnowledgeBase.resource_scope == "workspace")
        rows = {row.id: row for row in session.exec(query)}
        native_ids: list[str] = []
        rerank_configs: dict[str, ResolvedKnowledgeRerank] = {}
        for kb_id in dict.fromkeys(binding.knowledge_base_ids):
            row = rows.get(kb_id)
            if row is None or not row.native_id:
                continue
            native_ids.append(row.native_id)
            if row.rerank_credential_id is not None and row.rerank_model:
                rerank_configs[row.native_id] = ResolvedKnowledgeRerank(
                    knowledge_base_id=row.id,
                    native_id=row.native_id,
                    rerank_model=row.rerank_model,
                )
        return ResolvedBinding(
            native_ids=native_ids,
            automatic=binding.automatic,
            active=binding.active,
            rerank_configs=rerank_configs,
        )


def _private_session(session, workspace, session_id):
    row = session.exec(
        select(RuntimeResource).where(
            RuntimeResource.id == session_id,
            RuntimeResource.resource_type == "session",
            RuntimeResource.resource_scope == "personal",
            RuntimeResource.owner_user_id == workspace.user_id,
        )
    ).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found")
    return row


@session_router.get("/{session_id}/knowledge", response_model=RagBinding | None)
def read_session_rag_override(
    session_id: UUID, workspace: CurrentWorkspace, session: SessionDep
):
    with uow(session, workspace):
        return _private_session(session, workspace, session_id).config_json.get(
            "rag_override"
        )


@session_router.put("/{session_id}/knowledge", response_model=RagBinding | None)
def update_session_rag_override(
    session_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    body: Annotated[RagBinding | None, Body()] = None,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    try:
        with uow(session, workspace):
            row = _private_session(session, workspace, session_id)
            cfg = dict(row.config_json)
            if body is None:
                cfg.pop("rag_override", None)
            else:
                authorize_binding(session, workspace, body, shared_agent=False)
                cfg["rag_override"] = body.model_dump(mode="json")
            row.config_json = cfg
            session.add(row)
            session.commit()
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return body
