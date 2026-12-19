"""Personal schedule management and dispatch routes (/api/v1/ai/schedules)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response

from app.modules.agentscope.application.schedule_service import ScheduleService
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.domain.schedule_timing import next_schedule_run
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import (
    ScheduleCreateRequest,
    ScheduleDispatchListResponse,
    ScheduleDispatchPublic,
    ScheduleListResponse,
    SchedulePreviewResponse,
    SchedulePublic,
    ScheduleUpdateRequest,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/schedules",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("", response_model=ScheduleListResponse)
def list_schedules(
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ScheduleListResponse:
    service = ScheduleService()
    try:
        views = service.list_schedules(session, workspace=workspace)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ScheduleListResponse(
        items=[SchedulePublic.model_validate(v, from_attributes=True) for v in views]
    )


@router.get("/preview", response_model=SchedulePreviewResponse)
def preview_schedule(
    _workspace: CurrentWorkspace,
    request_id: RequestIdDep,
    cron_expr: Annotated[str, Query(min_length=1, max_length=120)],
    timezone: Annotated[str, Query(min_length=1, max_length=128)] = "UTC",
) -> SchedulePreviewResponse:
    try:
        next_run = next_schedule_run(
            datetime.now(UTC),
            interval_minutes=60,
            cron_expr=cron_expr,
            timezone=timezone,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SchedulePreviewResponse(next_run_at=next_run)


@router.post("", status_code=201, response_model=SchedulePublic)
async def create_schedule(
    body: ScheduleCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> SchedulePublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    service = ScheduleService()
    try:
        view = await service.create_schedule(
            session,
            workspace=workspace,
            name=body.name,
            description=body.description,
            agent_id=body.agent_id,
            credential_id=body.credential_id,
            model=body.model,
            prompt=body.prompt,
            interval_minutes=body.interval_minutes,
            cron_expr=body.cron_expr,
            timezone=body.timezone,
            session_mode=body.session_mode,
            enabled=body.enabled,
            owner_display_name=owner_name,
            runtime=runtime,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SchedulePublic.model_validate(view, from_attributes=True)


@router.patch("/{schedule_id}", response_model=SchedulePublic)
async def update_schedule(
    schedule_id: uuid.UUID,
    body: ScheduleUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> SchedulePublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ScheduleService()
    try:
        view = await service.update_schedule(
            session,
            workspace=workspace,
            schedule_id=schedule_id,
            name=body.name,
            description=body.description,
            agent_id=body.agent_id,
            credential_id=body.credential_id,
            model=body.model,
            prompt=body.prompt,
            interval_minutes=body.interval_minutes,
            cron_expr=body.cron_expr,
            timezone=body.timezone,
            session_mode=body.session_mode,
            enabled=body.enabled,
            fields_set=set(body.model_fields_set),
            runtime=runtime,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SchedulePublic.model_validate(view, from_attributes=True)


@router.delete("/{schedule_id}", status_code=204)
def delete_schedule(
    schedule_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ScheduleService()
    try:
        service.delete_schedule(session, workspace=workspace, schedule_id=schedule_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


@router.post("/{schedule_id}/run", response_model=ScheduleDispatchPublic)
async def run_schedule_now(
    schedule_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> ScheduleDispatchPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ScheduleService()
    try:
        view = await service.run_now(
            session,
            workspace=workspace,
            schedule_id=schedule_id,
            request_id=request_id,
            runtime=runtime,
            gateway=gateway,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ScheduleDispatchPublic.model_validate(view, from_attributes=True)


@router.get("/{schedule_id}/dispatches", response_model=ScheduleDispatchListResponse)
@router.get("/{schedule_id}/runs", response_model=ScheduleDispatchListResponse)
def list_schedule_dispatches(
    schedule_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ScheduleDispatchListResponse:
    service = ScheduleService()
    try:
        items = service.list_dispatches(
            session, workspace=workspace, schedule_id=schedule_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ScheduleDispatchListResponse(
        schedule_id=schedule_id,
        items=[
            ScheduleDispatchPublic.model_validate(item, from_attributes=True)
            for item in items
        ],
    )
