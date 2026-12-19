"""Workspace tool risk policy management, audit logging, and HITL approvals."""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlmodel import Session, col, func, select

from app.modules.agentscope.application.credential_service import (
    decode_bound_gateway_key,
    get_actor_runtime_owner,
    push_short_lived_execution_token,
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    RuntimeConfirmResult,
    RuntimeRequestContext,
    RuntimeToolCallPayload,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
    ResourceNotFoundError,
    workspace_owner_id,
)
from app.modules.agentscope.domain.tool_policy import (
    DEFAULT_HIGH_RISK_TOOLS,
    normalize_tool_name,
    validate_tool_action,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
    RuntimeToolAudit,
    RuntimeToolPolicy,
)
from app.platform.web_api import (
    WorkspaceContext,
    WorkspaceUnitOfWork,
    normalize_pagination,
)


@dataclass(frozen=True, slots=True)
class ToolPolicyView:
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    tool_name: str
    action: str
    updated_by: uuid.UUID
    note: str
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class ToolAuditView:
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    actor_user_id: uuid.UUID
    session_id: uuid.UUID | None
    approval_id: str | None
    tool_name: str
    decision: str
    request_id: str
    detail_json: dict[str, Any]
    created_at: datetime


@dataclass(frozen=True, slots=True)
class ToolApprovalOutcome:
    session_id: uuid.UUID
    approval_id: str
    approved: bool
    status: str
    request_id: str
    reply_id: str | None = None
    tool_names: tuple[str, ...] = ()
    rules_saved: bool = False


def build_tool_policy_header_in_uow(db_session: Session) -> str:
    """Serialize current workspace tool policy rules for signed upstream calls."""
    rows = db_session.exec(select(RuntimeToolPolicy)).all()
    rules = {row.tool_name: row.action for row in rows}
    return json.dumps(
        {"v": 1, "rules": rules},
        separators=(",", ":"),
        sort_keys=True,
    )


class ToolPolicyService:
    """Coordinates workspace tool governance rules, audits, and HITL approvals."""

    def list_policies(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
    ) -> tuple[list[ToolPolicyView], list[str]]:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            rows = db_session.exec(
                select(RuntimeToolPolicy).order_by(
                    col(RuntimeToolPolicy.tool_name).asc()
                )
            ).all()
            views = [
                ToolPolicyView(
                    id=r.id,
                    tenant_id=r.tenant_id,
                    workspace_id=r.workspace_id,
                    tool_name=r.tool_name,
                    action=r.action,
                    updated_by=r.updated_by,
                    note=r.note,
                    created_at=r.created_at,
                    updated_at=r.updated_at,
                )
                for r in rows
            ]
            return views, sorted(DEFAULT_HIGH_RISK_TOOLS)

    def upsert_policy(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        tool_name: str,
        action: str,
        note: str = "",
    ) -> ToolPolicyView:
        normalized_name = normalize_tool_name(tool_name)
        normalized_action = validate_tool_action(action)
        now = datetime.now(UTC)

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            existing = db_session.exec(
                select(RuntimeToolPolicy).where(
                    RuntimeToolPolicy.tool_name == normalized_name
                )
            ).first()
            if existing is None:
                record = RuntimeToolPolicy(
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                    tool_name=normalized_name,
                    action=normalized_action,
                    updated_by=workspace.user_id,
                    note=note.strip(),
                    created_at=now,
                    updated_at=now,
                )
            else:
                record = existing
                record.action = normalized_action
                record.updated_by = workspace.user_id
                record.note = note.strip()
                record.updated_at = now

            db_session.add(record)
            db_session.commit()
            db_session.refresh(record)
            return ToolPolicyView(
                id=record.id,
                tenant_id=record.tenant_id,
                workspace_id=record.workspace_id,
                tool_name=record.tool_name,
                action=record.action,
                updated_by=record.updated_by,
                note=record.note,
                created_at=record.created_at,
                updated_at=record.updated_at,
            )

    def delete_policy(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        tool_name: str,
    ) -> None:
        normalized_name = normalize_tool_name(tool_name)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            existing = db_session.exec(
                select(RuntimeToolPolicy).where(
                    RuntimeToolPolicy.tool_name == normalized_name
                )
            ).first()
            if existing is None:
                raise ResourceNotFoundError(
                    "未找到对应的自定义工具风控规则",
                    code="TOOL_POLICY_NOT_FOUND",
                )
            db_session.delete(existing)
            db_session.commit()

    def list_audits(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        tool_name: str | None = None,
        decision: str | None = None,
        request_id: str | None = None,
        from_dt: datetime | None = None,
        to_dt: datetime | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[ToolAuditView], int, int, int]:
        if from_dt is not None and to_dt is not None and from_dt > to_dt:
            raise AgentScopeValidationError(
                "开始时间不能晚于结束时间",
                code="INVALID_AUDIT_TIME_RANGE",
            )
        page, page_size = normalize_pagination(page=page, page_size=page_size)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            filters: list[Any] = []
            if tool_name and tool_name.strip():
                filters.append(
                    col(RuntimeToolAudit.tool_name).ilike(
                        f"%{tool_name.strip()}%"
                    )
                )
            if decision and decision.strip():
                filters.append(
                    RuntimeToolAudit.decision == decision.strip().lower()
                )
            if request_id and request_id.strip():
                filters.append(
                    RuntimeToolAudit.request_id == request_id.strip()
                )
            if from_dt is not None:
                filters.append(RuntimeToolAudit.created_at >= from_dt)
            if to_dt is not None:
                filters.append(RuntimeToolAudit.created_at <= to_dt)

            total = int(
                db_session.exec(
                    select(func.count())
                    .select_from(RuntimeToolAudit)
                    .where(*filters)
                ).one()
            )
            rows = db_session.exec(
                select(RuntimeToolAudit)
                .where(*filters)
                .order_by(col(RuntimeToolAudit.created_at).desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            ).all()
            return (
                [
                    ToolAuditView(
                        id=r.id,
                        tenant_id=r.tenant_id,
                        workspace_id=r.workspace_id,
                        actor_user_id=r.actor_user_id,
                        session_id=r.session_id,
                        approval_id=r.approval_id,
                        tool_name=r.tool_name,
                        decision=r.decision,
                        request_id=r.request_id,
                        detail_json=(
                            dict(r.detail_json)
                            if isinstance(r.detail_json, dict)
                            else {}
                        ),
                        created_at=r.created_at,
                    )
                    for r in rows
                ],
                total,
                page,
                page_size,
            )

    async def submit_approval(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        approval_id: str,
        approved: bool,
        reason: str,
        decision: str,
        reply_id: str,
        tool_calls: Sequence[dict[str, Any]],
        request_id: str,
        runtime: AgentRuntimePort,
        gateway: GatewayModelClient | None = None,
    ) -> ToolApprovalOutcome:
        """Submit a native AgentScope 2.0.13 ``UserConfirmResultEvent``.

        AgentScope 2.0.13 exposes no per-approval endpoint. The decision is
        sent as a ``UserConfirmResultEvent`` input to ``POST /chat/`` which
        the WakeupDispatcher routes to the owning session and resumes.
        """
        cleaned_approval = approval_id.strip()
        if not cleaned_approval or len(cleaned_approval) > 128:
            raise AgentScopeValidationError(
                "审批标识无效", code="INVALID_APPROVAL_ID"
            )
        cleaned_reply_id = (reply_id or "").strip()
        if not cleaned_reply_id or len(cleaned_reply_id) > 128:
            raise AgentScopeValidationError(
                "HITL 审批缺少 reply_id，无法恢复原生工具调用",
                code="INVALID_REPLY_ID",
            )
        if decision not in {"approve", "reject", "allow_always"}:
            raise AgentScopeValidationError(
                "不支持的工具审批决策类型", code="INVALID_APPROVAL_DECISION"
            )
        is_allow_always = decision == "allow_always"
        if is_allow_always and not approved:
            raise AgentScopeValidationError(
                "allow_always 仅适用于允许执行", code="INVALID_APPROVAL_DECISION"
            )
        cleaned_reason = reason.strip()[:500]

        normalized_calls: list[dict[str, Any]] = []
        for raw in tool_calls:
            if not isinstance(raw, dict):
                continue
            call_id = str(raw.get("id") or "").strip()
            call_name = str(raw.get("name") or "").strip()
            if not call_id or not call_name:
                continue
            raw_rules = raw.get("suggested_rules")
            normalized_calls.append(
                {
                    "id": call_id[:128],
                    "name": call_name[:160],
                    "input": str(raw.get("input") or ""),
                    "state": "asking",
                    "suggested_rules": (
                        [rule for rule in raw_rules if isinstance(rule, dict)]
                        if isinstance(raw_rules, list)
                        else None
                    ),
                }
            )
        if not normalized_calls:
            raise AgentScopeValidationError(
                "HITL 审批缺少工具调用，无法恢复原生工具调用",
                code="INVALID_TOOL_CALLS",
            )

        cred_refresh: tuple[str, str, str, str] | None = None
        rules_saved = False

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = db_session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.id == session_id,
                    RuntimeResource.resource_type == "session",
                )
            ).first()
            if (
                record is None
                or record.resource_scope != "personal"
                or record.owner_user_id != workspace.user_id
            ):
                raise ResourceNotFoundError(
                    "该会话不存在、已被删除，或不属于当前账号与工作空间",
                    code="SESSION_NOT_FOUND",
                )
            cfg = record.config_json if isinstance(record.config_json, dict) else {}
            runtime_agent_id = str(cfg.get("runtime_agent_id") or "").strip()
            if not runtime_agent_id:
                raise ResourceNotFoundError(
                    "该会话未绑定可用智能体", code="AGENT_NOT_FOUND"
                )
            runtime_session_id = record.runtime_resource_id
            policy_header = build_tool_policy_header_in_uow(db_session)
            if gateway is not None and isinstance(record.config_json, dict):
                raw_cred_id = record.config_json.get("credential_id") or record.config_json.get(
                    "managed_credential_id"
                )
                parsed_cred_id: uuid.UUID | None = None
                if raw_cred_id:
                    try:
                        parsed_cred_id = uuid.UUID(str(raw_cred_id))
                    except ValueError:
                        parsed_cred_id = None
                if parsed_cred_id is not None:
                    try:
                        cred = resolve_visible_credential_in_uow(
                            db_session,
                            workspace=workspace,
                            credential_id=parsed_cred_id,
                        )
                        cred_refresh = (
                            decode_bound_gateway_key(cred),
                            cred.runtime_owner_id,
                            cred.runtime_credential_id,
                            cred.name,
                        )
                    except ResourceNotFoundError:
                        if approved:
                            raise

        # Release main DB handle BEFORE issuing upstream token/approval requests.
        db_session.close()

        if cred_refresh is not None and gateway is not None:
            raw_api_key, runtime_owner_id, runtime_cred_id, cred_name = cred_refresh
            await push_short_lived_execution_token(
                runtime=runtime,
                gateway=gateway,
                workspace=workspace,
                runtime_owner_id=runtime_owner_id,
                runtime_credential_id=runtime_cred_id,
                credential_name=cred_name,
                raw_api_key=raw_api_key,
                request_id=request_id,
            )

        ctx = RuntimeRequestContext(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            runtime_owner_id=get_actor_runtime_owner(workspace),
            workspace_owner_id=workspace_owner_id(
                workspace.tenant_id, workspace.workspace_id
            ),
            request_id=request_id,
            tool_policy_json=policy_header,
        )

        decision_label = "approved_always" if is_allow_always else (
            "approved" if approved else "denied"
        )
        tool_names = tuple(
            dict.fromkeys(str(call["name"]) for call in normalized_calls)
        )
        tool_name_from_upstream = tool_names[0][:160]
        try:
            confirm_results = [
                RuntimeConfirmResult(
                    confirmed=approved,
                    tool_call=RuntimeToolCallPayload(
                        id=str(call["id"]),
                        name=str(call["name"]),
                        input=str(call["input"]),
                        state=str(call["state"]),
                        suggested_rules=(
                            list(call["suggested_rules"])
                            if call.get("suggested_rules") is not None
                            else None
                        ),
                    ),
                    rules=(
                        [
                            rule
                            for rule in (call.get("suggested_rules") or [])
                            if isinstance(rule, dict) and rule.get("behavior") == "allow"
                        ]
                        if is_allow_always
                        else None
                    ),
                )
                for call in normalized_calls
            ]
            await runtime.submit_user_confirm_result(
                ctx,
                runtime_agent_id=runtime_agent_id,
                runtime_session_id=runtime_session_id,
                reply_id=cleaned_reply_id,
                confirm_results=confirm_results,
            )
        except AgentScopeError as exc:
            audit_decision = (
                "expired"
                if exc.status_code == 410
                else "conflict"
                if exc.status_code == 409
                else "error"
            )
            with WorkspaceUnitOfWork(
                session=db_session,
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
            ):
                db_session.add(
                    RuntimeToolAudit(
                        tenant_id=workspace.tenant_id,
                        workspace_id=workspace.workspace_id,
                        actor_user_id=workspace.user_id,
                        session_id=session_id,
                        approval_id=cleaned_approval,
                        tool_name=tool_name_from_upstream,
                        decision=audit_decision,
                        request_id=request_id,
                        detail_json={
                            "requested_approved": approved,
                            "decision": decision,
                            "reply_id": cleaned_reply_id,
                            "tool_names": list(tool_names),
                            "reason": cleaned_reason,
                            "error_code": exc.code,
                        },
                    )
                )
                db_session.commit()
            raise

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            db_session.add(
                RuntimeToolAudit(
                    tenant_id=workspace.tenant_id,
                    workspace_id=workspace.workspace_id,
                    actor_user_id=workspace.user_id,
                    session_id=session_id,
                    approval_id=cleaned_approval,
                    tool_name=tool_name_from_upstream,
                    decision=decision_label,
                    request_id=request_id,
                    detail_json={
                        "approved": approved,
                        "decision": decision,
                        "reply_id": cleaned_reply_id,
                        "tool_names": list(tool_names),
                        "rules_saved": rules_saved,
                        "reason": cleaned_reason,
                    },
                )
            )
            db_session.commit()

        return ToolApprovalOutcome(
            session_id=session_id,
            approval_id=cleaned_approval,
            approved=approved,
            status=decision_label,
            request_id=request_id,
            reply_id=cleaned_reply_id,
            tool_names=tool_names,
            rules_saved=rules_saved,
        )
