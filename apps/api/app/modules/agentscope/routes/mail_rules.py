"""Workspace routes for configuring and evaluating digital-employee mail rules."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import col, select

from app.core.clock import get_datetime_utc
from app.modules.agentscope.domain.mail_rule import MailRuleConfig, match_mail_rule
from app.modules.agentscope.infrastructure.persistence.mail_rule_models import (
    RuntimeMailRule,
    RuntimeMailRun,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    enforce_write_permission,
)
from app.platform.public_api.mail import WorkspaceMailbox, WorkspaceMailSnapshot
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceUnitOfWork,
    create_workspace_mail_directory,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/mail-rules",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)
Configure = Annotated[
    None, Depends(require_module_access("agentscope", "agent:configure"))
]


class RuleView(BaseModel):
    id: uuid.UUID
    version: int
    enabled: bool
    config: MailRuleConfig


class EditRule(BaseModel):
    version: int
    config: MailRuleConfig
    enabled: bool


class TrialSample(BaseModel):
    config: MailRuleConfig
    sender: str = ""
    recipients: str = ""
    subject: str = ""
    body: str = ""
    attachment_names: tuple[str, ...] = ()


class TrialResult(BaseModel):
    matched: bool
    conditions: list[bool]


class RunView(BaseModel, from_attributes=True):
    id: uuid.UUID
    rule_id: uuid.UUID
    rule_version: int
    status: str
    session_id: uuid.UUID | None
    runtime_reply_id: str | None
    outgoing_message_id: str | None


class ReplyPreview(BaseModel):
    status: str
    sender: str
    subject: str
    original_text: str
    draft: str


class ReplyDecision(BaseModel):
    decision: Literal["approve", "reject"]
    draft: str | None = Field(default=None, min_length=1, max_length=20000)


def _rule_view(row: RuntimeMailRule) -> RuleView:
    return RuleView(
        id=row.id,
        version=row.version,
        enabled=row.enabled,
        config=MailRuleConfig.model_validate(row.config_json),
    )


def _scope(session: SessionDep, workspace: CurrentWorkspace) -> WorkspaceUnitOfWork:
    return WorkspaceUnitOfWork(session, workspace.tenant_id, workspace.workspace_id)


def _agent(
    session: SessionDep, workspace: CurrentWorkspace, agent_id: uuid.UUID
) -> RuntimeResource:
    row = session.get(RuntimeResource, agent_id)
    if (
        row is None
        or row.resource_type != "agent"
        or row.status != "active"
        or (row.resource_scope == "personal" and row.owner_user_id != workspace.user_id)
    ):
        raise HTTPException(status_code=404, detail="Digital employee not found")
    return row


def _require_grant(
    session: SessionDep, workspace: CurrentWorkspace, account_id: uuid.UUID
) -> None:
    mailboxes = create_workspace_mail_directory(session).list_granted_mailboxes(
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    )
    if not any(mailbox.id == account_id for mailbox in mailboxes):
        raise HTTPException(status_code=404, detail="Granted mailbox not found")


@router.get("/mailboxes", response_model=list[WorkspaceMailbox])
def list_mail_rule_mailboxes(
    session: SessionDep, workspace: CurrentWorkspace, _: Configure
) -> list[WorkspaceMailbox]:
    return create_workspace_mail_directory(session).list_granted_mailboxes(
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    )


@router.post("/trial", response_model=TrialResult)
def try_mail_rule(
    data: TrialSample, session: SessionDep, workspace: CurrentWorkspace, _: Configure
) -> TrialResult:
    _require_grant(session, workspace, data.config.account_id)
    sample = WorkspaceMailSnapshot(
        id=uuid.UUID(int=0),
        account_id=data.config.account_id,
        received_at=get_datetime_utc(),
        sender=data.sender[:320],
        recipients=data.recipients[:4096],
        subject=data.subject[:998],
        body=data.body[:100000],
        attachment_names=data.attachment_names[:64],
        message_id=None,
        in_reply_to=None,
        references=None,
    )
    matched, conditions = match_mail_rule(data.config, sample)
    return TrialResult(matched=matched, conditions=conditions)


@router.get("/{agent_id}", response_model=list[RuleView])
def list_mail_rules(
    agent_id: uuid.UUID, session: SessionDep, workspace: CurrentWorkspace
) -> list[RuleView]:
    with _scope(session, workspace):
        _agent(session, workspace, agent_id)
        rows = session.exec(
            select(RuntimeMailRule)
            .where(
                RuntimeMailRule.agent_id == agent_id,
                RuntimeMailRule.owner_user_id == workspace.user_id,
            )
            .order_by(col(RuntimeMailRule.updated_at).desc())
            .limit(100)
        ).all()
        return [_rule_view(row) for row in rows]


@router.post("/{agent_id}", response_model=RuleView, status_code=201)
def create_mail_rule(
    agent_id: uuid.UUID,
    config: MailRuleConfig,
    session: SessionDep,
    workspace: CurrentWorkspace,
    request_id: RequestIdDep,
    _: Configure,
) -> RuleView:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    with _scope(session, workspace):
        _agent(session, workspace, agent_id)
        _require_grant(session, workspace, config.account_id)
        row = RuntimeMailRule(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            agent_id=agent_id,
            account_id=config.account_id,
            owner_user_id=workspace.user_id,
            config_json=config.model_dump(mode="json"),
        )
        session.add(row)
        result = _rule_view(row)
        session.commit()
        return result


@router.get("/{agent_id}/runs", response_model=list[RunView])
def list_mail_rule_runs(
    agent_id: uuid.UUID, session: SessionDep, workspace: CurrentWorkspace
) -> list[RunView]:
    with _scope(session, workspace):
        _agent(session, workspace, agent_id)
        rows = session.exec(
            select(RuntimeMailRun)
            .where(
                RuntimeMailRun.agent_id == agent_id,
                RuntimeMailRun.owner_user_id == workspace.user_id,
            )
            .order_by(col(RuntimeMailRun.created_at).desc())
            .limit(100)
        ).all()
        return [RunView.model_validate(row) for row in rows]


def _get_run(
    session: SessionDep,
    workspace: CurrentWorkspace,
    agent_id: uuid.UUID,
    run_id: uuid.UUID,
    *,
    lock: bool = False,
) -> RuntimeMailRun:
    query = select(RuntimeMailRun).where(
        RuntimeMailRun.id == run_id,
        RuntimeMailRun.agent_id == agent_id,
        RuntimeMailRun.owner_user_id == workspace.user_id,
    )
    row = session.exec(query.with_for_update() if lock else query).first()
    if row is None:
        raise HTTPException(status_code=404, detail="Mail run not found")
    return row


@router.get("/{agent_id}/runs/{run_id}/reply", response_model=ReplyPreview)
def read_mail_reply(
    agent_id: uuid.UUID,
    run_id: uuid.UUID,
    session: SessionDep,
    workspace: CurrentWorkspace,
) -> ReplyPreview:
    with _scope(session, workspace):
        run = _get_run(session, workspace, agent_id, run_id)
        mail = create_workspace_mail_directory(session).get_eligible_message(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            account_id=run.account_id,
            mail_id=run.mail_id,
        )
        if mail is None or run.draft_body is None:
            raise HTTPException(status_code=404, detail="Mail reply is unavailable")
        return ReplyPreview(
            status=run.status,
            sender=mail.sender,
            subject=mail.subject,
            original_text=mail.body,
            draft=run.draft_body,
        )


@router.post("/{agent_id}/runs/{run_id}/reply", response_model=RunView)
def decide_mail_reply(
    agent_id: uuid.UUID,
    run_id: uuid.UUID,
    data: ReplyDecision,
    session: SessionDep,
    workspace: CurrentWorkspace,
    request_id: RequestIdDep,
) -> RunView:
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    with _scope(session, workspace):
        run = _get_run(session, workspace, agent_id, run_id, lock=True)
        if run.status != "awaiting_approval":
            raise HTTPException(status_code=409, detail="Mail reply already decided")
        if data.decision == "approve":
            rule = session.get(RuntimeMailRule, run.rule_id)
            mail = create_workspace_mail_directory(session).get_eligible_message(
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                account_id=run.account_id,
                mail_id=run.mail_id,
            )
            if (
                rule is None
                or not rule.enabled
                or rule.version != run.rule_version
                or mail is None
            ):
                raise HTTPException(
                    status_code=409, detail="Mail rule or mailbox authorization changed"
                )
            draft = (data.draft or run.draft_body or "").replace("\x00", "").strip()
            if not draft:
                raise HTTPException(
                    status_code=422, detail="Reply draft cannot be empty"
                )
            run.draft_body = draft
            run.status = "approved"
        else:
            run.status = "rejected"
        run.decided_at = get_datetime_utc()
        run.decided_by = workspace.user_id
        result = RunView.model_validate(run)
        session.commit()
        return result


@router.put("/{agent_id}/{rule_id}", response_model=RuleView)
def edit_mail_rule(
    agent_id: uuid.UUID,
    rule_id: uuid.UUID,
    data: EditRule,
    session: SessionDep,
    workspace: CurrentWorkspace,
    request_id: RequestIdDep,
    _: Configure,
) -> RuleView:
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    with _scope(session, workspace):
        _agent(session, workspace, agent_id)
        row = session.exec(
            select(RuntimeMailRule)
            .where(
                RuntimeMailRule.id == rule_id,
                RuntimeMailRule.agent_id == agent_id,
                RuntimeMailRule.owner_user_id == workspace.user_id,
            )
            .with_for_update()
        ).first()
        if row is None:
            raise HTTPException(status_code=404, detail="Mail rule not found")
        if row.version != data.version:
            raise HTTPException(status_code=409, detail="Mail rule revision conflict")
        if data.enabled or data.config.account_id != row.account_id:
            _require_grant(session, workspace, data.config.account_id)
        row.account_id = data.config.account_id
        row.config_json = data.config.model_dump(mode="json")
        row.enabled = data.enabled
        row.version += 1
        row.updated_at = get_datetime_utc()
        session.add(row)
        result = _rule_view(row)
        session.commit()
        return result
