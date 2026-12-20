"""REST API routes for Standard Operating Procedures (/api/v1/ai/sops)."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response

from app.modules.agentscope.application import sop_service
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.domain.sop_contracts import (
    ScopeLiteral,
    SOPCreateRequest,
    SOPListResponse,
    SOPPublic,
    SOPRunCreateRequest,
    SOPRunListResponse,
    SOPRunPublic,
    SOPSchemaResponse,
    SOPUpdateRequest,
    SOPVerdictRequest,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/sops",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("/schema", response_model=SOPSchemaResponse)
def get_sop_schema() -> SOPSchemaResponse:
    return SOPSchemaResponse(json_schema=SOPCreateRequest.model_json_schema())


@router.get("", response_model=SOPListResponse)
def list_sops(
    workspace: CurrentWorkspace,
    session: SessionDep,
    scope: ScopeLiteral | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
) -> SOPListResponse:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    items = sop_service.list_sops(
        session,
        workspace=workspace,
        scope=scope,
        q=q,
        has_configure=has_configure,
        is_workspace_writable=is_writable,
    )
    return SOPListResponse(items=items)


@router.post("", status_code=201, response_model=SOPPublic)
def create_sop(
    body: SOPCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    request_id: RequestIdDep,
) -> SOPPublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    try:
        return sop_service.create_sop(
            session,
            workspace=workspace,
            body=body,
            owner_display_name=owner_name,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.get("/runs/{run_id}", response_model=SOPRunPublic)
def get_run(
    run_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> SOPRunPublic:
    try:
        return sop_service.get_run(session, workspace=workspace, run_id=run_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post("/runs/{run_id}/verdict", response_model=SOPRunPublic)
def submit_verdict(
    run_id: uuid.UUID,
    body: SOPVerdictRequest,
    background: BackgroundTasks,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> SOPRunPublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    bind = session.get_bind()
    try:
        run, should_resume, feedback = sop_service.apply_human_verdict(
            session, workspace=workspace, run_id=run_id, body=body
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    if should_resume:
        background.add_task(
            sop_service.advance_sop_run,
            bind,
            workspace,
            run.id,
            runtime,
            gateway,
            request_id,
            retry_feedback=feedback,
        )
    return run


@router.post("/runs/{run_id}/cancel", response_model=SOPRunPublic)
def cancel_run(
    run_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> SOPRunPublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    try:
        return sop_service.cancel_run(session, workspace=workspace, run_id=run_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.delete("/runs/{run_id}", status_code=204)
def delete_run(
    run_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    try:
        sop_service.delete_run(session, workspace=workspace, run_id=run_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


@router.get("/{sop_id}", response_model=SOPPublic)
def get_sop(
    sop_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> SOPPublic:
    has_configure, is_writable = check_workspace_configure(session, workspace)
    try:
        return sop_service.get_sop(
            session,
            workspace=workspace,
            sop_id=sop_id,
            has_configure=has_configure,
            is_workspace_writable=is_writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.patch("/{sop_id}", response_model=SOPPublic)
def update_sop(
    sop_id: uuid.UUID,
    body: SOPUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> SOPPublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    try:
        return sop_service.update_sop(
            session,
            workspace=workspace,
            sop_id=sop_id,
            body=body,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.delete("/{sop_id}", status_code=204)
def delete_sop(
    sop_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    try:
        sop_service.delete_sop(
            session,
            workspace=workspace,
            sop_id=sop_id,
            has_configure=True,
            is_workspace_writable=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


@router.get("/{sop_id}/runs", response_model=SOPRunListResponse)
def list_sop_runs(
    sop_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> SOPRunListResponse:
    try:
        return SOPRunListResponse(
            items=sop_service.list_runs(session, workspace=workspace, sop_id=sop_id)
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post("/{sop_id}/runs", status_code=201, response_model=SOPRunPublic)
def start_sop_run(
    sop_id: uuid.UUID,
    body: SOPRunCreateRequest,
    background: BackgroundTasks,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> SOPRunPublic:
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    bind = session.get_bind()
    try:
        run, _ = sop_service.create_run(
            session,
            workspace=workspace,
            sop_id=sop_id,
            body=body,
            owner_display_name=owner_name,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    background.add_task(
        sop_service.advance_sop_run,
        bind,
        workspace,
        run.id,
        runtime,
        gateway,
        request_id,
    )
    return run
