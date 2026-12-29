"""Standard Operating Procedure (SOP) CRUD and persistent AgentScope runner."""

from __future__ import annotations

import asyncio
import logging
import re
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlmodel import Session, col, select

from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
)
from app.modules.agentscope.application.session_service import SessionService
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
    ResourceNotFoundError,
    can_read_scoped_resource,
    can_write_scoped_resource,
)
from app.modules.agentscope.domain.sop_contracts import (
    SOPCreateRequest,
    SOPPublic,
    SOPRunCreateRequest,
    SOPRunPublic,
    SOPStepSpec,
    SOPStepState,
    SOPUpdateRequest,
    SOPVerdictRequest,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.infrastructure.persistence.sop_models import (
    RuntimeSOP,
    RuntimeSOPRun,
)
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork

logger = logging.getLogger(__name__)
_VERDICT_PASS_RE = re.compile(r"^\s*\[?\s*(PASS|APPROVED|通过)\s*\]?", re.IGNORECASE)
_VERDICT_REJECT_RE = re.compile(
    r"^\s*\[?\s*(REJECT|REJECTED|FAIL|FAILED|拒绝|退回|不通过)\s*\]?", re.IGNORECASE
)


def _now() -> datetime:
    return datetime.now(UTC)


def _now_iso() -> str:
    return _now().isoformat()


def _parse_uuid(value: str | None) -> uuid.UUID | None:
    if not value:
        return None
    try:
        return uuid.UUID(value)
    except ValueError:
        return None


def parse_verdict_text(text: str) -> tuple[bool, str]:
    """Parse structured verifier output: expects PASS or REJECT header."""
    cleaned = (text or "").strip()
    if _VERDICT_PASS_RE.match(cleaned):
        return True, cleaned
    if _VERDICT_REJECT_RE.match(cleaned):
        return False, cleaned
    upper = cleaned.upper()
    if "PASS" in upper[:80] and "REJECT" not in upper[:80]:
        return True, cleaned
    if "通过" in cleaned[:40] and "不通过" not in cleaned[:40] and "退回" not in cleaned[:40]:
        return True, cleaned
    return False, cleaned


async def run_agent_turn(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    sessions: SessionService,
    runtime: AgentRuntimePort,
    session_id: uuid.UUID,
    content: str,
    request_id: str,
    timeout_seconds: float = 120.0,
) -> str:
    """Send a prompt to an AgentScope session and wait for the completed assistant text."""
    native_session, native_agent, _, _, _, _ = sessions._prepare_runtime_session_call(
        db_session, workspace=workspace, session_id=session_id
    )
    ctx = sessions._runtime_ctx(workspace=workspace, request_id=request_id)
    async with asyncio.timeout(timeout_seconds):
        queued = await sessions.send_message(
            db_session,
            workspace=workspace,
            session_id=session_id,
            content=content,
            sender_name=None,
            request_id=request_id,
        )
        if queued.get("status") != "queued":
            raise RuntimeError("AgentScope input was not queued")
        input_msg_id = queued["input_message_id"]
        while True:
            await asyncio.sleep(0.35)
            receipt = await runtime.get_session_input_result(
                ctx, native_session, input_msg_id, runtime_agent_id=native_agent
            )
            state = receipt.get("state")
            if state == "finished":
                messages = await runtime.list_session_messages(
                    ctx, native_session, runtime_agent_id=native_agent
                )
                reply = next(
                    (
                        m
                        for m in messages
                        if m.id == receipt.get("reply_id") and m.role == "assistant"
                    ),
                    None,
                )
                if reply is None:
                    raise RuntimeError("Agent turn finished without an assistant reply")
                text = "\n".join(
                    block["text"]
                    for block in reply.content
                    if block.get("type") == "text" and isinstance(block.get("text"), str)
                ).strip()
                if not text:
                    raise RuntimeError("Agent turn produced an empty text reply")
                return text[:16000]
            if state == "reply":
                status = await runtime.get_session_status(
                    ctx, native_session, runtime_agent_id=native_agent
                )
                if status in {"awaiting_permission", "awaiting_external_result"}:
                    await runtime.interrupt_session(
                        ctx, native_session, runtime_agent_id=native_agent
                    )
                    raise RuntimeError("Agent step paused awaiting manual tool approval")


def _to_sop_public(
    row: RuntimeSOP,
    *,
    workspace: WorkspaceContext,
    has_configure: bool,
    is_workspace_writable: bool,
) -> SOPPublic:
    writable = can_write_scoped_resource(
        row.resource_scope,
        owner_user_id=row.owner_user_id,
        actor_user_id=workspace.user_id,
        has_write_permission=has_configure,
        is_workspace_writable=is_workspace_writable,
    )
    return SOPPublic(
        id=row.id,
        tenant_id=row.tenant_id,
        workspace_id=row.workspace_id,
        owner_user_id=row.owner_user_id,
        owner_display_name=row.owner_display_name,
        scope="workspace" if row.resource_scope == "workspace" else "personal",
        name=row.name,
        description=row.description,
        workspace_grain="per_session_key"
        if row.workspace_grain == "per_session_key"
        else "run",
        steps=[SOPStepSpec.model_validate(s) for s in (row.steps_json or [])],
        status=row.status,
        version=row.version,
        can_edit=writable,
        can_delete=writable,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _to_run_public(row: RuntimeSOPRun, *, sop_name: str = "") -> SOPRunPublic:
    return SOPRunPublic(
        id=row.id,
        sop_id=row.sop_id,
        sop_name=sop_name,
        owner_user_id=row.owner_user_id,
        owner_display_name=row.owner_display_name,
        title=row.title,
        input_text=row.input_text,
        credential_id=row.credential_id,
        model=row.model,
        phase=row.phase,  # type: ignore[arg-type]
        current_step_index=row.current_step_index,
        steps_state=[
            SOPStepState.model_validate(s) for s in (row.steps_state_json or [])
        ],
        final_output=row.final_output,
        last_error=row.last_error,
        started_at=row.started_at,
        finished_at=row.finished_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _assert_agents_visible(
    db_session: Session, workspace: WorkspaceContext, steps: list[SOPStepSpec]
) -> None:
    agent_ids = set()
    for step in steps:
        agent_ids.add(step.executor_agent_id)
        if step.verifier_kind == "agent" and step.verifier_agent_id:
            agent_ids.add(step.verifier_agent_id)
    if not agent_ids:
        return
    rows = db_session.exec(
        select(RuntimeResource).where(
            col(RuntimeResource.id).in_(list(agent_ids)),
            RuntimeResource.resource_type == "agent",
            RuntimeResource.status == "active",
        )
    ).all()
    visible = {
        r.id
        for r in rows
        if can_read_scoped_resource(
            r.resource_scope,
            owner_user_id=r.owner_user_id,
            actor_user_id=workspace.user_id,
        )
    }
    missing = agent_ids - visible
    if missing:
        raise AgentScopeValidationError(
            "部分步骤引用的智能体不存在或无权访问",
            code="SOP_AGENT_UNAVAILABLE",
        )


def list_sops(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    scope: str | None = None,
    q: str | None = None,
    has_configure: bool = False,
    is_workspace_writable: bool = False,
) -> list[SOPPublic]:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        stmt = select(RuntimeSOP).where(RuntimeSOP.status == "active")
        if scope == "workspace":
            stmt = stmt.where(RuntimeSOP.resource_scope == "workspace")
        elif scope == "personal":
            stmt = stmt.where(
                RuntimeSOP.resource_scope == "personal",
                RuntimeSOP.owner_user_id == workspace.user_id,
            )
        else:
            stmt = stmt.where(
                (RuntimeSOP.resource_scope == "workspace")
                | (
                    (RuntimeSOP.resource_scope == "personal")
                    & (RuntimeSOP.owner_user_id == workspace.user_id)
                )
            )
        if q and q.strip():
            pattern = f"%{q.strip()}%"
            stmt = stmt.where(
                col(RuntimeSOP.name).ilike(pattern)
                | col(RuntimeSOP.description).ilike(pattern)
            )
        rows = db_session.exec(
            stmt.order_by(col(RuntimeSOP.updated_at).desc())
        ).all()
        return [
            _to_sop_public(
                r,
                workspace=workspace,
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )
            for r in rows
        ]


def _get_visible_sop(
    db_session: Session, workspace: WorkspaceContext, sop_id: uuid.UUID
) -> RuntimeSOP:
    row = db_session.get(RuntimeSOP, sop_id)
    if (
        row is None
        or row.status != "active"
        or not can_read_scoped_resource(
            row.resource_scope,
            owner_user_id=row.owner_user_id,
            actor_user_id=workspace.user_id,
        )
    ):
        raise ResourceNotFoundError("未找到该 SOP 流程或无权访问", code="SOP_NOT_FOUND")
    return row


def get_sop(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    sop_id: uuid.UUID,
    has_configure: bool = False,
    is_workspace_writable: bool = False,
) -> SOPPublic:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        row = _get_visible_sop(db_session, workspace, sop_id)
        return _to_sop_public(
            row,
            workspace=workspace,
            has_configure=has_configure,
            is_workspace_writable=is_workspace_writable,
        )


def create_sop(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    body: SOPCreateRequest,
    owner_display_name: str,
    has_configure: bool,
    is_workspace_writable: bool,
) -> SOPPublic:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        _assert_agents_visible(db_session, workspace, body.steps)
        now = _now()
        row = RuntimeSOP(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_user_id=workspace.user_id,
            owner_display_name=owner_display_name,
            resource_scope=body.scope,
            name=body.name.strip(),
            description=body.description.strip(),
            workspace_grain=body.workspace_grain,
            steps_json=[s.model_dump(mode="json") for s in body.steps],
            status="active",
            version=1,
            created_at=now,
            updated_at=now,
        )
        db_session.add(row)
        db_session.commit()
        db_session.refresh(row)
        return _to_sop_public(
            row,
            workspace=workspace,
            has_configure=has_configure,
            is_workspace_writable=is_workspace_writable,
        )


def update_sop(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    sop_id: uuid.UUID,
    body: SOPUpdateRequest,
    has_configure: bool,
    is_workspace_writable: bool,
) -> SOPPublic:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        row = _get_visible_sop(db_session, workspace, sop_id)
        if not can_write_scoped_resource(
            row.resource_scope,
            owner_user_id=row.owner_user_id,
            actor_user_id=workspace.user_id,
            has_write_permission=has_configure,
            is_workspace_writable=is_workspace_writable,
        ):
            raise AgentScopeValidationError(
                "没有权限修改该 SOP 流程", code="SOP_FORBIDDEN"
            )
        if body.steps is not None:
            _assert_agents_visible(db_session, workspace, body.steps)
            row.steps_json = [s.model_dump(mode="json") for s in body.steps]
        if body.name is not None:
            row.name = body.name.strip()
        if body.description is not None:
            row.description = body.description.strip()
        if body.scope is not None:
            row.resource_scope = body.scope
        if body.workspace_grain is not None:
            row.workspace_grain = body.workspace_grain
        row.version += 1
        row.updated_at = _now()
        db_session.add(row)
        db_session.commit()
        db_session.refresh(row)
        return _to_sop_public(
            row,
            workspace=workspace,
            has_configure=has_configure,
            is_workspace_writable=is_workspace_writable,
        )


def delete_sop(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    sop_id: uuid.UUID,
    has_configure: bool,
    is_workspace_writable: bool,
) -> None:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        row = _get_visible_sop(db_session, workspace, sop_id)
        if not can_write_scoped_resource(
            row.resource_scope,
            owner_user_id=row.owner_user_id,
            actor_user_id=workspace.user_id,
            has_write_permission=has_configure,
            is_workspace_writable=is_workspace_writable,
        ):
            raise AgentScopeValidationError(
                "没有权限删除该 SOP 流程", code="SOP_FORBIDDEN"
            )
        db_session.delete(row)
        db_session.commit()


def list_runs(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    sop_id: uuid.UUID,
) -> list[SOPRunPublic]:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        sop = _get_visible_sop(db_session, workspace, sop_id)
        rows = db_session.exec(
            select(RuntimeSOPRun)
            .where(RuntimeSOPRun.sop_id == sop_id)
            .order_by(col(RuntimeSOPRun.created_at).desc())
            .limit(50)
        ).all()
        return [_to_run_public(r, sop_name=sop.name) for r in rows]


def get_run(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    run_id: uuid.UUID,
) -> SOPRunPublic:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        run = db_session.get(RuntimeSOPRun, run_id)
        if run is None:
            raise ResourceNotFoundError("未找到 SOP 运行记录", code="SOP_RUN_NOT_FOUND")
        sop = _get_visible_sop(db_session, workspace, run.sop_id)
        return _to_run_public(run, sop_name=sop.name)


def create_run(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    sop_id: uuid.UUID,
    body: SOPRunCreateRequest,
    owner_display_name: str,
) -> tuple[SOPRunPublic, list[SOPStepSpec]]:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        sop = _get_visible_sop(db_session, workspace, sop_id)
        steps = [SOPStepSpec.model_validate(s) for s in (sop.steps_json or [])]
        if not steps:
            raise AgentScopeValidationError("SOP 至少需要一个步骤", code="SOP_EMPTY_STEPS")
        now = _now()
        states = [
            SOPStepState(
                step_id=s.id,
                subject=s.subject,
                verifier_kind=s.verifier_kind,
                executor_agent_id=str(s.executor_agent_id),
                verifier_agent_id=str(s.verifier_agent_id)
                if s.verifier_agent_id
                else None,
                max_attempts=s.max_attempts,
            ).model_dump(mode="json")
            for s in steps
        ]
        run = RuntimeSOPRun(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            sop_id=sop.id,
            owner_user_id=workspace.user_id,
            owner_display_name=owner_display_name,
            title=body.title.strip() or f"{sop.name} · {now.strftime('%m-%d %H:%M')}",
            input_text=body.input_text.strip(),
            credential_id=body.credential_id,
            model=body.model.strip() if body.model else None,
            phase="running",
            current_step_index=0,
            steps_state_json=states,
            session_map_json={},
            started_at=now,
            created_at=now,
            updated_at=now,
        )
        db_session.add(run)
        db_session.commit()
        db_session.refresh(run)
        return _to_run_public(run, sop_name=sop.name), steps


async def _ensure_session(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    sessions: SessionService,
    session_map: dict[str, str],
    credential_id: uuid.UUID | None,
    model: str | None,
    owner_display_name: str,
    agent_id: uuid.UUID,
    session_key: str,
    label: str,
    request_id: str,
) -> tuple[uuid.UUID, dict[str, str]]:
    key = f"{agent_id}:{session_key}"
    existing = _parse_uuid(session_map.get(key))
    if existing is not None:
        return existing, session_map
    view = await sessions.create_session(
        db_session,
        workspace=workspace,
        name=f"SOP · {label[:60]}",
        agent_id=agent_id,
        credential_id=credential_id,
        model=model,
        owner_display_name=owner_display_name,
        request_id=request_id,
    )
    updated_map = dict(session_map)
    updated_map[key] = str(view.id)
    return view.id, updated_map


def _build_step_prompt(
    input_text: str,
    step: SOPStepSpec,
    step_idx: int,
    states: list[dict[str, Any]],
    feedback: str = "",
) -> str:
    parts = [
        f"你正在执行 SOP 流程的第 {step_idx + 1} 步：{step.subject}",
        f"步骤目标：{step.description}" if step.description else "",
        f"\n【任务输入】\n{input_text}",
    ]
    if step_idx > 0:
        prev_blocks = []
        for idx in range(step_idx):
            prev = states[idx]
            if prev.get("output"):
                prev_blocks.append(
                    f"### 第 {idx + 1} 步：{prev['subject']}\n{prev['output'][:4000]}"
                )
        if prev_blocks:
            parts.append("\n【前序步骤产出】\n" + "\n\n".join(prev_blocks))
    if feedback:
        parts.append(f"\n【上轮退回修改意见（请务必修正）】\n{feedback}")
    parts.append("\n请直接输出本步骤完整结果。")
    return "\n".join(p for p in parts if p)


async def advance_sop_run(
    bind: Any,
    workspace: WorkspaceContext,
    run_id: uuid.UUID,
    runtime: AgentRuntimePort,
    gateway: GatewayModelClient,
    request_id: str,
    *,
    retry_feedback: str = "",
) -> None:
    """Execute steps of a SOP run until completion, human sign-off pause, failure, or cancel."""
    sessions = SessionService(runtime=runtime, gateway=gateway)
    feedback = retry_feedback
    with Session(bind) as db_session:
        try:
            while True:
                with WorkspaceUnitOfWork(
                    session=db_session,
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                ):
                    run = db_session.get(RuntimeSOPRun, run_id)
                    if run is None or run.phase in {"cancelled", "completed", "failed"}:
                        return
                    sop = db_session.get(RuntimeSOP, run.sop_id)
                    if sop is None:
                        run.phase = "failed"
                        run.last_error = "SOP definition was deleted"
                        run.finished_at = _now()
                        db_session.add(run)
                        db_session.commit()
                        return
                    steps = [SOPStepSpec.model_validate(s) for s in (sop.steps_json or [])]
                    idx = run.current_step_index
                    states = [dict(s) for s in (run.steps_state_json or [])]
                    if idx >= len(steps):
                        run.phase = "completed"
                        run.final_output = (
                            states[-1].get("output", "") if states else ""
                        )
                        run.finished_at = _now()
                        run.updated_at = _now()
                        db_session.add(run)
                        db_session.commit()
                        return

                    step = steps[idx]
                    state = states[idx]
                    if state.get("attempts", 0) >= step.max_attempts:
                        state["status"] = "failed"
                        state["error"] = f"已达到最大重试次数 ({step.max_attempts})"
                        state["finished_at"] = _now_iso()
                        run.phase = "failed"
                        run.last_error = state["error"]
                        run.steps_state_json = states
                        run.finished_at = _now()
                        run.updated_at = _now()
                        db_session.add(run)
                        db_session.commit()
                        return

                    sop_name = sop.name
                    run_input_text = run.input_text
                    run_cred_id = run.credential_id
                    run_model = run.model
                    run_owner_name = run.owner_display_name
                    session_map = dict(run.session_map_json or {})
                    attempt_no = int(state.get("attempts", 0)) + 1
                    state["status"] = "running"
                    state["attempts"] = attempt_no
                    state["started_at"] = state.get("started_at") or _now_iso()
                    state["verdict"] = "pending"
                    state["error"] = None
                    run.phase = "running"
                    run.steps_state_json = states
                    run.updated_at = _now()
                    db_session.add(run)
                    db_session.commit()

                # Execute agent outside RLS lock using plain values
                exec_session_id, session_map = await _ensure_session(
                    db_session,
                    workspace=workspace,
                    sessions=sessions,
                    session_map=session_map,
                    credential_id=run_cred_id,
                    model=run_model,
                    owner_display_name=run_owner_name,
                    agent_id=step.executor_agent_id,
                    session_key=step.executor_session_key,
                    label=f"{sop_name} / {step.subject}",
                    request_id=f"{request_id}-s{idx}-a{attempt_no}",
                )
                with WorkspaceUnitOfWork(
                    session=db_session,
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                ):
                    refreshed = db_session.get(RuntimeSOPRun, run_id)
                    if refreshed is None or refreshed.phase == "cancelled":
                        return
                    refreshed.session_map_json = dict(session_map)
                    cur_states = [dict(s) for s in (refreshed.steps_state_json or [])]
                    cur_states[idx]["session_id"] = str(exec_session_id)
                    refreshed.steps_state_json = cur_states
                    db_session.add(refreshed)
                    db_session.commit()

                prompt = _build_step_prompt(
                    run_input_text, step, idx, cur_states, feedback=feedback
                )
                output = await run_agent_turn(
                    db_session,
                    workspace=workspace,
                    sessions=sessions,
                    runtime=runtime,
                    session_id=exec_session_id,
                    content=prompt,
                    request_id=f"{request_id}-exec-{idx}-{attempt_no}",
                )

                # Save executor output & handle verifier
                with WorkspaceUnitOfWork(
                    session=db_session,
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                ):
                    run = db_session.get(RuntimeSOPRun, run_id)
                    if run is None or run.phase == "cancelled":
                        return
                    states = [dict(s) for s in (run.steps_state_json or [])]
                    states[idx]["output"] = output
                    if step.verifier_kind == "human":
                        states[idx]["status"] = "waiting_human"
                        run.phase = "waiting_human"
                        run.steps_state_json = states
                        run.updated_at = _now()
                        db_session.add(run)
                        db_session.commit()
                        return
                    if step.verifier_kind == "none":
                        states[idx]["status"] = "approved"
                        states[idx]["verdict"] = "approved"
                        states[idx]["finished_at"] = _now_iso()
                        run.steps_state_json = states
                        run.current_step_index = idx + 1
                        run.updated_at = _now()
                        feedback = ""
                        if run.current_step_index >= len(steps):
                            run.phase = "completed"
                            run.final_output = output
                            run.finished_at = _now()
                            db_session.add(run)
                            db_session.commit()
                            return
                        db_session.add(run)
                        db_session.commit()
                        continue
                    run.steps_state_json = states
                    db_session.add(run)
                    db_session.commit()

                # AgentVerifier path
                assert step.verifier_agent_id is not None
                ver_session_id, session_map = await _ensure_session(
                    db_session,
                    workspace=workspace,
                    sessions=sessions,
                    session_map=session_map,
                    credential_id=run_cred_id,
                    model=run_model,
                    owner_display_name=run_owner_name,
                    agent_id=step.verifier_agent_id,
                    session_key=step.verifier_session_key,
                    label=f"验收 · {step.subject}",
                    request_id=f"{request_id}-ver-{idx}-{attempt_no}",
                )
                ver_prompt = (
                    f"你是 SOP 验收官，请严格评审以下产出是否满足要求。\n"
                    f"步骤名称：{step.subject}\n"
                    f"步骤目标：{step.description}\n"
                    f"验收标准：{step.verifier_criteria or '内容完整、逻辑清晰、直接可用。'}\n\n"
                    f"【执行产出】\n{output}\n\n"
                    "请严格在第一行输出 `PASS` 或 `REJECT`，并在第二行起给出简短评审意见。"
                )
                ver_text = await run_agent_turn(
                    db_session,
                    workspace=workspace,
                    sessions=sessions,
                    runtime=runtime,
                    session_id=ver_session_id,
                    content=ver_prompt,
                    request_id=f"{request_id}-vercall-{idx}-{attempt_no}",
                )
                approved, comment = parse_verdict_text(ver_text)

                with WorkspaceUnitOfWork(
                    session=db_session,
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                ):
                    run = db_session.get(RuntimeSOPRun, run_id)
                    if run is None or run.phase == "cancelled":
                        return
                    run.session_map_json = dict(session_map)
                    states = [dict(s) for s in (run.steps_state_json or [])]
                    states[idx]["verifier_session_id"] = str(ver_session_id)
                    states[idx]["verdict_comment"] = comment[:4000]
                    if approved:
                        states[idx]["status"] = "approved"
                        states[idx]["verdict"] = "approved"
                        states[idx]["finished_at"] = _now_iso()
                        run.steps_state_json = states
                        run.current_step_index = idx + 1
                        feedback = ""
                        if run.current_step_index >= len(steps):
                            run.phase = "completed"
                            run.final_output = output
                            run.finished_at = _now()
                    else:
                        states[idx]["status"] = "rejected"
                        states[idx]["verdict"] = "rejected"
                        feedback = comment
                        if states[idx]["attempts"] >= step.max_attempts:
                            states[idx]["status"] = "failed"
                            states[idx]["error"] = (
                                f"验收未通过且已耗尽重试次数 ({step.max_attempts})"
                            )
                            states[idx]["finished_at"] = _now_iso()
                            run.phase = "failed"
                            run.last_error = states[idx]["error"]
                            run.finished_at = _now()
                    run.steps_state_json = states
                    run.updated_at = _now()
                    db_session.add(run)
                    db_session.commit()
                    if run.phase in {"completed", "failed"}:
                        return
        except (AgentScopeError, RuntimeError, TimeoutError, ValueError) as exc:
            logger.warning("SOP run %s failed: %s", run_id, exc)
            try:
                with WorkspaceUnitOfWork(
                    session=db_session,
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                ):
                    run = db_session.get(RuntimeSOPRun, run_id)
                    if run is not None and run.phase not in {"cancelled", "completed"}:
                        states = [dict(s) for s in (run.steps_state_json or [])]
                        idx = min(run.current_step_index, max(len(states) - 1, 0))
                        if states:
                            states[idx]["status"] = "failed"
                            states[idx]["error"] = str(exc)[:500]
                            states[idx]["finished_at"] = _now_iso()
                        run.phase = "failed"
                        run.last_error = str(exc)[:500]
                        run.steps_state_json = states
                        run.finished_at = _now()
                        run.updated_at = _now()
                        db_session.add(run)
                        db_session.commit()
            except Exception:
                logger.exception("Failed to record SOP failure state")
        except Exception:
            logger.exception("Unexpected error in SOP run %s", run_id)
            try:
                with WorkspaceUnitOfWork(
                    session=db_session,
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                ):
                    run = db_session.get(RuntimeSOPRun, run_id)
                    if run is not None and run.phase not in {"cancelled", "completed"}:
                        run.phase = "failed"
                        run.last_error = "SOP 执行发生内部异常"
                        run.finished_at = _now()
                        run.updated_at = _now()
                        db_session.add(run)
                        db_session.commit()
            except Exception:
                logger.exception("Failed to record unexpected SOP error")


def apply_human_verdict(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    run_id: uuid.UUID,
    body: SOPVerdictRequest,
) -> tuple[SOPRunPublic, bool, str]:
    """Apply a human verdict. Returns (updated_run, should_resume, retry_feedback)."""
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        run = db_session.get(RuntimeSOPRun, run_id)
        if run is None:
            raise ResourceNotFoundError("未找到 SOP 运行记录", code="SOP_RUN_NOT_FOUND")
        sop = _get_visible_sop(db_session, workspace, run.sop_id)
        if run.phase != "waiting_human":
            raise AgentScopeValidationError(
                "当前运行不在等待人工签核状态", code="SOP_NOT_WAITING_HUMAN"
            )
        steps = [SOPStepSpec.model_validate(s) for s in (sop.steps_json or [])]
        idx = run.current_step_index
        states = [dict(s) for s in (run.steps_state_json or [])]
        comment = body.comment.strip()
        states[idx]["verdict_comment"] = comment
        should_resume = False
        feedback = ""
        if body.approved:
            states[idx]["status"] = "approved"
            states[idx]["verdict"] = "approved"
            states[idx]["finished_at"] = _now_iso()
            run.current_step_index = idx + 1
            if run.current_step_index >= len(steps):
                run.phase = "completed"
                run.final_output = states[idx].get("output", "")
                run.finished_at = _now()
            else:
                run.phase = "running"
                should_resume = True
        else:
            states[idx]["status"] = "rejected"
            states[idx]["verdict"] = "rejected"
            if states[idx]["attempts"] >= steps[idx].max_attempts:
                states[idx]["status"] = "failed"
                states[idx]["error"] = (
                    f"人工退回且已耗尽重试次数 ({steps[idx].max_attempts})"
                )
                states[idx]["finished_at"] = _now_iso()
                run.phase = "failed"
                run.last_error = states[idx]["error"]
                run.finished_at = _now()
            else:
                run.phase = "running"
                should_resume = True
                feedback = comment or "人工评审退回，请优化后重新提交。"
        run.steps_state_json = states
        run.updated_at = _now()
        db_session.add(run)
        db_session.commit()
        db_session.refresh(run)
        return _to_run_public(run, sop_name=sop.name), should_resume, feedback


def cancel_run(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    run_id: uuid.UUID,
) -> SOPRunPublic:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        run = db_session.get(RuntimeSOPRun, run_id)
        if run is None:
            raise ResourceNotFoundError("未找到 SOP 运行记录", code="SOP_RUN_NOT_FOUND")
        sop = _get_visible_sop(db_session, workspace, run.sop_id)
        if run.phase in {"completed", "failed", "cancelled"}:
            return _to_run_public(run, sop_name=sop.name)
        run.phase = "cancelled"
        run.finished_at = _now()
        run.updated_at = _now()
        db_session.add(run)
        db_session.commit()
        db_session.refresh(run)
        return _to_run_public(run, sop_name=sop.name)


def delete_run(
    db_session: Session,
    *,
    workspace: WorkspaceContext,
    run_id: uuid.UUID,
) -> None:
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        run = db_session.get(RuntimeSOPRun, run_id)
        if run is None:
            raise ResourceNotFoundError("未找到 SOP 运行记录", code="SOP_RUN_NOT_FOUND")
        _get_visible_sop(db_session, workspace, run.sop_id)
        db_session.delete(run)
        db_session.commit()
