import asyncio
from collections.abc import AsyncIterator
from time import monotonic
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import StreamingResponse
from fastapi.routing import APIRoute
from sqlmodel import Session

from app.core.clock import get_datetime_utc
from app.core.database import engine
from app.modules.agentscope.application.run_state import RunOutcome
from app.modules.agentscope.application.schemas import (
    RunConfirm,
    RunEventView,
    RunPage,
    RunStart,
    RunView,
    WorkflowPage,
    WorkflowView,
    WorkflowWrite,
)
from app.modules.agentscope.domain.workflows import (
    FINAL_STATUSES,
    IDLE_STATUSES,
    WorkflowKind,
)
from app.modules.agentscope.infrastructure import credentials, repository, resources
from app.modules.agentscope.infrastructure.models import AgentRun, WorkflowDefinition
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceContext,
    normalize_pagination,
    require_module_access,
    require_workspace_write,
    workspace_actor_has_module_access,
)


class AgentRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise RequestValidationError(
                    [
                        {
                            "loc": error["loc"],
                            "type": error["type"],
                            "msg": error["msg"],
                        }
                        for error in exc.errors()
                    ]
                ) from None

        return handle


router = APIRouter(
    prefix="/ai",
    tags=["agentscope"],
    route_class=AgentRoute,
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)
configure = Depends(require_module_access("agentscope", "agent:configure"))
execute = Depends(require_module_access("agentscope", "agent:execute"))


def _view(row: WorkflowDefinition) -> WorkflowView:
    return WorkflowView(
        **row.specification, id=row.id, owner_id=row.owner_id, updated_at=row.updated_at
    )


def _definition_or_404(
    session: Session, definition_id: UUID, *, lock: bool = False
) -> WorkflowDefinition:
    row = repository.get_definition(session, definition_id, lock=lock)
    if row is None:
        raise HTTPException(404, "Workflow not found")
    return row


def _run_or_404(
    session: Session, run_id: UUID, user_id: UUID, *, lock: bool = False
) -> AgentRun:
    row = repository.get_run(session, run_id, user_id, lock=lock)
    if row is None:
        raise HTTPException(404, "Agent run not found")
    return row


def _require_definition_write(
    context: WorkspaceContext, row: WorkflowDefinition
) -> None:
    if row.owner_id != context.user_id and context.workspace_role not in {
        "owner",
        "admin",
    }:
        raise HTTPException(
            403, "Only the author or workspace administrators may edit this workflow"
        )


@router.get("/workflows", response_model=WorkflowPage)
def list_workflows(
    session: SessionDep,
    workspace: CurrentWorkspace,
    page: int = 1,
    page_size: int = 20,
    kind: WorkflowKind | None = None,
) -> WorkflowPage:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        rows, total = repository.list_definitions(session, page, page_size, kind=kind)
        return WorkflowPage(items=[_view(row) for row in rows], total=total)


@router.post(
    "/workflows", response_model=WorkflowView, status_code=201, dependencies=[configure]
)
def create_workflow(
    payload: WorkflowWrite, session: SessionDep, workspace: CurrentWorkspace
) -> WorkflowView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        row = repository.save_definition(session, workspace, payload)
        view = _view(row)
        session.commit()
        return view


@router.put(
    "/workflows/{definition_id}", response_model=WorkflowView, dependencies=[configure]
)
def update_workflow(
    definition_id: UUID,
    payload: WorkflowWrite,
    session: SessionDep,
    workspace: CurrentWorkspace,
) -> WorkflowView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        row = _definition_or_404(session, definition_id, lock=True)
        _require_definition_write(workspace, row)
        view = _view(repository.save_definition(session, workspace, payload, row))
        session.commit()
        return view


@router.delete("/workflows/{definition_id}", status_code=204, dependencies=[configure])
def delete_workflow(
    definition_id: UUID, session: SessionDep, workspace: CurrentWorkspace
) -> Response:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        row = _definition_or_404(session, definition_id, lock=True)
        _require_definition_write(workspace, row)
        session.delete(row)
        session.commit()
    return Response(status_code=204)


@router.get("/runs", response_model=RunPage)
def list_runs(
    session: SessionDep,
    workspace: CurrentWorkspace,
    page: int = 1,
    page_size: int = 20,
    kind: WorkflowKind | None = None,
) -> RunPage:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        rows, total = repository.list_runs(
            session, workspace.user_id, page, page_size, kind=kind
        )
        return RunPage(items=[RunView.model_validate(row) for row in rows], total=total)


@router.post("/runs", response_model=RunView, status_code=202, dependencies=[execute])
def start_run(
    payload: RunStart, session: SessionDep, workspace: CurrentWorkspace
) -> RunView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        row = repository.find_request(session, workspace.user_id, payload.request_id)
        if row is None:
            definition = _definition_or_404(session, payload.definition_id)
            key = credentials.encrypted_key(session, workspace.user_id, payload)
            if key is None:
                raise HTTPException(404, "Credential not found")
            try:
                row = repository.create_run(
                    session,
                    workspace.user_id,
                    definition,
                    payload,
                    gateway_key_encrypted=key,
                )
            except resources.ResourceUnavailable:
                raise HTTPException(404, "选中的资源不可用") from None
        if (
            row.conversation_id is not None
            or row.definition_id != payload.definition_id
            or row.message != payload.message
        ):
            raise HTTPException(409, "Request ID is already bound to another run")
        view = RunView.model_validate(row)
        session.commit()
        return view


@router.get("/runs/{run_id}", response_model=RunView)
def get_run(run_id: UUID, session: SessionDep, workspace: CurrentWorkspace) -> RunView:
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        return RunView.model_validate(_run_or_404(session, run_id, workspace.user_id))


@router.post(
    "/runs/{run_id}/confirm",
    response_model=RunView,
    status_code=202,
    dependencies=[execute],
)
def confirm_run(
    run_id: UUID, payload: RunConfirm, session: SessionDep, workspace: CurrentWorkspace
) -> RunView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        run = _run_or_404(session, run_id, workspace.user_id, lock=True)
        confirmation = next(
            (entry for entry in run.pending if entry["reply_id"] == payload.reply_id),
            None,
        )
        if run.status != "awaiting" or confirmation is None:
            raise HTTPException(409, "This confirmation is no longer pending")
        if set(payload.decisions) != {call["id"] for call in confirmation["calls"]}:
            raise HTTPException(422, "Answer each tool call in this confirmation")
        key = credentials.encrypted_key(session, workspace.user_id, payload)
        if key is None:
            raise HTTPException(404, "Credential not found")
        run.status = "queued"
        run.response = payload.model_dump(
            mode="json", include={"reply_id", "decisions"}
        )
        run.gateway_key_encrypted = key
        run.updated_at = get_datetime_utc()
        repository.enqueue(session, run)
        view = RunView.model_validate(run)
        session.commit()
        return view


@router.post("/runs/{run_id}/cancel", response_model=RunView, dependencies=[execute])
def cancel_run(
    run_id: UUID, session: SessionDep, workspace: CurrentWorkspace
) -> RunView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        run = _run_or_404(session, run_id, workspace.user_id, lock=True)
        if run.status not in FINAL_STATUSES:
            repository.settle(session, run, RunOutcome("cancelled"))
        view = RunView.model_validate(run)
        session.commit()
        return view


def _event_batch(
    workspace: WorkspaceContext, run_id: UUID, cursor: int
) -> tuple[list[RunEventView], bool]:
    with (
        Session(engine) as session,
        repository.scope(session, workspace.tenant_id, workspace.workspace_id),
    ):
        if not workspace_actor_has_module_access(
            session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            user_id=workspace.user_id,
            module_code="agentscope",
            permission_code="agent:read",
        ):
            return [], True
        row = repository.get_run(session, run_id, workspace.user_id)
        if row is None:
            return [], True
        events = [
            RunEventView.model_validate(event)
            for event in repository.read_events(session, run_id, cursor)
        ]
        return events, row.status in IDLE_STATUSES


@router.get("/runs/{run_id}/events", response_class=StreamingResponse)
def stream_events(
    run_id: UUID,
    session: SessionDep,
    workspace: CurrentWorkspace,
    after: Annotated[int, Query(ge=0)] = 0,
    last_event_id: Annotated[int | None, Header(ge=0)] = None,
) -> StreamingResponse:
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        _run_or_404(session, run_id, workspace.user_id)
    session.rollback()

    async def stream() -> AsyncIterator[str]:
        cursor = max(after, last_event_id or 0)
        expires = monotonic() + 15
        yield ": connected\n\n"
        while monotonic() < expires:
            events, idle = await asyncio.to_thread(
                _event_batch, workspace, run_id, cursor
            )
            for event in events:
                cursor = event.sequence
                yield f"id: {cursor}\ndata: {event.model_dump_json()}\n\n"
            if idle and len(events) < 100:
                return
            if len(events) < 100:
                await asyncio.sleep(0.6)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
        },
    )
