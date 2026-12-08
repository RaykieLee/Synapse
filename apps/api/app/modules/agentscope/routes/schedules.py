from uuid import UUID, uuid5

from fastapi import APIRouter, Depends, HTTPException, Response

from app.modules.agentscope.application.schedule_schemas import (
    SchedulePage,
    ScheduleView,
    ScheduleWrite,
)
from app.modules.agentscope.infrastructure import repository, schedules
from app.modules.agentscope.routes.workflows import AgentRoute, execute
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    normalize_pagination,
    require_module_access,
    require_workspace_write,
)

router = APIRouter(
    prefix="/ai/schedules",
    tags=["agentscope"],
    route_class=AgentRoute,
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


def _get(
    session: SessionDep,
    workspace: CurrentWorkspace,
    schedule_id: UUID,
    *,
    lock: bool = False,
):
    pair = schedules.get_schedule(session, schedule_id, workspace.user_id, lock=lock)
    if pair is None:
        raise HTTPException(404, "定时任务不存在")
    return pair


@router.get("", response_model=SchedulePage)
def list_schedules(
    session: SessionDep, workspace: CurrentWorkspace, page: int = 1, page_size: int = 20
):
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        items, total = schedules.list_schedules(
            session, workspace.user_id, page, page_size
        )
        return SchedulePage(items=items, total=total)


@router.post("", response_model=ScheduleView, status_code=201, dependencies=[execute])
def create_schedule(
    payload: ScheduleWrite, session: SessionDep, workspace: CurrentWorkspace
):
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        try:
            view = schedules.save_schedule(session, workspace, payload)
        except schedules.ScheduleUnavailable:
            raise HTTPException(404, "流程或个人凭据不可用") from None
        session.commit()
        return view


@router.put("/{schedule_id}", response_model=ScheduleView, dependencies=[execute])
def update_schedule(
    schedule_id: UUID,
    payload: ScheduleWrite,
    session: SessionDep,
    workspace: CurrentWorkspace,
):
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        pair = _get(session, workspace, schedule_id, lock=True)
        try:
            view = schedules.save_schedule(session, workspace, payload, pair)
        except schedules.ScheduleUnavailable:
            raise HTTPException(404, "流程或个人凭据不可用") from None
        session.commit()
        return view


@router.post(
    "/{schedule_id}/runs/{request_id}",
    response_model=ScheduleView,
    status_code=202,
    dependencies=[execute],
)
def run_now(
    schedule_id: UUID,
    request_id: UUID,
    session: SessionDep,
    workspace: CurrentWorkspace,
):
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        row, dispatch = _get(session, workspace, schedule_id, lock=True)
        try:
            schedules.enqueue_scheduled_run(
                session, row, uuid5(row.id, f"manual:{request_id}")
            )
        except schedules.ScheduleUnavailable as exc:
            if str(exc) == "PREVIOUS_RUN_ACTIVE":
                raise HTTPException(409, "上一次运行尚未完成") from None
            raise HTTPException(404, "流程或个人凭据不可用") from None
        view = schedules.schedule_view(row, dispatch)
        session.commit()
        return view


@router.delete("/{schedule_id}", status_code=204, dependencies=[execute])
def delete_schedule(
    schedule_id: UUID, session: SessionDep, workspace: CurrentWorkspace
) -> Response:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        row, _ = _get(session, workspace, schedule_id, lock=True)
        session.delete(row)
        session.commit()
    return Response(status_code=204)
