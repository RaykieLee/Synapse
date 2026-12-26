"""Events published by the Platform mail inbox."""

import uuid

from pydantic import BaseModel

MAIL_RECEIVED = "mail.received"
MAIL_RECEIVED_VERSION = 1


class MailReceivedV1(BaseModel):
    tenant_id: uuid.UUID
    account_id: uuid.UUID
    mail_id: uuid.UUID
