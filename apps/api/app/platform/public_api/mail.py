"""Stable tenant-scoped mail lookup and alert dispatch contracts for business modules."""

import uuid
from datetime import datetime
from typing import Protocol

from pydantic import BaseModel, ConfigDict


class MailAccountSummary(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: uuid.UUID
    code: str
    name: str
    email: str
    host: str
    port: int
    is_default: bool


class TenantMailService(Protocol):
    def list_active_accounts(
        self, *, tenant_id: uuid.UUID
    ) -> list[MailAccountSummary]: ...

    def has_active_account(
        self, *, tenant_id: uuid.UUID, account_id: uuid.UUID
    ) -> bool: ...

    def dispatch_alert_email(
        self,
        *,
        tenant_id: uuid.UUID,
        mail_account_id: uuid.UUID | None,
        to_emails: list[str],
        subject: str,
        body: str,
    ) -> tuple[bool, str | None]: ...


class WorkspaceMailbox(BaseModel):
    id: uuid.UUID
    name: str
    email: str
    granted_at: datetime


class WorkspaceMailSnapshot(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    received_at: datetime
    sender: str
    recipients: str
    subject: str
    body: str
    attachment_names: tuple[str, ...]
    message_id: str | None
    in_reply_to: str | None
    references: str | None


class WorkspaceMailDirectory(Protocol):
    def list_granted_workspaces(
        self,
        *,
        tenant_id: uuid.UUID,
        account_id: uuid.UUID,
        received_at: datetime,
    ) -> tuple[uuid.UUID, ...]: ...

    def list_granted_mailboxes(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
    ) -> list[WorkspaceMailbox]: ...

    def get_eligible_message(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        account_id: uuid.UUID,
        mail_id: uuid.UUID,
    ) -> WorkspaceMailSnapshot | None: ...
