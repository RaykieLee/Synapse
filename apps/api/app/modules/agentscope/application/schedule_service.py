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
    ensure_workspace_route_credential,
    is_workspace_route_credential,
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
)
from app.modules.agentscope.application.session_service import SessionService
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeValidationError,
    PermissionDeniedError,
    ResourceConflictError,
    ResourceNotFoundError,
    can_read_scoped_resource,
    resolve_request_id,
)
from app.modules.agentscope.domain.schedule_timing import next_schedule_run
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
    cron_expr: str | None
    timezone: str
    session_mode: str
    bound_session_id: uuid.UUID | None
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
    session_id: uuid.UUID | None = None


@dataclass(frozen=True, slots=True)
class _PreparedExecution:
    schedule_id: uuid.UUID
    dispatch_id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    name: str
    owner_display_name: str
    prompt: str
    model: str
    agent_id: uuid.UUID
    runtime_agent_id: str
    credential_id: uuid.UUID
    bound_session_id: uuid.UUID | None
    session_mode: str
    lease_owner: str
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
            select(RuntimeSchedule).where(
                RuntimeSchedule.id == schedule_id,
                RuntimeSchedule.tenant_id == workspace.tenant_id,
                RuntimeSchedule.workspace_id == workspace.workspace_id,
            )
        ).first()
        if record is None or record.owner_user_id != workspace.user_id:
            raise ResourceNotFoundError(
                "该定时任务不存在、已被删除，或不属于当前账号与工作空间",
                code="SCHEDULE_NOT_FOUND",
            )
        return record

    @staticmethod
    def _lease_active(record: RuntimeSchedule, now: datetime) -> bool:
        until = record.lease_until
        return (
            until is not None
            and (until if until.tzinfo else until.replace(tzinfo=UTC)) > now
        )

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
            cron_expr=record.cron_expr,
            timezone=record.timezone,
            session_mode=record.session_mode,
            bound_session_id=record.bound_session_id,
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
                    .where(
                        RuntimeSchedule.owner_user_id == workspace.user_id,
                        RuntimeSchedule.tenant_id == workspace.tenant_id,
                        RuntimeSchedule.workspace_id == workspace.workspace_id,
                    )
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
        cron_expr: str | None = None,
        timezone: str = "UTC",
        session_mode: str = "stateless",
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
        now = datetime.now(UTC)
        next_run_at = next_schedule_run(
            now,
            interval_minutes=interval_minutes,
            cron_expr=cron_expr,
            timezone=timezone,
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
                cron_expr=cron_expr,
                timezone=timezone,
                session_mode=session_mode,
                next_run_at=next_run_at,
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
        cron_expr: str | None = None,
        timezone: str | None = None,
        session_mode: str | None = None,
        fields_set: set[str] | None = None,
        runtime: AgentRuntimePort | None = None,
        request_id: str = "",
    ) -> ScheduleView:
        managed_cred_id: uuid.UUID | None = None
        if (
            fields_set is not None
            and "credential_id" in fields_set
            and credential_id is None
        ):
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
            db_session.refresh(record, with_for_update=True)
            now = datetime.now(UTC)
            if self._lease_active(record, now):
                raise ResourceConflictError("任务正在执行", code="PREVIOUS_RUN_ACTIVE")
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

            next_cron = (
                cron_expr
                if cron_expr is not None or "cron_expr" in (fields_set or ())
                else record.cron_expr
            )
            next_zone = timezone if timezone is not None else record.timezone
            next_mode = session_mode or record.session_mode
            timing_changed = (next_cron, next_zone, next_interval) != (
                record.cron_expr,
                record.timezone,
                record.interval_minutes,
            )
            if timing_changed or enabled is True:
                record.next_run_at = next_schedule_run(
                    now,
                    interval_minutes=next_interval,
                    cron_expr=next_cron,
                    timezone=next_zone,
                )
            if (next_mode, agent.id, cred.id, cleaned_model) != (
                record.session_mode,
                record.agent_id,
                record.credential_id,
                record.model,
            ):
                record.bound_session_id = None
            record.cron_expr = next_cron
            record.timezone = next_zone
            record.session_mode = next_mode
            if enabled is not None:
                record.enabled = enabled
                record.status = "active" if enabled else "paused"
                if enabled:
                    record.status_reason = ""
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
            db_session.refresh(record, with_for_update=True)
            if self._lease_active(record, datetime.now(UTC)):
                raise ResourceConflictError("任务正在执行", code="PREVIOUS_RUN_ACTIVE")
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
                    session_id=r.session_id,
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
        worker_id = f"manual:{uuid.uuid4()}"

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
                .execution_options(synchronize_session=False)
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
                name=record.name,
                owner_display_name=record.owner_display_name,
                prompt=record.prompt,
                model=cleaned_model,
                agent_id=agent.id,
                runtime_agent_id=agent.runtime_resource_id,
                credential_id=cred.id,
                bound_session_id=record.bound_session_id,
                session_mode=record.session_mode,
                lease_owner=worker_id,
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
    sessions = SessionService(runtime=runtime, gateway=gateway)
    runtime_session_id: str | None = None
    session_id = (
        prepared.bound_session_id if prepared.session_mode == "stateful" else None
    )
    error_message: str | None = None
    final_status = "succeeded"
    try:
        if session_id is not None:
            with WorkspaceUnitOfWork(
                db_session,
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
            ):
                bound = db_session.exec(
                    select(RuntimeResource).where(
                        RuntimeResource.id == session_id,
                        RuntimeResource.tenant_id == workspace.tenant_id,
                        RuntimeResource.workspace_id == workspace.workspace_id,
                        RuntimeResource.resource_type == "session",
                        RuntimeResource.resource_scope == "personal",
                        RuntimeResource.owner_user_id == workspace.user_id,
                        RuntimeResource.status == "active",
                    )
                ).first()
                binding = bound.config_json if bound else {}
                if (
                    binding.get("agent_id"),
                    binding.get("credential_id")
                    or binding.get("managed_credential_id"),
                    binding.get("model"),
                ) != (
                    str(prepared.agent_id),
                    str(prepared.credential_id),
                    prepared.model,
                ):
                    session_id = None
                elif bound:
                    runtime_session_id = bound.runtime_resource_id
            db_session.close()
        if session_id is None:
            view = await sessions.create_session(
                db_session,
                workspace=workspace,
                name=prepared.name,
                agent_id=prepared.agent_id,
                credential_id=prepared.credential_id,
                model=prepared.model,
                owner_display_name=prepared.owner_display_name,
                request_id=prepared.request_id,
            )
            session_id = view.id
            runtime_session_id, _, _, _, _, _ = sessions._prepare_runtime_session_call(
                db_session, workspace=workspace, session_id=session_id
            )
        ctx = sessions._runtime_ctx(workspace=workspace, request_id=prepared.request_id)
        async with asyncio.timeout(120):
            result = await sessions.send_message(
                db_session,
                workspace=workspace,
                session_id=session_id,
                content=prepared.prompt,
                sender_name="schedule",
                request_id=prepared.request_id,
            )
            if result.get("status") == "queued":
                input_id = result["input_message_id"]
                while True:
                    await asyncio.sleep(0.35)
                    receipt = await runtime.get_session_input_result(
                        ctx,
                        runtime_session_id,
                        input_id,
                        runtime_agent_id=prepared.runtime_agent_id,
                    )
                    if receipt.get("state") == "finished":
                        reply_id = receipt.get("reply_id")
                        history = await runtime.list_session_messages(
                            ctx,
                            runtime_session_id,
                            runtime_agent_id=prepared.runtime_agent_id,
                        )
                        reply = next(
                            (
                                m
                                for m in history
                                if m.id == reply_id and m.role == "assistant"
                            ),
                            None,
                        )
                        if reply is None or reply.finished_reason != "completed":
                            raise RuntimeError("Scheduled reply did not complete")
                        break
                    if receipt.get("state") == "reply":
                        status = await runtime.get_session_status(
                            ctx,
                            runtime_session_id,
                            runtime_agent_id=prepared.runtime_agent_id,
                        )
                        if status in {
                            "awaiting_permission",
                            "awaiting_external_result",
                        }:
                            raise RuntimeError("Scheduled session requires attention")
    except Exception as exc:
        logger.warning(
            "Schedule %s run %s failed (%s)",
            prepared.schedule_id,
            prepared.request_id,
            type(exc).__name__,
        )
        final_status = "failed"
        error_message = "定时执行失败或需要人工处理。请查看关联会话。"
    finally:
        db_session.close()

    finished_at = datetime.now(UTC)
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=prepared.tenant_id,
        workspace_id=prepared.workspace_id,
    ):
        dispatch = db_session.get(RuntimeScheduleDispatch, prepared.dispatch_id)
        schedule = db_session.get(RuntimeSchedule, prepared.schedule_id)
        if schedule is not None and schedule.lease_owner == prepared.lease_owner:
            if schedule.session_mode == "stateful" and runtime_session_id is not None:
                schedule.bound_session_id = session_id
            schedule.last_run_at = finished_at
            schedule.last_run_status = final_status
            schedule.last_error = error_message
            if prepared.trigger_kind == "scheduled" and schedule.status == "active":
                schedule.next_run_at = next_schedule_run(
                    finished_at,
                    interval_minutes=schedule.interval_minutes,
                    cron_expr=schedule.cron_expr,
                    timezone=schedule.timezone,
                )
            schedule.lease_owner = None
            schedule.lease_until = None
            schedule.updated_at = finished_at
            db_session.add(schedule)
        if dispatch is not None:
            dispatch.status = final_status
            dispatch.runtime_session_id = runtime_session_id
            dispatch.session_id = session_id if runtime_session_id is not None else None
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
                session_id=dispatch.session_id,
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
        lease_owner = f"{worker_id}:{uuid.uuid4().hex}"
        lease_until = datetime.now(UTC) + timedelta(seconds=DEFAULT_LEASE_SECONDS)
        prepared: _PreparedExecution | None = None

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=tenant_id,
            workspace_id=workspace_id,
        ):
            lock_stmt = select(RuntimeSchedule).where(RuntimeSchedule.id == schedule_id)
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
                    RuntimeSchedule.next_run_at <= current_ts,
                    (RuntimeSchedule.lease_until.is_(None))
                    | (RuntimeSchedule.lease_until <= current_ts),
                )
                .execution_options(synchronize_session=False)
                .values(
                    lease_owner=lease_owner,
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
                name=sched.name,
                owner_display_name=sched.owner_display_name,
                prompt=sched.prompt,
                model=sched.model,
                agent_id=agent.id,
                runtime_agent_id=agent.runtime_resource_id,
                credential_id=cred.id,
                bound_session_id=sched.bound_session_id,
                session_mode=sched.session_mode,
                lease_owner=lease_owner,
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
        tenant_id if isinstance(tenant_id, uuid.UUID) else uuid.UUID(str(tenant_id))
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
