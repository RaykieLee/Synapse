from datetime import timedelta
from uuid import UUID, uuid4

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, func, select

from app.core.clock import get_datetime_utc
from app.core.database import engine
from app.modules.agentscope.application.run_state import RunOutcome
from app.modules.agentscope.application.schemas import RunStart, WorkflowWrite
from app.modules.agentscope.domain.workflows import FINAL_STATUSES
from app.modules.agentscope.infrastructure.models import (
    AgentRun,
    AgentRunEvent,
    RunDispatch,
    WorkflowDefinition,
)
from app.modules.agentscope.infrastructure.secrets import encrypt_run_key
from app.platform.web_api import (
    WorkspaceContext,
    WorkspaceUnitOfWork,
    workspace_actor_has_module_access,
)

LEASE_DURATION = timedelta(seconds=30)


def scope(session: Session, tenant_id: UUID, workspace_id: UUID) -> WorkspaceUnitOfWork:
    return WorkspaceUnitOfWork(session, tenant_id, workspace_id, forbid_bulk_dml=True)


def list_definitions(
    session: Session, page: int, page_size: int
) -> tuple[list[WorkflowDefinition], int]:
    statement = select(WorkflowDefinition).order_by(
        col(WorkflowDefinition.updated_at).desc(), col(WorkflowDefinition.id).desc()
    )
    rows = session.exec(statement.offset((page - 1) * page_size).limit(page_size)).all()
    total = session.exec(select(func.count()).select_from(WorkflowDefinition)).one()
    return list(rows), total


def get_definition(
    session: Session, definition_id: UUID, *, lock: bool = False
) -> WorkflowDefinition | None:
    statement = select(WorkflowDefinition).where(WorkflowDefinition.id == definition_id)
    return session.exec(statement.with_for_update() if lock else statement).first()


def save_definition(
    session: Session,
    context: WorkspaceContext,
    payload: WorkflowWrite,
    existing: WorkflowDefinition | None = None,
) -> WorkflowDefinition:
    specification = payload.model_dump(mode="json")
    row = existing or WorkflowDefinition(
        tenant_id=context.tenant_id,
        workspace_id=context.workspace_id,
        owner_id=context.user_id,
        specification=specification,
    )
    row.specification = specification
    row.updated_at = get_datetime_utc()
    session.add(row)
    return row


def list_runs(
    session: Session, owner_id: UUID, page: int, page_size: int
) -> tuple[list[AgentRun], int]:
    condition = AgentRun.owner_id == owner_id
    statement = (
        select(AgentRun)
        .where(condition)
        .order_by(col(AgentRun.created_at).desc(), col(AgentRun.id).desc())
    )
    rows = session.exec(statement.offset((page - 1) * page_size).limit(page_size)).all()
    total = session.exec(
        select(func.count()).select_from(AgentRun).where(condition)
    ).one()
    return list(rows), total


def get_run(
    session: Session, run_id: UUID, owner_id: UUID, *, lock: bool = False
) -> AgentRun | None:
    statement = select(AgentRun).where(
        AgentRun.id == run_id, AgentRun.owner_id == owner_id
    )
    return session.exec(statement.with_for_update() if lock else statement).first()


def append_event(session: Session, run: AgentRun, kind: str, data: dict) -> None:
    run.event_sequence += 1
    session.add(
        AgentRunEvent(
            run_id=run.id,
            tenant_id=run.tenant_id,
            workspace_id=run.workspace_id,
            sequence=run.event_sequence,
            kind=kind,
            data=data,
        )
    )


def read_events(session: Session, run_id: UUID, after: int) -> list[AgentRunEvent]:
    return list(
        session.exec(
            select(AgentRunEvent)
            .where(AgentRunEvent.run_id == run_id, AgentRunEvent.sequence > after)
            .order_by(col(AgentRunEvent.sequence))
            .limit(100)
        ).all()
    )


def enqueue(session: Session, run: AgentRun) -> None:
    session.add(
        RunDispatch(
            run_id=run.id, tenant_id=run.tenant_id, workspace_id=run.workspace_id
        )
    )
    append_event(session, run, "status", {"status": "queued"})


def find_request(session: Session, owner_id: UUID, request_id: UUID) -> AgentRun | None:
    return session.exec(
        select(AgentRun).where(
            AgentRun.owner_id == owner_id, AgentRun.request_id == request_id
        )
    ).first()


def create_run(
    session: Session,
    context: WorkspaceContext,
    definition: WorkflowDefinition,
    payload: RunStart,
) -> AgentRun:
    existing = find_request(session, context.user_id, payload.request_id)
    if existing is not None:
        return existing
    specification = WorkflowWrite.model_validate(definition.specification)
    row = AgentRun(
        tenant_id=context.tenant_id,
        workspace_id=context.workspace_id,
        owner_id=context.user_id,
        definition_id=definition.id,
        request_id=payload.request_id,
        title=specification.title,
        kind=specification.workflow.kind,
        snapshot=definition.specification,
        message=payload.message,
        gateway_key_encrypted=encrypt_run_key(
            payload.gateway_key.get_secret_value().strip()
        ),
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
            enqueue(session, row)
    except IntegrityError:
        existing = find_request(session, context.user_id, payload.request_id)
        if existing is None:
            raise
        return existing
    return row


def settle(session: Session, run: AgentRun, outcome: RunOutcome) -> None:
    run.status = outcome.status
    run.result = outcome.result
    run.pending = outcome.pending or []
    run.checkpoint = outcome.checkpoint
    run.response = None
    run.error_code = outcome.error_code
    run.gateway_key_encrypted = None
    run.updated_at = get_datetime_utc()
    append_event(
        session, run, "status", {"status": run.status, "error_code": run.error_code}
    )


def _work_permitted(session: Session, run: AgentRun) -> bool:
    return workspace_actor_has_module_access(
        session,
        tenant_id=run.tenant_id,
        workspace_id=run.workspace_id,
        user_id=run.owner_id,
        module_code="agentscope",
        permission_code="agent:execute",
        write=True,
    )


def claim_run() -> tuple[AgentRun, UUID] | None:
    now = get_datetime_utc()
    with Session(engine, expire_on_commit=False) as session:
        dispatch = session.exec(
            select(RunDispatch)
            .where(col(RunDispatch.available_at) <= now)
            .order_by(col(RunDispatch.available_at), col(RunDispatch.run_id))
            .limit(1)
            .with_for_update(skip_locked=True)
        ).first()
        if dispatch is None:
            return None
        with scope(session, dispatch.tenant_id, dispatch.workspace_id):
            run = session.exec(
                select(AgentRun).where(AgentRun.id == dispatch.run_id).with_for_update()
            ).one()
            if run.status in FINAL_STATUSES:
                session.delete(dispatch)
            elif dispatch.lease_id is not None:
                settle(
                    session, run, RunOutcome("failed", error_code="WORKER_INTERRUPTED")
                )
                session.delete(dispatch)
            elif not _work_permitted(session, run):
                settle(
                    session,
                    run,
                    RunOutcome("cancelled", error_code="EXECUTION_ACCESS_REVOKED"),
                )
                session.delete(dispatch)
            else:
                lease_id = uuid4()
                dispatch.lease_id = lease_id
                dispatch.available_at = now + LEASE_DURATION
                run.status = "running"
                run.updated_at = now
                append_event(session, run, "status", {"status": "running"})
                session.commit()
                return run, lease_id
            session.commit()
    return None


def persist_progress(
    claimed: AgentRun,
    lease_id: UUID,
    *,
    events: list[tuple[str, dict]] | None = None,
    heartbeat: bool = False,
    outcome: RunOutcome | None = None,
) -> bool:
    with (
        Session(engine) as session,
        scope(session, claimed.tenant_id, claimed.workspace_id),
    ):
        dispatch = session.exec(
            select(RunDispatch)
            .where(RunDispatch.run_id == claimed.id, RunDispatch.lease_id == lease_id)
            .with_for_update()
        ).first()
        now = get_datetime_utc()
        if dispatch is None or dispatch.available_at <= now:
            return False
        run = get_run(session, claimed.id, claimed.owner_id, lock=True)
        if run is None:
            return False
        if run.status != "running":
            session.delete(dispatch)
            session.commit()
            return False
        if (heartbeat or outcome is not None) and not _work_permitted(session, run):
            settle(
                session,
                run,
                RunOutcome("cancelled", error_code="EXECUTION_ACCESS_REVOKED"),
            )
            session.delete(dispatch)
            session.commit()
            return False
        for kind, data in events or []:
            append_event(session, run, kind, data)
        if outcome is not None:
            settle(session, run, outcome)
            session.delete(dispatch)
        elif heartbeat:
            dispatch.available_at = now + LEASE_DURATION
        session.commit()
        return True
