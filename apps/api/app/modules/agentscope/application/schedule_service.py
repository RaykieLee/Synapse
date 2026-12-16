"""Main-DB distributed lease schedules with live revocation re-checks."""

from __future__ import annotations

import asyncio
import logging
import os
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import sqlalchemy as sa
from sqlmodel import Session, col, select

from app.modules.agentscope.application.credential_service import (
    WORKSPACE_GATEWAY_ROUTE_DISPLAY_NAME,
    decode_bound_gateway_key,
    ensure_workspace_route_credential,
    is_workspace_route_credential,
    push_short_lived_execution_token,
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    RuntimeRequestContext,
    RuntimeSessionPayload,
)
from app.modules.agentscope.application.tool_policy_service import (
    build_tool_policy_header_in_uow,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeValidationError,
    PermissionDeniedError,
    ResourceConflictError,
    ResourceNotFoundError,
    actor_owner_id,
    can_read_scoped_resource,
    resolve_request_id,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeResource,
    RuntimeSchedule,
    RuntimeScheduleDispatch,
)
from app.modules.agentscope.infrastructure.runtime.http_client import (
    HttpAgentScopeRuntimeClient,
    HttpGatewayModelClient,
)
from app.platform.web_api import (
    WorkspaceContext,
    WorkspaceUnitOfWork,
    list_active_workspace_ids,
    workspace_actor_has_module_access,
)

logger = logging.getLogger(__name__)
DEFAULT_LEASE_SECONDS = 180


@dataclass(frozen=True, slots=True)
class ScheduleView:
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    name: str
    description: str
    agent_id: uuid.UUID
    agent_name: str | None
    credential_id: uuid.UUID | None
    credential_name: str | None
    model: str
    prompt: str
    interval_minutes: int
    enabled: bool
    status: str
    status_reason: str
    next_run_at: datetime
    last_run_at: datetime | None
    last_run_status: str | None
    last_error: str | None
    version: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class ScheduleDispatchView:
    id: uuid.UUID
    schedule_id: uuid.UUID
    trigger_kind: str
    status: str
    request_id: str
    runtime_session_id: str | None
    error_message: str | None
    started_at: datetime
    finished_at: datetime | None


@dataclass(frozen=True, slots=True)
class _PreparedExecution:
    schedule_id: uuid.UUID
    dispatch_id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    interval_minutes: int
    prompt: str
    model: str
    runtime_agent_id: str
    raw_api_key: str
    cred_runtime_owner_id: str
    cred_runtime_id: str
    cred_name: str
    tool_policy_json: str
    request_id: str
    trigger_kind: str = "scheduled"


class ScheduleService:
    """Manages strictly personal schedules and distributed lease execution."""

    def _get_personal_schedule(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        schedule_id: uuid.UUID,
    ) -> RuntimeSchedule:
        record = db_session.exec(
            select(RuntimeSchedule).where(RuntimeSchedule.id == schedule_id)
        ).first()
        if record is None or record.owner_user_id != workspace.user_id:
            raise ResourceNotFoundError(
                "该定时任务不存在、已被删除，或不属于当前账号与工作空间",
                code="SCHEDULE_NOT_FOUND",
            )
        return record

    def _resolve_bindings(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        agent_id: uuid.UUID,
        credential_id: uuid.UUID,
        model: str,
    ) -> tuple[RuntimeResource, RuntimeCredential, str]:
        cleaned_model = model.strip()
        if not cleaned_model:
            raise AgentScopeValidationError(
                "请选择有效的网关模型", code="MODEL_REQUIRED"
            )
        agent = db_session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == agent_id,
                RuntimeResource.resource_type == "agent",
                RuntimeResource.status == "active",
            )
        ).first()
        if agent is None or not can_read_scoped_resource(
            agent.resource_scope,
            owner_user_id=agent.owner_user_id,
            actor_user_id=workspace.user_id,
        ):
            raise ResourceNotFoundError(
                "所选智能体不存在或当前账号无权使用",
                code="AGENT_NOT_FOUND",
            )
        cred = resolve_visible_credential_in_uow(
            db_session, workspace=workspace, credential_id=credential_id
        )
        return agent, cred, cleaned_model

    def _to_view(
        self,
        record: RuntimeSchedule,
        *,
        agents_map: dict[uuid.UUID, RuntimeResource],
        creds_map: dict[uuid.UUID, RuntimeCredential],
    ) -> ScheduleView:
        agent = agents_map.get(record.agent_id)
        cred = creds_map.get(record.credential_id)
        is_route_cred = is_workspace_route_credential(cred)
        return ScheduleView(
            id=record.id,
            tenant_id=record.tenant_id,
            workspace_id=record.workspace_id,
            owner_user_id=record.owner_user_id,
            owner_display_name=record.owner_display_name,
            name=record.name,
            description=record.description,
            agent_id=record.agent_id,
            agent_name=agent.name if agent is not None else None,
            credential_id=None if is_route_cred else record.credential_id,
            credential_name=(
                WORKSPACE_GATEWAY_ROUTE_DISPLAY_NAME
                if is_route_cred
                else (cred.name if cred is not None else None)
            ),
            model=record.model,
            prompt=record.prompt,
            interval_minutes=record.interval_minutes,
            enabled=record.enabled,
            status=record.status,
            status_reason=record.status_reason,
            next_run_at=record.next_run_at,
            last_run_at=record.last_run_at,
            last_run_status=record.last_run_status,
            last_error=record.last_error,
            version=record.version,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )

    def _load_related_maps(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        rows: list[RuntimeSchedule],
    ) -> tuple[dict[uuid.UUID, RuntimeResource], dict[uuid.UUID, RuntimeCredential]]:
        agent_ids = [r.agent_id for r in rows]
        cred_ids = [r.credential_id for r in rows]
        agents_map: dict[uuid.UUID, RuntimeResource] = {}
        creds_map: dict[uuid.UUID, RuntimeCredential] = {}
        if agent_ids:
            for a in db_session.exec(
                select(RuntimeResource).where(
                    col(RuntimeResource.id).in_(agent_ids),
                    RuntimeResource.resource_type == "agent",
                    RuntimeResource.status == "active",
                )
            ).all():
                if can_read_scoped_resource(
                    a.resource_scope,
                    owner_user_id=a.owner_user_id,
                    actor_user_id=workspace.user_id,
                ):
                    agents_map[a.id] = a
        if cred_ids:
            for c in db_session.exec(
                select(RuntimeCredential).where(
                    col(RuntimeCredential.id).in_(cred_ids),
                    RuntimeCredential.status == "active",
                )
            ).all():
                if can_read_scoped_resource(
                    c.scope,
                    owner_user_id=c.owner_user_id,
                    actor_user_id=workspace.user_id,
                ):
                    creds_map[c.id] = c
        return agents_map, creds_map

    def list_schedules(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
    ) -> list[ScheduleView]:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            rows = list(
                db_session.exec(
                    select(RuntimeSchedule)
                    .where(RuntimeSchedule.owner_user_id == workspace.user_id)
                    .order_by(col(RuntimeSchedule.updated_at).desc())
                ).all()
            )
            agents_map, creds_map = self._load_related_maps(
                db_session, workspace=workspace, rows=rows
            )
            return [
                self._to_view(row, agents_map=agents_map, creds_map=creds_map)
                for row in rows
            ]

    async def create_schedule(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        name: str,
        description: str,
        agent_id: uuid.UUID,
        credential_id: uuid.UUID | None,
        model: str,
        prompt: str,
        interval_minutes: int,
        enabled: bool,
        owner_display_name: str,
        runtime: AgentRuntimePort | None = None,
        request_id: str = "",
    ) -> ScheduleView:
        cleaned_name = name.strip()
        cleaned_prompt = prompt.strip()
        if not cleaned_name or len(cleaned_name) > 120:
            raise AgentScopeValidationError(
                "定时任务名称需为 1–120 个字符", code="INVALID_SCHEDULE_NAME"
            )
        if not cleaned_prompt:
            raise AgentScopeValidationError(
                "请输入定时执行的提示词", code="EMPTY_SCHEDULE_PROMPT"
            )
        if interval_minutes < 1 or interval_minutes > 43200:
            raise AgentScopeValidationError(
                "执行间隔需在 1 至 43200 分钟之间",
                code="INVALID_SCHEDULE_INTERVAL",
            )
        effective_cred_id = credential_id
        if effective_cred_id is None:
            rt = runtime or HttpAgentScopeRuntimeClient()
            managed = await ensure_workspace_route_credential(
                db_session,
                runtime=rt,
                workspace=workspace,
                request_id=request_id or resolve_request_id(None),
            )
            effective_cred_id = managed.id

        now = datetime.now(UTC)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            agent, cred, cleaned_model = self._resolve_bindings(
                db_session,
                workspace=workspace,
                agent_id=agent_id,
                credential_id=effective_cred_id,
                model=model,
            )
            record = RuntimeSchedule(
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                owner_user_id=workspace.user_id,
                owner_display_name=owner_display_name,
                name=cleaned_name,
                description=description.strip(),
                agent_id=agent.id,
                credential_id=cred.id,
                model=cleaned_model,
                prompt=cleaned_prompt,
                interval_minutes=interval_minutes,
                enabled=enabled,
                status="active" if enabled else "paused",
                status_reason="",
                next_run_at=now + timedelta(minutes=interval_minutes),
                version=1,
                created_at=now,
                updated_at=now,
            )
            db_session.add(record)
            db_session.commit()
            db_session.refresh(record)
            return self._to_view(
                record, agents_map={agent.id: agent}, creds_map={cred.id: cred}
            )

    async def update_schedule(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        schedule_id: uuid.UUID,
        name: str | None = None,
        description: str | None = None,
        agent_id: uuid.UUID | None = None,
        credential_id: uuid.UUID | None = None,
        model: str | None = None,
        prompt: str | None = None,
        interval_minutes: int | None = None,
        enabled: bool | None = None,
        fields_set: set[str] | None = None,
        runtime: AgentRuntimePort | None = None,
        request_id: str = "",
    ) -> ScheduleView:
        managed_cred_id: uuid.UUID | None = None
        if fields_set is not None and "credential_id" in fields_set and credential_id is None:
            rt = runtime or HttpAgentScopeRuntimeClient()
            managed = await ensure_workspace_route_credential(
                db_session,
                runtime=rt,
                workspace=workspace,
                request_id=request_id or resolve_request_id(None),
            )
            managed_cred_id = managed.id

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_personal_schedule(
                db_session, workspace=workspace, schedule_id=schedule_id
            )
            next_name = record.name if name is None else name.strip()
            if not next_name or len(next_name) > 120:
                raise AgentScopeValidationError(
                    "定时任务名称需为 1–120 个字符", code="INVALID_SCHEDULE_NAME"
                )
            next_prompt = record.prompt if prompt is None else prompt.strip()
            if not next_prompt:
                raise AgentScopeValidationError(
                    "请输入定时执行的提示词", code="EMPTY_SCHEDULE_PROMPT"
                )
            next_interval = (
                record.interval_minutes
                if interval_minutes is None
                else interval_minutes
            )
            if next_interval < 1 or next_interval > 43200:
                raise AgentScopeValidationError(
                    "执行间隔需在 1 至 43200 分钟之间",
                    code="INVALID_SCHEDULE_INTERVAL",
                )

            next_agent_id = agent_id or record.agent_id
            if managed_cred_id is not None:
                next_cred_id = managed_cred_id
            else:
                next_cred_id = credential_id or record.credential_id
            next_model = model if model is not None else record.model
            agent, cred, cleaned_model = self._resolve_bindings(
                db_session,
                workspace=workspace,
                agent_id=next_agent_id,
                credential_id=next_cred_id,
                model=next_model,
            )

            now = datetime.now(UTC)
            if enabled is not None:
                record.enabled = enabled
                record.status = "active" if enabled else "paused"
                if enabled:
                    record.status_reason = ""
                    record.next_run_at = now + timedelta(minutes=next_interval)
            elif record.status != "paused_revoked":
                record.status = "active" if record.enabled else "paused"

            record.name = next_name
            if description is not None:
                record.description = description.strip()
            record.agent_id = agent.id
            record.credential_id = cred.id
            record.model = cleaned_model
            record.prompt = next_prompt
            record.interval_minutes = next_interval
            record.version += 1
            record.updated_at = now
            db_session.add(record)
            db_session.commit()
            db_session.refresh(record)
            return self._to_view(
                record, agents_map={agent.id: agent}, creds_map={cred.id: cred}
            )

    def delete_schedule(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        schedule_id: uuid.UUID,
    ) -> None:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_personal_schedule(
                db_session, workspace=workspace, schedule_id=schedule_id
            )
            db_session.delete(record)
            db_session.commit()

    def list_dispatches(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        schedule_id: uuid.UUID,
    ) -> list[ScheduleDispatchView]:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            self._get_personal_schedule(
                db_session, workspace=workspace, schedule_id=schedule_id
            )
            rows = db_session.exec(
                select(RuntimeScheduleDispatch)
                .where(RuntimeScheduleDispatch.schedule_id == schedule_id)
                .order_by(col(RuntimeScheduleDispatch.started_at).desc())
                .limit(50)
            ).all()
            return [
                ScheduleDispatchView(
                    id=r.id,
                    schedule_id=r.schedule_id,
                    trigger_kind=r.trigger_kind,
                    status=r.status,
                    request_id=r.request_id,
                    runtime_session_id=r.runtime_session_id,
                    error_message=r.error_message,
                    started_at=r.started_at,
                    finished_at=r.finished_at,
                )
                for r in rows
            ]

    async def run_now(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        schedule_id: uuid.UUID,
        request_id: str,
        runtime: AgentRuntimePort,
        gateway: GatewayModelClient,
    ) -> ScheduleDispatchView:
        now = datetime.now(UTC)
        lease_until = now + timedelta(seconds=DEFAULT_LEASE_SECONDS)
        worker_id = f"manual:{workspace.user_id}"

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_personal_schedule(
                db_session, workspace=workspace, schedule_id=schedule_id
            )
            if record.status == "paused_revoked":
                raise PermissionDeniedError(
                    record.status_reason or "任务已被撤权停用，请核对权限后重新启用",
                    code="SCHEDULE_REVOKED",
                )
            active_dispatch = db_session.exec(
                select(RuntimeScheduleDispatch.id).where(
                    RuntimeScheduleDispatch.schedule_id == record.id,
                    RuntimeScheduleDispatch.status == "running",
                )
            ).first()
            if active_dispatch is not None:
                raise ResourceConflictError(
                    "上一次执行尚未结束，请等待完成后再触发",
                    code="PREVIOUS_RUN_ACTIVE",
                )

            claim_stmt = (
                sa.update(RuntimeSchedule)
                .where(
                    RuntimeSchedule.id == record.id,
                    RuntimeSchedule.tenant_id == workspace.tenant_id,
                    RuntimeSchedule.workspace_id == workspace.workspace_id,
                    (RuntimeSchedule.lease_until.is_(None))
                    | (RuntimeSchedule.lease_until <= now),
                )
                .values(lease_owner=worker_id, lease_until=lease_until, updated_at=now)
            )
            claim_res = db_session.execute(claim_stmt)
            if (claim_res.rowcount or 0) != 1:
                raise ResourceConflictError(
                    "上一次执行尚未结束，请等待完成后再触发",
                    code="PREVIOUS_RUN_ACTIVE",
                )

            agent, cred, cleaned_model = self._resolve_bindings(
                db_session,
                workspace=workspace,
                agent_id=record.agent_id,
                credential_id=record.credential_id,
                model=record.model,
            )
            raw_key = decode_bound_gateway_key(cred)
            policy_header = build_tool_policy_header_in_uow(db_session)
            dispatch = RuntimeScheduleDispatch(
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                schedule_id=record.id,
                owner_user_id=workspace.user_id,
                trigger_kind="manual",
                status="running",
                request_id=request_id,
                started_at=now,
            )
            db_session.add(dispatch)
            db_session.commit()
            db_session.refresh(dispatch)
            prepared = _PreparedExecution(
                schedule_id=record.id,
                dispatch_id=dispatch.id,
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                owner_user_id=workspace.user_id,
                interval_minutes=record.interval_minutes,
                prompt=record.prompt,
                model=cleaned_model,
                runtime_agent_id=agent.runtime_resource_id,
                raw_api_key=raw_key,
                cred_runtime_owner_id=cred.runtime_owner_id,
                cred_runtime_id=cred.runtime_credential_id,
                cred_name=cred.name,
                tool_policy_json=policy_header,
                request_id=request_id,
                trigger_kind="manual",
            )

        # Release main DB connection across external token/runtime execution calls.
        db_session.close()
        return await _execute_prepared_schedule(
            db_session=db_session,
            prepared=prepared,
            runtime=runtime,
            gateway=gateway,
        )


async def _execute_prepared_schedule(
    *,
    db_session: Session,
    prepared: _PreparedExecution,
    runtime: AgentRuntimePort,
    gateway: GatewayModelClient,
) -> ScheduleDispatchView:
    workspace = WorkspaceContext(
        tenant_id=prepared.tenant_id,
        workspace_id=prepared.workspace_id,
        workspace_slug="",
        workspace_status="active",
        user_id=prepared.owner_user_id,
        workspace_role="member",
    )
    owner_key = actor_owner_id(
        prepared.tenant_id, prepared.workspace_id, prepared.owner_user_id
    )
    ctx = RuntimeRequestContext(
        tenant_id=prepared.tenant_id,
        workspace_id=prepared.workspace_id,
        actor_user_id=prepared.owner_user_id,
        runtime_owner_id=owner_key,
        workspace_owner_id=workspace_owner_id(
            prepared.tenant_id, prepared.workspace_id
        ),
        request_id=prepared.request_id,
        tool_policy_json=prepared.tool_policy_json,
    )

    runtime_session_id: str | None = None
    error_message: str | None = None
    final_status = "succeeded"

    try:
        await push_short_lived_execution_token(
            runtime=runtime,
            gateway=gateway,
            workspace=workspace,
            runtime_owner_id=prepared.cred_runtime_owner_id,
            runtime_credential_id=prepared.cred_runtime_id,
            credential_name=prepared.cred_name,
            raw_api_key=prepared.raw_api_key,
            request_id=prepared.request_id,
        )
        sess = await runtime.create_session(
            ctx,
            RuntimeSessionPayload(
                runtime_agent_id=prepared.runtime_agent_id,
                name=f"定时任务 ({prepared.request_id[:8]})",
                runtime_credential_id=prepared.cred_runtime_id,
                model=prepared.model,
            ),
        )
        runtime_session_id = sess.runtime_session_id
        await runtime.send_message(
            ctx,
            runtime_agent_id=prepared.runtime_agent_id,
            runtime_session_id=runtime_session_id,
            content=prepared.prompt,
            sender_name="schedule",
        )
    except Exception as exc:
        final_status = "failed"
        error_message = str(exc)[:500] or "Scheduled execution failed"

    finished_at = datetime.now(UTC)
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=prepared.tenant_id,
        workspace_id=prepared.workspace_id,
    ):
        dispatch = db_session.get(RuntimeScheduleDispatch, prepared.dispatch_id)
        schedule = db_session.get(RuntimeSchedule, prepared.schedule_id)
        if schedule is not None:
            schedule.last_run_at = finished_at
            schedule.last_run_status = final_status
            schedule.last_error = error_message
            if prepared.trigger_kind == "scheduled" and schedule.status == "active":
                schedule.next_run_at = finished_at + timedelta(
                    minutes=schedule.interval_minutes
                )
            schedule.lease_owner = None
            schedule.lease_until = None
            schedule.updated_at = finished_at
            db_session.add(schedule)
        if dispatch is not None:
            dispatch.status = final_status
            dispatch.runtime_session_id = runtime_session_id
            dispatch.error_message = error_message
            dispatch.finished_at = finished_at
            db_session.add(dispatch)
        db_session.commit()
        if dispatch is not None:
            db_session.refresh(dispatch)
            return ScheduleDispatchView(
                id=dispatch.id,
                schedule_id=dispatch.schedule_id,
                trigger_kind=dispatch.trigger_kind,
                status=dispatch.status,
                request_id=dispatch.request_id,
                runtime_session_id=dispatch.runtime_session_id,
                error_message=dispatch.error_message,
                started_at=dispatch.started_at,
                finished_at=dispatch.finished_at,
            )

    return ScheduleDispatchView(
        id=prepared.dispatch_id,
        schedule_id=prepared.schedule_id,
        trigger_kind=prepared.trigger_kind,
        status=final_status,
        request_id=prepared.request_id,
        runtime_session_id=runtime_session_id,
        error_message=error_message,
        started_at=finished_at,
        finished_at=finished_at,
    )


async def claim_and_run_due_schedules(
    db_session: Session,
    tenant_id: uuid.UUID,
    *,
    runtime: AgentRuntimePort,
    gateway: GatewayModelClient,
    worker_id: str,
    now: datetime | None = None,
    workspace_ids: Sequence[uuid.UUID] | None = None,
    permission_checker: Any | None = None,
    close_session_between_calls: bool = True,
) -> list[ScheduleDispatchView]:
    """Claim due schedules via atomic DB leases and verify permission before running."""
    current_ts = now or datetime.now(UTC)
    lease_until = current_ts + timedelta(seconds=DEFAULT_LEASE_SECONDS)
    target_workspaces = (
        list(workspace_ids)
        if workspace_ids is not None
        else list_active_workspace_ids(db_session, tenant_id=tenant_id)
    )
    due_rows: list[tuple[uuid.UUID, uuid.UUID]] = []
    for ws_id in target_workspaces:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=tenant_id,
            workspace_id=ws_id,
        ):
            ws_due_ids = db_session.exec(
                select(RuntimeSchedule.id).where(
                    RuntimeSchedule.status == "active",
                    RuntimeSchedule.enabled.is_(True),
                    RuntimeSchedule.next_run_at <= current_ts,
                    (RuntimeSchedule.lease_until.is_(None))
                    | (RuntimeSchedule.lease_until <= current_ts),
                )
            ).all()
            due_rows.extend((sched_id, ws_id) for sched_id in ws_due_ids)

    results: list[ScheduleDispatchView] = []
    check_access = permission_checker or workspace_actor_has_module_access

    for schedule_id, workspace_id in due_rows:
        trace_id = resolve_request_id(None)
        prepared: _PreparedExecution | None = None

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=tenant_id,
            workspace_id=workspace_id,
        ):
            lock_stmt = select(RuntimeSchedule).where(
                RuntimeSchedule.id == schedule_id
            )
            if db_session.get_bind().dialect.name == "postgresql":
                lock_stmt = lock_stmt.with_for_update(skip_locked=True)
            locked = db_session.exec(lock_stmt).first()
            if locked is None:
                continue

            claim_res = db_session.execute(
                sa.update(RuntimeSchedule)
                .where(
                    RuntimeSchedule.id == schedule_id,
                    RuntimeSchedule.tenant_id == tenant_id,
                    RuntimeSchedule.workspace_id == workspace_id,
                    RuntimeSchedule.status == "active",
                    RuntimeSchedule.enabled.is_(True),
                    (RuntimeSchedule.lease_until.is_(None))
                    | (RuntimeSchedule.lease_until <= current_ts),
                )
                .values(
                    lease_owner=worker_id,
                    lease_until=lease_until,
                    updated_at=current_ts,
                )
            )
            if (claim_res.rowcount or 0) != 1:
                db_session.rollback()
                continue

            db_session.expire(locked)
            sched = db_session.get(RuntimeSchedule, schedule_id)
            if sched is None:
                continue

            # Live permission check BEFORE every execution
            allowed = bool(
                check_access(
                    db_session,
                    tenant_id=tenant_id,
                    workspace_id=workspace_id,
                    user_id=sched.owner_user_id,
                    module_code="agentscope",
                    permission_code="agent:execute",
                    write=True,
                )
            )
            if not allowed:
                reason = "执行成员权限已撤销、成为访客或工作空间已归档，定时任务已自动停用（paused_revoked）"
                sched.status = "paused_revoked"
                sched.enabled = False
                sched.status_reason = reason
                sched.lease_owner = None
                sched.lease_until = None
                sched.last_run_at = current_ts
                sched.last_run_status = "revoked"
                sched.last_error = reason
                sched.updated_at = current_ts
                revoked_dispatch = RuntimeScheduleDispatch(
                    tenant_id=tenant_id,
                    workspace_id=workspace_id,
                    schedule_id=sched.id,
                    owner_user_id=sched.owner_user_id,
                    trigger_kind="scheduled",
                    status="revoked",
                    request_id=trace_id,
                    error_message=reason,
                    started_at=current_ts,
                    finished_at=current_ts,
                )
                db_session.add(sched)
                db_session.add(revoked_dispatch)
                db_session.commit()
                db_session.refresh(revoked_dispatch)
                results.append(
                    ScheduleDispatchView(
                        id=revoked_dispatch.id,
                        schedule_id=sched.id,
                        trigger_kind="scheduled",
                        status="revoked",
                        request_id=trace_id,
                        runtime_session_id=None,
                        error_message=reason,
                        started_at=current_ts,
                        finished_at=current_ts,
                    )
                )
                continue

            agent = db_session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.id == sched.agent_id,
                    RuntimeResource.resource_type == "agent",
                    RuntimeResource.status == "active",
                )
            ).first()
            cred = db_session.exec(
                select(RuntimeCredential).where(
                    RuntimeCredential.id == sched.credential_id,
                    RuntimeCredential.status == "active",
                )
            ).first()
            if (
                agent is None
                or cred is None
                or not can_read_scoped_resource(
                    agent.resource_scope,
                    owner_user_id=agent.owner_user_id,
                    actor_user_id=sched.owner_user_id,
                )
                or not can_read_scoped_resource(
                    cred.scope,
                    owner_user_id=cred.owner_user_id,
                    actor_user_id=sched.owner_user_id,
                )
            ):
                reason = "原绑定的智能体或模型凭据已删除或不可见，定时任务已自动停用（paused_revoked）"
                sched.status = "paused_revoked"
                sched.enabled = False
                sched.status_reason = reason
                sched.lease_owner = None
                sched.lease_until = None
                sched.last_run_at = current_ts
                sched.last_run_status = "revoked"
                sched.last_error = reason
                sched.updated_at = current_ts
                revoked_dispatch = RuntimeScheduleDispatch(
                    tenant_id=tenant_id,
                    workspace_id=workspace_id,
                    schedule_id=sched.id,
                    owner_user_id=sched.owner_user_id,
                    trigger_kind="scheduled",
                    status="revoked",
                    request_id=trace_id,
                    error_message=reason,
                    started_at=current_ts,
                    finished_at=current_ts,
                )
                db_session.add(sched)
                db_session.add(revoked_dispatch)
                db_session.commit()
                db_session.refresh(revoked_dispatch)
                results.append(
                    ScheduleDispatchView(
                        id=revoked_dispatch.id,
                        schedule_id=sched.id,
                        trigger_kind="scheduled",
                        status="revoked",
                        request_id=trace_id,
                        runtime_session_id=None,
                        error_message=reason,
                        started_at=current_ts,
                        finished_at=current_ts,
                    )
                )
                continue

            raw_api_key = decode_bound_gateway_key(cred)
            policy_header = build_tool_policy_header_in_uow(db_session)
            dispatch = RuntimeScheduleDispatch(
                tenant_id=tenant_id,
                workspace_id=workspace_id,
                schedule_id=sched.id,
                owner_user_id=sched.owner_user_id,
                trigger_kind="scheduled",
                status="running",
                request_id=trace_id,
                started_at=current_ts,
            )
            db_session.add(dispatch)
            db_session.commit()
            db_session.refresh(dispatch)
            prepared = _PreparedExecution(
                schedule_id=sched.id,
                dispatch_id=dispatch.id,
                tenant_id=tenant_id,
                workspace_id=workspace_id,
                owner_user_id=sched.owner_user_id,
                interval_minutes=sched.interval_minutes,
                prompt=sched.prompt,
                model=sched.model,
                runtime_agent_id=agent.runtime_resource_id,
                raw_api_key=raw_api_key,
                cred_runtime_owner_id=cred.runtime_owner_id,
                cred_runtime_id=cred.runtime_credential_id,
                cred_name=cred.name,
                tool_policy_json=policy_header,
                request_id=trace_id,
                trigger_kind="scheduled",
            )

        if prepared is not None:
            if close_session_between_calls:
                db_session.close()
            results.append(
                await _execute_prepared_schedule(
                    db_session=db_session,
                    prepared=prepared,
                    runtime=runtime,
                    gateway=gateway,
                )
            )
            if close_session_between_calls:
                db_session.close()

    return results


def run_due_schedule_handler(session: Any, tenant_id: Any) -> None:
    """Synchronous ScheduleHandler entrypoint invoked by Synapse schedule worker."""
    resolved_tenant = (
        tenant_id
        if isinstance(tenant_id, uuid.UUID)
        else uuid.UUID(str(tenant_id))
    )
    asyncio.run(
        claim_and_run_due_schedules(
            session,
            resolved_tenant,
            runtime=HttpAgentScopeRuntimeClient(),
            gateway=HttpGatewayModelClient(),
            worker_id=f"synapse-worker:{os.getpid()}",
            close_session_between_calls=True,
        )
    )
