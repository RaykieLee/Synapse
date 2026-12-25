"""SSRF-guarded MCP endpoints and reusable Skill routes (/api/v1/ai/resources)."""

from __future__ import annotations

import uuid
from dataclasses import replace

from fastapi import APIRouter, Depends, Query, Response

from app.modules.agentscope.application.resource_service import ResourceService
from app.modules.agentscope.application.workspace_assembly import scoped, sync_registry
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    RuntimePortDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import (
    ManagedResourceCreateRequest,
    ManagedResourceKindLiteral,
    ManagedResourceListResponse,
    ManagedResourcePublic,
    ManagedResourceUpdateRequest,
    ScopeLiteral,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/resources",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("/{kind}", response_model=ManagedResourceListResponse)
def list_managed_resources(
    kind: ManagedResourceKindLiteral,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    scope: ScopeLiteral | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
) -> ManagedResourceListResponse:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    service = ResourceService()
    try:
        views = service.list_resources(
            session,
            workspace=workspace,
            kind=kind,
            scope=scope,
            q=q,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ManagedResourceListResponse(
        items=[
            ManagedResourcePublic.model_validate(v, from_attributes=True) for v in views
        ]
    )


@router.post("/{kind}", status_code=201, response_model=ManagedResourcePublic)
async def create_managed_resource(
    kind: ManagedResourceKindLiteral,
    body: ManagedResourceCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    request_id: RequestIdDep,
    runtime: RuntimePortDep,
) -> ManagedResourcePublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    service = ResourceService()
    try:
        view = service.create_resource(
            session,
            workspace=workspace,
            kind=kind,
            name=body.name,
            description=body.description,
            scope=body.scope,
            owner_display_name=owner_name,
            transport=body.transport,
            url=body.url,
            command=body.command,
            args=body.args,
            auth_header=body.auth_header,
            instructions=body.instructions,
            has_configure=True,
            is_workspace_writable=True,
        )
        view = await _sync_view(session, workspace, request_id, runtime, view)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ManagedResourcePublic.model_validate(view, from_attributes=True)


@router.patch("/{kind}/{resource_id}", response_model=ManagedResourcePublic)
async def update_managed_resource(
    kind: ManagedResourceKindLiteral,
    resource_id: uuid.UUID,
    body: ManagedResourceUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    runtime: RuntimePortDep,
) -> ManagedResourcePublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = ResourceService()
    try:
        view = service.update_resource(
            session,
            workspace=workspace,
            kind=kind,
            resource_id=resource_id,
            name=body.name,
            description=body.description,
            scope=body.scope,
            transport=body.transport,
            url=body.url,
            command=body.command,
            args=body.args,
            auth_header=body.auth_header,
            clear_auth_header=body.clear_auth_header,
            instructions=body.instructions,
            enabled=body.enabled,
            has_configure=True,
            is_workspace_writable=True,
        )
        view = await _sync_view(session, workspace, request_id, runtime, view)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ManagedResourcePublic.model_validate(view, from_attributes=True)


@router.delete("/{kind}/{resource_id}", status_code=204)
async def delete_managed_resource(
    kind: ManagedResourceKindLiteral,
    resource_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    runtime: RuntimePortDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = ResourceService()
    try:
        service.delete_resource(
            session,
            workspace=workspace,
            kind=kind,
            resource_id=resource_id,
        )
        await sync_registry(session, workspace, request_id, runtime)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


async def _sync_view(session, workspace, request_id, runtime, view):
    await sync_registry(session, workspace, request_id, runtime)
    with scoped(session, workspace):
        row = ResourceService()._get_visible_record(
            session, workspace=workspace, kind=view.kind, resource_id=view.id
        )
        return replace(view, mount_state=row.config_json.get("mount_state", "pending"))
