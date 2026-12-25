"""Agent definition CRUD routes (/api/v1/ai/agents)."""

from __future__ import annotations

import uuid
from dataclasses import asdict

from fastapi import APIRouter, Depends, Query, Response

from app.modules.agentscope.application.agent_service import AgentService, AgentView
from app.modules.agentscope.domain.agent_config import AgentBehavior, AgentBehaviorPatch
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import (
    AgentCreateRequest,
    AgentListResponse,
    AgentPublic,
    AgentUpdateRequest,
    ScopeLiteral,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/agents",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


def _public(view: AgentView) -> AgentPublic:
    fields = asdict(view)
    fields.pop("behavior")
    return AgentPublic.model_validate({**fields, **view.behavior.model_dump()})


@router.get("", response_model=AgentListResponse)
def list_agents(
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    scope: ScopeLiteral | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
) -> AgentListResponse:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    service = AgentService(runtime=runtime)
    try:
        views = service.list_agents(
            session,
            workspace=workspace,
            scope=scope,
            q=q,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return AgentListResponse(items=[_public(v) for v in views])


@router.post("", status_code=201, response_model=AgentPublic)
async def create_agent(
    body: AgentCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> AgentPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    service = AgentService(runtime=runtime, gateway=gateway)
    try:
        view = await service.create_agent(
            session,
            workspace=workspace,
            name=body.name,
            description=body.description,
            system_prompt=body.system_prompt,
            scope=body.scope,
            default_credential_id=body.default_credential_id,
            default_model=body.default_model,
            rag_binding=body.rag_binding,
            behavior=AgentBehavior.model_validate(
                body.model_dump(include=set(AgentBehavior.model_fields))
            ),
            owner_display_name=owner_name,
            request_id=request_id,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return _public(view)


@router.get("/{agent_id}", response_model=AgentPublic)
def get_agent(
    agent_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> AgentPublic:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    service = AgentService(runtime=runtime)
    try:
        view = service.get_agent(
            session,
            workspace=workspace,
            agent_id=agent_id,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return _public(view)


@router.patch("/{agent_id}", response_model=AgentPublic)
async def update_agent(
    agent_id: uuid.UUID,
    body: AgentUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> AgentPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = AgentService(runtime=runtime, gateway=gateway)
    try:
        view = await service.update_agent(
            session,
            workspace=workspace,
            agent_id=agent_id,
            name=body.name,
            description=body.description,
            system_prompt=body.system_prompt,
            scope=body.scope,
            default_credential_id=body.default_credential_id,
            default_model=body.default_model,
            rag_binding=body.rag_binding,
            fields_set=set(body.model_fields_set),
            behavior=AgentBehaviorPatch.model_validate(
                body.model_dump(include=set(AgentBehaviorPatch.model_fields))
            ),
            request_id=request_id,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return _public(view)


@router.delete("/{agent_id}", status_code=204)
async def delete_agent(
    agent_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = AgentService(runtime=runtime)
    try:
        await service.delete_agent(
            session,
            workspace=workspace,
            agent_id=agent_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204, headers={"X-Request-ID": request_id})
