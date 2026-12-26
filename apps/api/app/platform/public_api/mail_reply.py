"""Bounded thread-reply command for approved automation drafts."""

import uuid
from typing import Literal, Protocol

from pydantic import BaseModel, Field


def approved_mail_reply_message_id(command_id: uuid.UUID) -> str:
    return f"<synapse-mail-{command_id.hex}@synapse.invalid>"


class ApprovedMailReply(BaseModel):
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    mail_id: uuid.UUID
    account_id: uuid.UUID
    command_id: uuid.UUID
    body: str = Field(min_length=1, max_length=20000)


class MailReplyResult(BaseModel):
    status: Literal["smtp_accepted", "send_unknown", "blocked"]
    message_id: str | None = None


class WorkspaceMailReplyService(Protocol):
    def send_approved_reply(self, command: ApprovedMailReply) -> MailReplyResult: ...
