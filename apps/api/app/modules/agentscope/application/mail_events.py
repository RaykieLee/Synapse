"""Queue eligible email-triggered work inside the Outbox receipt transaction."""

import hashlib
from datetime import UTC
from typing import Any

from sqlmodel import Session, col, func, select

from app.modules.agentscope.domain.mail_rule import MailRuleConfig, match_mail_rule
from app.modules.agentscope.infrastructure.persistence.mail_rule_models import (
    RuntimeMailRule,
    RuntimeMailRun,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.outbox import register_event_handler
from app.platform.public_api.mail_events import (
    MAIL_RECEIVED,
    MAIL_RECEIVED_VERSION,
    MailReceivedV1,
)
from app.platform.web_api import (
    WorkspaceUnitOfWork,
    create_workspace_mail_directory,
    workspace_actor_has_module_access,
    workspace_mail_subscriber_scope,
)


def handle_mail_received(session: Session, event: Any, payload: dict[str, Any]) -> None:
    notice = MailReceivedV1.model_validate(payload)
    if (
        event.tenant_id != notice.tenant_id
        or event.event_version != MAIL_RECEIVED_VERSION
    ):
        raise ValueError("Mail event scope or version is invalid")
    directory = create_workspace_mail_directory(session)
    with workspace_mail_subscriber_scope(session, notice.tenant_id):
        workspaces = directory.list_granted_workspaces(
            tenant_id=notice.tenant_id,
            account_id=notice.account_id,
            received_at=event.occurred_at,
        )
        for workspace_id in workspaces:
            with WorkspaceUnitOfWork(session, notice.tenant_id, workspace_id):
                message = directory.get_eligible_message(
                    tenant_id=notice.tenant_id,
                    workspace_id=workspace_id,
                    account_id=notice.account_id,
                    mail_id=notice.mail_id,
                )
                if message is None:
                    continue
                identity = message.message_id
                delivery_key = hashlib.sha256(
                    (
                        f"{message.sender.casefold()}\n{identity.strip()}"
                        if identity and message.sender
                        else str(message.id)
                    ).encode()
                ).hexdigest()
                rules = session.exec(
                    select(RuntimeMailRule)
                    .where(
                        RuntimeMailRule.account_id == notice.account_id,
                        col(RuntimeMailRule.enabled).is_(True),
                        RuntimeMailRule.updated_at <= message.received_at,
                    )
                    .order_by(col(RuntimeMailRule.id))
                    .with_for_update()
                ).all()
                for rule in rules:
                    if not workspace_actor_has_module_access(
                        session,
                        tenant_id=notice.tenant_id,
                        workspace_id=workspace_id,
                        user_id=rule.owner_user_id,
                        module_code="agentscope",
                        permission_code="agent:execute",
                        write=True,
                    ):
                        continue
                    target = session.get(RuntimeResource, rule.agent_id)
                    if (
                        target is None
                        or target.resource_type != "agent"
                        or target.status != "active"
                        or (
                            target.resource_scope == "personal"
                            and target.owner_user_id != rule.owner_user_id
                        )
                    ):
                        continue
                    config = MailRuleConfig.model_validate(rule.config_json)
                    matched, _ = match_mail_rule(config, message)
                    if not matched:
                        continue
                    if (
                        session.exec(
                            select(RuntimeMailRun.id).where(
                                RuntimeMailRun.rule_id == rule.id,
                                RuntimeMailRun.delivery_key == delivery_key,
                            )
                        ).first()
                        is not None
                    ):
                        continue
                    day = event.occurred_at.astimezone(UTC).replace(
                        hour=0, minute=0, second=0, microsecond=0
                    )
                    used = session.exec(
                        select(func.count())
                        .select_from(RuntimeMailRun)
                        .where(
                            RuntimeMailRun.rule_id == rule.id,
                            RuntimeMailRun.created_at >= day,
                        )
                    ).one()
                    session.add(
                        RuntimeMailRun(
                            tenant_id=notice.tenant_id,
                            workspace_id=workspace_id,
                            rule_id=rule.id,
                            agent_id=rule.agent_id,
                            account_id=notice.account_id,
                            mail_id=notice.mail_id,
                            owner_user_id=rule.owner_user_id,
                            delivery_key=delivery_key,
                            rule_version=rule.version,
                            snapshot_json=config.model_dump(mode="json"),
                            status="limited"
                            if used >= config.daily_limit
                            else "queued",
                        )
                    )
                session.flush()


def register_mail_event_handler() -> None:
    register_event_handler(
        MAIL_RECEIVED,
        "agentscope.mail_received",
        handle_mail_received,
        consumer_module="agentscope",
        required=True,
    )
