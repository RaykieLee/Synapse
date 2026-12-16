"""Credential management and real Model Gateway model discovery routes."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Response

from app.modules.agentscope.application.credential_service import CredentialService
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
    CredentialCreateRequest,
    CredentialListResponse,
    CredentialPublic,
    CredentialUpdateRequest,
    GatewayModelPublic,
    GatewayModelsResponse,
    ScopeLiteral,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

credentials_router = APIRouter(
    prefix="/ai/credentials",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)

models_router = APIRouter(
    prefix="/ai/models",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@credentials_router.get("", response_model=CredentialListResponse)
def list_credentials(
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
    scope: ScopeLiteral | None = Query(default=None),
) -> CredentialListResponse:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    service = CredentialService(runtime=runtime, gateway=gateway)
    try:
        views = service.list_credentials(
            session,
            workspace=workspace,
            scope=scope,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return CredentialListResponse(
        items=[CredentialPublic.model_validate(v, from_attributes=True) for v in views]
    )


@credentials_router.post("", status_code=201, response_model=CredentialPublic)
async def create_credential(
    body: CredentialCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> CredentialPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    service = CredentialService(runtime=runtime, gateway=gateway)
    try:
        view = await service.create_credential(
            session,
            workspace=workspace,
            name=body.name,
            scope=body.scope,
            api_key=body.api_key,
            owner_display_name=owner_name,
            request_id=request_id,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return CredentialPublic.model_validate(view, from_attributes=True)


@credentials_router.patch("/{credential_id}", response_model=CredentialPublic)
async def update_credential(
    credential_id: uuid.UUID,
    body: CredentialUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> CredentialPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = CredentialService(runtime=runtime, gateway=gateway)
    try:
        view = await service.update_credential(
            session,
            workspace=workspace,
            credential_id=credential_id,
            name=body.name,
            scope=body.scope,
            api_key=body.api_key,
            request_id=request_id,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return CredentialPublic.model_validate(view, from_attributes=True)


@credentials_router.delete("/{credential_id}", status_code=204)
async def delete_credential(
    credential_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = CredentialService(runtime=runtime, gateway=gateway)
    try:
        await service.delete_credential(
            session,
            workspace=workspace,
            credential_id=credential_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204, headers={"X-Request-ID": request_id})


@models_router.get("", response_model=GatewayModelsResponse)
async def list_gateway_models(
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
    credential_id: uuid.UUID | None = Query(default=None),
) -> GatewayModelsResponse:
    service = CredentialService(runtime=runtime, gateway=gateway)
    try:
        if credential_id is None:
            models = await service.list_route_group_models(
                workspace=workspace,
                request_id=request_id,
            )
            source = "route_group"
        else:
            models = await service.list_models_for_credential(
                session,
                workspace=workspace,
                credential_id=credential_id,
                request_id=request_id,
            )
            source = "credential"
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return GatewayModelsResponse(
        credential_id=credential_id,
        source=source,
        models=[
            GatewayModelPublic(
                id=item.id,
                owned_by=item.owned_by,
                name=item.name,
                description=item.description,
                is_route_group=item.is_route_group,
                strategy=item.strategy,
                member_count=item.member_count,
            )
            for item in models
        ],
    )
