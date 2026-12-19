"""Tenant-scoped observability routes for native AgentScope background tasks."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query

from app.modules.agentscope.application.chat_interactions_service import (
    ChatInteractionsService,
)
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    RuntimePortDep,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.modules.agentscope.routes.schemas import (
    BackgroundTaskListResponse,
    BackgroundTaskPublic,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/background-tasks",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("", response_model=BackgroundTaskListResponse)
async def list_background_tasks(
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    session_id: uuid.UUID | None = Query(default=None),
) -> BackgroundTaskListResponse:
    """List native 2.0.13 background tasks strictly tenant/user scoped.

    AgentScope scopes tasks by the signed ``X-User-ID`` runtime owner, which
    Synapse derives from the authenticated tenant/workspace/actor, so a
    caller can never observe another tenant's tasks. When ``session_id`` is
    supplied it must be a personal session owned by the caller.
    """
    service = ChatInteractionsService(runtime=runtime)
    try:
        tasks = await service.list_background_tasks(
            session,
            workspace=workspace,
            session_id=session_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BackgroundTaskListResponse(
        tasks=[BackgroundTaskPublic.model_validate(task) for task in tasks],
        total=len(tasks),
        request_id=request_id,
    )


@router.get("/{task_id}", response_model=BackgroundTaskPublic)
async def get_background_task(
    task_id: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> BackgroundTaskPublic:
    """Inspect one native background task; upstream returns 404 for foreign tasks."""
    service = ChatInteractionsService(runtime=runtime)
    try:
        task = await service.get_background_task(
            session,
            workspace=workspace,
            task_id=task_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BackgroundTaskPublic.model_validate(task)


@router.post("/{task_id}/cancel", response_model=BackgroundTaskPublic, status_code=202)
async def cancel_background_task(
    task_id: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> BackgroundTaskPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    try:
        task = await ChatInteractionsService(runtime=runtime).get_background_task(
            session,
            workspace=workspace,
            task_id=task_id,
            request_id=request_id,
            cancel=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BackgroundTaskPublic.model_validate(task)
