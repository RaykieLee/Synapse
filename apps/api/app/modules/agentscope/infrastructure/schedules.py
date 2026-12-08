import logging
from datetime import timedelta
from uuid import UUID, uuid5

from sqlmodel import Session, col, func, select

from app.core.clock import get_datetime_utc
from app.modules.agentscope.application.schedule_schemas import (
    ScheduleView,
    ScheduleWrite,
)
from app.modules.agentscope.application.schemas import TurnStart
from app.modules.agentscope.domain.workflows import FINAL_STATUSES
from app.modules.agentscope.infrastructure import credentials, repository
from app.modules.agentscope.infrastructure.models import AgentSchedule, ScheduleDispatch
from app.platform.web_api import WorkspaceContext, workspace_actor_has_module_access

logger = logging.getLogger(__name__)


class ScheduleUnavailable(Exception):
    pass


def schedule_view(row: AgentSchedule, dispatch: ScheduleDispatch) -> ScheduleView:
    data = ScheduleWrite.model_validate(row.specification).model_dump(
        exclude={"enabled"}
    )
    return ScheduleView(
        **data,
        id=row.id,
        next_run_at=dispatch.due_at,
        enabled=dispatch.due_at is not None,
        last_run_id=row.last_run_id,
        last_error=row.last_error,
    )


def list_schedules(session: Session, owner_id: UUID, page: int, page_size: int):
    owner_filter = AgentSchedule.owner_id == owner_id
    total = session.exec(select(func.count(AgentSchedule.id)).where(owner_filter)).one()
    rows = session.exec(
        select(AgentSchedule, ScheduleDispatch)
        .join(
            ScheduleDispatch, col(ScheduleDispatch.schedule_id) == col(AgentSchedule.id)
        )
        .where(owner_filter)
        .order_by(col(AgentSchedule.id))
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return [schedule_view(row, dispatch) for row, dispatch in rows], total


def get_schedule(
    session: Session, schedule_id: UUID, owner_id: UUID, *, lock: bool = False
):
    query = select(AgentSchedule).where(
        AgentSchedule.id == schedule_id, AgentSchedule.owner_id == owner_id
    )
    row = session.exec(query.with_for_update() if lock else query).first()
    if row is None:
        return None
    dispatch = session.get(ScheduleDispatch, row.id)
    if dispatch is None:
        return None
    return row, dispatch


def save_schedule(
    session: Session,
    workspace: WorkspaceContext,
    payload: ScheduleWrite,
    pair: tuple[AgentSchedule, ScheduleDispatch] | None = None,
) -> ScheduleView:
    if (
        repository.get_definition(session, payload.definition_id) is None
        or credentials.get_credential(session, payload.credential_id, workspace.user_id)
        is None
    ):
        raise ScheduleUnavailable("CONFIGURATION_UNAVAILABLE")
    if pair is None:
        row = AgentSchedule(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_id=workspace.user_id,
        )
        dispatch = ScheduleDispatch(
            schedule_id=row.id, tenant_id=row.tenant_id, workspace_id=row.workspace_id
        )
    else:
        row, dispatch = pair
    previous = ScheduleWrite.model_validate(row.specification) if pair else None
    row.specification = payload.model_dump(mode="json")
    row.last_error = None
    if not payload.enabled:
        dispatch.due_at = None
    elif (
        dispatch.due_at is None
        or previous is None
        or (
            previous.starts_at != payload.starts_at
            or previous.interval_minutes != payload.interval_minutes
        )
    ):
        dispatch.due_at = max(get_datetime_utc(), payload.starts_at)
    session.add(row)
    session.flush()
    session.add(dispatch)
    return schedule_view(row, dispatch)


def enqueue_scheduled_run(
    session: Session, row: AgentSchedule, request_id: UUID
) -> UUID:
    existing = repository.find_request(session, row.owner_id, request_id)
    if existing is not None:
        return existing.id
    if row.last_run_id is not None:
        active = repository.get_run(session, row.last_run_id, row.owner_id)
        if active is not None and active.status not in FINAL_STATUSES:
            raise ScheduleUnavailable("PREVIOUS_RUN_ACTIVE")
    specification = ScheduleWrite.model_validate(row.specification)
    definition = repository.get_definition(session, specification.definition_id)
    credential = credentials.get_credential(
        session, specification.credential_id, row.owner_id
    )
    if definition is None or credential is None:
        raise ScheduleUnavailable("CONFIGURATION_UNAVAILABLE")
    run = repository.create_run(
        session,
        row.owner_id,
        definition,
        TurnStart(
            request_id=request_id,
            message=specification.message,
            credential_id=credential.id,
        ),
        gateway_key_encrypted=credential.gateway_key_encrypted,
    )
    row.last_run_id, row.last_error = run.id, None
    return run.id


def _advance_schedule(
    session: Session, tenant_id: UUID, workspace_id: UUID, schedule_id: UUID
) -> None:
    with repository.scope(session, tenant_id, workspace_id):
        now = get_datetime_utc()
        row = session.exec(
            select(AgentSchedule)
            .where(AgentSchedule.id == schedule_id)
            .with_for_update(skip_locked=True)
        ).first()
        if row is None:
            return
        dispatch = session.get(ScheduleDispatch, schedule_id)
        if dispatch is None or dispatch.due_at is None or dispatch.due_at > now:
            return
        if not workspace_actor_has_module_access(
            session,
            tenant_id=tenant_id,
            workspace_id=workspace_id,
            user_id=row.owner_id,
            module_code="agentscope",
            permission_code="agent:execute",
            write=True,
        ):
            row.last_error = "EXECUTION_ACCESS_REVOKED"
            dispatch.due_at = None
            session.commit()
            return
        try:
            enqueue_scheduled_run(
                session, row, uuid5(row.id, dispatch.due_at.isoformat())
            )
        except ScheduleUnavailable as exc:
            row.last_error = str(exc)
            if row.last_error != "PREVIOUS_RUN_ACTIVE":
                dispatch.due_at = None
                session.commit()
                return
        interval = ScheduleWrite.model_validate(row.specification).interval_minutes
        if row.last_error == "PREVIOUS_RUN_ACTIVE" and interval is None:
            dispatch.due_at = now + timedelta(minutes=1)
        else:
            dispatch.due_at = now + timedelta(minutes=interval) if interval else None
        session.commit()


def dispatch_due_schedules(session: Session, tenant_id: UUID) -> None:
    candidates = session.exec(
        select(ScheduleDispatch.workspace_id, ScheduleDispatch.schedule_id)
        .where(
            ScheduleDispatch.tenant_id == tenant_id,
            col(ScheduleDispatch.due_at) <= get_datetime_utc(),
        )
        .order_by(col(ScheduleDispatch.due_at), col(ScheduleDispatch.schedule_id))
        .limit(30)
    ).all()
    for workspace_id, schedule_id in candidates:
        try:
            _advance_schedule(session, tenant_id, workspace_id, schedule_id)
        except Exception as exc:
            session.rollback()
            logger.warning(
                "Agent schedule %s dispatch failed: %s", schedule_id, type(exc).__name__
            )
        finally:
            session.rollback()
