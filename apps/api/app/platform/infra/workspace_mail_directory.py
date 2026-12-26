"""Authorization and DTO projection for mailbox consumers."""

import uuid
from datetime import datetime

from sqlmodel import Session, col, select

from app.platform.core.workspace_models import Workspace, WorkspaceStatus
from app.platform.infra.mail_models import (
    MailAccount,
    MailWorkspaceGrant,
    ReceivedMail,
    ReceivedMailAttachment,
)
from app.platform.public_api.mail import WorkspaceMailbox, WorkspaceMailSnapshot


class SqlWorkspaceMailDirectory:
    def __init__(self, session: Session) -> None:
        self.session = session

    def list_granted_workspaces(
        self,
        *,
        tenant_id: uuid.UUID,
        account_id: uuid.UUID,
        received_at: datetime,
    ) -> tuple[uuid.UUID, ...]:
        records = self.session.exec(
            select(MailWorkspaceGrant.workspace_id)
            .join(Workspace, Workspace.id == MailWorkspaceGrant.workspace_id)
            .where(
                MailWorkspaceGrant.tenant_id == tenant_id,
                Workspace.tenant_id == tenant_id,
                MailWorkspaceGrant.account_id == account_id,
                MailWorkspaceGrant.granted_at <= received_at,
                Workspace.status == WorkspaceStatus.ACTIVE,
            )
            .order_by(col(MailWorkspaceGrant.workspace_id))
        ).all()
        return tuple(records)

    def list_granted_mailboxes(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
    ) -> list[WorkspaceMailbox]:
        records = self.session.exec(
            select(
                MailAccount.id,
                MailAccount.name,
                MailAccount.email,
                MailWorkspaceGrant.granted_at,
            )
            .join(MailWorkspaceGrant, MailWorkspaceGrant.account_id == MailAccount.id)
            .where(
                MailWorkspaceGrant.tenant_id == tenant_id,
                MailAccount.tenant_id == tenant_id,
                MailWorkspaceGrant.workspace_id == workspace_id,
                col(MailAccount.is_active).is_(True),
                col(MailAccount.imap_enabled).is_(True),
            )
            .order_by(col(MailAccount.name), col(MailAccount.id))
        ).all()
        return [
            WorkspaceMailbox(id=account, name=name, email=email, granted_at=granted)
            for account, name, email, granted in records
        ]

    def get_eligible_message(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        account_id: uuid.UUID,
        mail_id: uuid.UUID,
    ) -> WorkspaceMailSnapshot | None:
        row = self.session.exec(
            select(ReceivedMail)
            .join(MailAccount, MailAccount.id == ReceivedMail.account_id)
            .join(
                MailWorkspaceGrant,
                MailWorkspaceGrant.account_id == ReceivedMail.account_id,
            )
            .where(
                ReceivedMail.id == mail_id,
                ReceivedMail.tenant_id == tenant_id,
                ReceivedMail.account_id == account_id,
                MailAccount.tenant_id == tenant_id,
                MailWorkspaceGrant.tenant_id == tenant_id,
                MailWorkspaceGrant.workspace_id == workspace_id,
                MailWorkspaceGrant.granted_at <= ReceivedMail.received_at,
                col(MailAccount.is_active).is_(True),
                col(MailAccount.imap_enabled).is_(True),
                col(ReceivedMail.historical).is_(False),
                col(ReceivedMail.automatic).is_(False),
                col(ReceivedMail.deleted).is_(False),
            )
        ).first()
        if row is None:
            return None
        names = self.session.exec(
            select(ReceivedMailAttachment.filename)
            .where(
                ReceivedMailAttachment.mail_id == mail_id,
                ReceivedMailAttachment.tenant_id == tenant_id,
            )
            .order_by(col(ReceivedMailAttachment.filename))
        ).all()
        return WorkspaceMailSnapshot(
            id=row.id,
            account_id=row.account_id,
            received_at=row.received_at,
            sender=row.sender,
            recipients=row.recipients,
            subject=row.subject,
            body=row.body,
            attachment_names=tuple(names),
            message_id=row.message_id,
            in_reply_to=row.in_reply_to,
            references=row.references,
        )
