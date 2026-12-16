"""Outbox event consumers for workspace archival and member revocation cascades."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlmodel import Session, select

from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    RuntimeRequestContext,
)
from app.modules.agentscope.domain.resource_scope import (
    actor_owner_id,
    resolve_request_id,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
    RuntimeSchedule,
)
from app.modules.agentscope.infrastructure.runtime.http_client import (
    HttpAgentScopeRuntimeClient,
)
from app.modules.outbox import register_event_handler
from app.platform.web_api import WorkspaceUnitOfWork

logger = logging.getLogger(__name__)


def _session_interrupt_target(
    session: Session,
    record: RuntimeResource,
) -> tuple[uuid.UUID, str, str] | None:
    cfg = record.config_json if isinstance(record.config_json, dict) else {}
    runtime_agent_id = str(cfg.get("runtime_agent_id") or "").strip()
    if not runtime_agent_id:
        raw_agent_id = cfg.get("agent_id")
        try:
            agent_id = uuid.UUID(str(raw_agent_id)) if raw_agent_id else None
        except ValueError:
            agent_id = None
        if agent_id is not None:
            agent = session.get(RuntimeResource, agent_id)
            if agent is not None:
                runtime_agent_id = str(agent.runtime_resource_id or "").strip()
    if not runtime_agent_id:
        return None
    return record.owner_user_id, record.runtime_resource_id, runtime_agent_id


def _best_effort_interrupt_sessions(
    *,
    runtime: AgentRuntimePort,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    sessions_to_interrupt: list[tuple[uuid.UUID, str, str]],
    request_id: str,
) -> None:
    if not sessions_to_interrupt:
        return

    async def _interrupt_all() -> None:
        ws_owner = workspace_owner_id(tenant_id, workspace_id)
        for owner_user_id, runtime_session_id, runtime_agent_id in sessions_to_interrupt:
            ctx = RuntimeRequestContext(
                tenant_id=tenant_id,
                workspace_id=workspace_id,
                actor_user_id=owner_user_id,
                runtime_owner_id=actor_owner_id(
                    tenant_id, workspace_id, owner_user_id
                ),
                workspace_owner_id=ws_owner,
                request_id=request_id,
            )
            try:
                await runtime.interrupt_session(
                    ctx,
                    runtime_session_id,
                    runtime_agent_id=runtime_agent_id,
                )
            except Exception as exc:  # pragma: no cover - best-effort cleanup
                logger.warning(
                    "agentscope.revocation.interrupt_failed session=%s request_id=%s err=%s",
                    runtime_session_id,
                    request_id,
                    exc,
                )

    asyncio.run(_interrupt_all())


def handle_workspace_archived(
    session: Session,
    event: Any,
    payload: dict[str, Any],
    *,
    runtime: AgentRuntimePort | None = None,
) -> None:
    """Pause all active workspace schedules & best-effort interrupt active sessions."""
    tenant_id = uuid.UUID(str(payload["tenant_id"]))
    workspace_id = uuid.UUID(str(payload["workspace_id"]))
    now = datetime.now(UTC)
    trace_id = resolve_request_id(getattr(event, "trace_id", None))
    sessions_to_interrupt: list[tuple[uuid.UUID, str, str]] = []

    with WorkspaceUnitOfWork(
        session=session, tenant_id=tenant_id, workspace_id=workspace_id
    ):
        schedules = session.exec(
            select(RuntimeSchedule).where(RuntimeSchedule.status != "paused_revoked")
        ).all()
        for sched in schedules:
            sched.status = "paused_revoked"
            sched.enabled = False
            sched.status_reason = "所属工作空间已归档，定时任务已自动停用"
            sched.lease_owner = None
            sched.lease_until = None
            sched.updated_at = now
            session.add(sched)

        active_sessions = session.exec(
            select(RuntimeResource).where(
                RuntimeResource.resource_type == "session",
                RuntimeResource.status == "active",
            )
        ).all()
        for sess in active_sessions:
            target = _session_interrupt_target(session, sess)
            if target is not None:
                sessions_to_interrupt.append(target)
        session.flush()

    runtime_port = runtime or HttpAgentScopeRuntimeClient()
    _best_effort_interrupt_sessions(
        runtime=runtime_port,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        sessions_to_interrupt=sessions_to_interrupt,
        request_id=trace_id,
    )


def handle_workspace_member_revoked(
    session: Session,
    event: Any,
    payload: dict[str, Any],
    *,
    runtime: AgentRuntimePort | None = None,
) -> None:
    """Pause revoked member schedules & best-effort interrupt their in-flight sessions."""
    tenant_id = uuid.UUID(str(payload["tenant_id"]))
    workspace_id = uuid.UUID(str(payload["workspace_id"]))
    user_id = uuid.UUID(str(payload["user_id"]))
    reason = str(payload.get("reason") or "membership_revoked")
    now = datetime.now(UTC)
    trace_id = resolve_request_id(getattr(event, "trace_id", None))
    sessions_to_interrupt: list[tuple[uuid.UUID, str, str]] = []

    with WorkspaceUnitOfWork(
        session=session, tenant_id=tenant_id, workspace_id=workspace_id
    ):
        schedules = session.exec(
            select(RuntimeSchedule).where(
                RuntimeSchedule.owner_user_id == user_id,
                RuntimeSchedule.status != "paused_revoked",
            )
        ).all()
        for sched in schedules:
            sched.status = "paused_revoked"
            sched.enabled = False
            sched.status_reason = (
                f"执行成员空间权限已变更或撤销（{reason}），定时任务已自动停用，需手动核对后重新启用"
            )
            sched.lease_owner = None
            sched.lease_until = None
            sched.updated_at = now
            session.add(sched)

        member_sessions = session.exec(
            select(RuntimeResource).where(
                RuntimeResource.resource_type == "session",
                RuntimeResource.owner_user_id == user_id,
                RuntimeResource.status == "active",
            )
        ).all()
        for sess in member_sessions:
            target = _session_interrupt_target(session, sess)
            if target is not None:
                sessions_to_interrupt.append(target)
        session.flush()

    runtime_port = runtime or HttpAgentScopeRuntimeClient()
    _best_effort_interrupt_sessions(
        runtime=runtime_port,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        sessions_to_interrupt=sessions_to_interrupt,
        request_id=trace_id,
    )


def register_agentscope_event_handlers() -> None:
    """Register AgentScope revocation cascade subscribers with Synapse outbox."""
    register_event_handler(
        "platform.workspace.archived",
        "agentscope.workspace_archived_cascade",
        handle_workspace_archived,
        consumer_module="agentscope",
        required=True,
    )
    register_event_handler(
        "platform.workspace_member.revoked",
        "agentscope.workspace_member_revoked_cascade",
        handle_workspace_member_revoked,
        consumer_module="agentscope",
        required=True,
    )
