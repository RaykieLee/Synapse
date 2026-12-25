"""Stable tenant-scoped mail lookup and alert dispatch contracts for business modules."""

import uuid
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
