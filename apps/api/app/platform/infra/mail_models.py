"""Mail persistence models owned by Platform infrastructure."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import EmailStr, SecretStr, field_validator
from sqlalchemy import (
    BigInteger,
    DateTime,
    ForeignKeyConstraint,
    String,
    UniqueConstraint,
)
from sqlmodel import Field, SQLModel

from app.core.clock import get_datetime_utc
from app.core.tenancy_constants import DEFAULT_TENANT_ID


class MailReceiveSettings(SQLModel):
    imap_enabled: bool = False
    imap_host: str | None = Field(default=None, max_length=255)
    imap_port: int = Field(default=993, ge=1, le=65535)
    imap_tls_mode: Literal["implicit", "starttls"] = Field(
        default="implicit", sa_type=String(10)
    )
    imap_username: str | None = Field(default=None, max_length=255)


class MailAccountBase(SQLModel):
    name: str = Field(min_length=1, max_length=100)
    code: str = Field(min_length=1, max_length=100, index=True)
    email: EmailStr = Field(max_length=255)
    username: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, max_length=500)
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=465, ge=1, le=65_535)
    ssl_enable: bool = True
    starttls_enable: bool = False
    is_default: bool = False
    is_active: bool = True
    remark: str | None = Field(default=None, max_length=255)


class MailAccount(MailAccountBase, MailReceiveSettings, table=True):
    __table_args__ = (
        UniqueConstraint("tenant_id", "code", name="uq_mailaccount_tenant_code"),
        UniqueConstraint("id", "tenant_id", name="uq_mailaccount_id_tenant_id"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(
        default=DEFAULT_TENANT_ID,
        foreign_key="tenant.id",
        index=True,
        ondelete="CASCADE",
    )
    imap_password_encrypted: str | None = Field(default=None, max_length=3000)
    created_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )
    updated_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )


class MailReceiveState(SQLModel, table=True):
    __tablename__ = "mail_receive_state"
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "tenant_id"],
            ["mailaccount.id", "mailaccount.tenant_id"],
            ondelete="CASCADE",
        ),
    )

    account_id: uuid.UUID = Field(primary_key=True)
    tenant_id: uuid.UUID = Field(index=True)
    mailbox_key: str = Field(max_length=64)
    uidvalidity: int | None = Field(default=None, sa_type=BigInteger)
    last_uid: int = Field(default=0, sa_type=BigInteger)
    historical_through_uid: int = Field(default=0, sa_type=BigInteger)
    lease_id: uuid.UUID | None = None
    lease_until: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    next_attempt_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )
    status: str = Field(default="pending", max_length=24)
    last_synced_at: datetime | None = Field(
        default=None, sa_type=DateTime(timezone=True)
    )


class ReceivedMail(SQLModel, table=True):
    __tablename__ = "received_mail"
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "tenant_id"],
            ["mailaccount.id", "mailaccount.tenant_id"],
            ondelete="CASCADE",
        ),
        UniqueConstraint("account_id", "mailbox_key", "uidvalidity", "uid"),
        UniqueConstraint("id", "tenant_id"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    account_id: uuid.UUID = Field(index=True)
    tenant_id: uuid.UUID = Field(index=True)
    mailbox_key: str = Field(max_length=64)
    uidvalidity: int = Field(sa_type=BigInteger)
    uid: int = Field(sa_type=BigInteger)
    historical: bool
    received_at: datetime = Field(
        default_factory=get_datetime_utc, index=True, sa_type=DateTime(timezone=True)
    )
    message_id: str | None = Field(default=None, max_length=998)
    in_reply_to: str | None = Field(default=None, max_length=998)
    references: str | None = Field(default=None, max_length=4096)
    sender: str = Field(max_length=320)
    recipients: str = Field(max_length=4096)
    subject: str = Field(max_length=998)
    body: str
    automatic: bool = False
    read: bool = False
    starred: bool = False
    archived: bool = False
    deleted: bool = False


class ReceivedMailAttachment(SQLModel, table=True):
    __tablename__ = "received_mail_attachment"
    __table_args__ = (
        ForeignKeyConstraint(
            ["mail_id", "tenant_id"],
            ["received_mail.id", "received_mail.tenant_id"],
            ondelete="CASCADE",
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    mail_id: uuid.UUID = Field(index=True)
    tenant_id: uuid.UUID = Field(index=True)
    filename: str = Field(max_length=255)
    content_type: str = Field(max_length=127)
    content: bytes


class MailSyncRecord(SQLModel, table=True):
    __tablename__ = "mail_sync_record"
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "tenant_id"],
            ["mailaccount.id", "mailaccount.tenant_id"],
            ondelete="CASCADE",
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    account_id: uuid.UUID = Field(index=True)
    tenant_id: uuid.UUID = Field(index=True)
    recorded_at: datetime = Field(
        default_factory=get_datetime_utc, index=True, sa_type=DateTime(timezone=True)
    )
    status: str = Field(max_length=24)
    imported: int = 0
    skipped: int = 0


class MailWorkspaceGrant(SQLModel, table=True):
    __tablename__ = "mail_workspace_grant"
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "tenant_id"],
            ["mailaccount.id", "mailaccount.tenant_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            ondelete="CASCADE",
        ),
    )

    account_id: uuid.UUID = Field(primary_key=True)
    workspace_id: uuid.UUID = Field(primary_key=True)
    tenant_id: uuid.UUID = Field(index=True)
    granted_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


class MailAccountCreate(MailAccountBase, MailReceiveSettings):
    imap_password: SecretStr | None = Field(default=None, min_length=1, max_length=500)

    @field_validator("host")
    @classmethod
    def validate_host(cls, value: str) -> str:
        return _validate_smtp_host(value)


class MailAccountUpdate(SQLModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    code: str | None = Field(default=None, min_length=1, max_length=100)
    email: EmailStr | None = Field(default=None, max_length=255)
    username: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, max_length=500)
    host: str | None = Field(default=None, min_length=1, max_length=255)
    port: int | None = Field(default=None, ge=1, le=65_535)
    ssl_enable: bool | None = None
    starttls_enable: bool | None = None
    is_default: bool | None = None
    is_active: bool | None = None
    remark: str | None = Field(default=None, max_length=255)
    imap_enabled: bool | None = None
    imap_host: str | None = Field(default=None, max_length=255)
    imap_port: int | None = Field(default=None, ge=1, le=65535)
    imap_tls_mode: Literal["implicit", "starttls"] | None = None
    imap_username: str | None = Field(default=None, max_length=255)
    imap_password: SecretStr | None = Field(default=None, min_length=1, max_length=500)

    @field_validator("host")
    @classmethod
    def validate_host(cls, value: str | None) -> str | None:
        return None if value is None else _validate_smtp_host(value)


def _validate_smtp_host(value: str) -> str:
    host = value.strip()
    if not host:
        raise ValueError("SMTP host is required")
    if (
        "://" in host
        or any(char in host for char in "/?#")
        or any(char.isspace() for char in host)
    ):
        raise ValueError(
            "SMTP host must be a hostname or IP address without a URL scheme or path"
        )
    return host


class MailAccountPublic(MailAccountBase, MailReceiveSettings):
    id: uuid.UUID
    tenant_id: uuid.UUID
    password: str | None = None
    imap_password_configured: bool = False
    created_at: datetime | None = None
    updated_at: datetime | None = None


class MailReceiveStatus(SQLModel):
    status: str
    last_synced_at: datetime | None = None


class MailAccountsPublic(SQLModel):
    items: list[MailAccountPublic]
    total: int
    page: int
    page_size: int


class MailTemplateBase(SQLModel):
    name: str = Field(min_length=1, max_length=100)
    code: str = Field(min_length=1, max_length=100, index=True)
    account_id: uuid.UUID | None = Field(default=None, index=True)
    nickname: str | None = Field(default=None, max_length=100)
    title: str = Field(min_length=1, max_length=255)
    content: str = Field(min_length=1, max_length=20_000)
    is_active: bool = True
    remark: str | None = Field(default=None, max_length=255)


class MailTemplate(MailTemplateBase, table=True):
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "tenant_id"],
            ["mailaccount.id", "mailaccount.tenant_id"],
        ),
        UniqueConstraint("tenant_id", "code", name="uq_mailtemplate_tenant_code"),
        UniqueConstraint("id", "tenant_id", name="uq_mailtemplate_id_tenant_id"),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(
        default=DEFAULT_TENANT_ID,
        foreign_key="tenant.id",
        index=True,
        ondelete="CASCADE",
    )
    account_code: str | None = Field(default=None, max_length=100)
    params: str = Field(default="", max_length=500)
    created_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )
    updated_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
    )


class MailTemplateCreate(MailTemplateBase):
    pass


class MailTemplateUpdate(SQLModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    code: str | None = Field(default=None, min_length=1, max_length=100)
    account_id: uuid.UUID | None = None
    nickname: str | None = Field(default=None, max_length=100)
    title: str | None = Field(default=None, min_length=1, max_length=255)
    content: str | None = Field(default=None, min_length=1, max_length=20_000)
    is_active: bool | None = None
    remark: str | None = Field(default=None, max_length=255)


class MailTemplatePublic(MailTemplateBase):
    id: uuid.UUID
    tenant_id: uuid.UUID
    account_code: str | None = None
    params: str
    created_at: datetime | None = None
    updated_at: datetime | None = None


class MailTemplatesPublic(SQLModel):
    items: list[MailTemplatePublic]
    total: int
    page: int
    page_size: int


class MailSendRequest(SQLModel):
    to_email: EmailStr
    template_params: dict[str, str] = Field(default_factory=dict)


class MailLog(SQLModel, table=True):
    __table_args__ = (
        ForeignKeyConstraint(
            ["account_id", "tenant_id"],
            ["mailaccount.id", "mailaccount.tenant_id"],
        ),
        ForeignKeyConstraint(
            ["template_id", "tenant_id"],
            ["mailtemplate.id", "mailtemplate.tenant_id"],
        ),
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(
        default=DEFAULT_TENANT_ID,
        foreign_key="tenant.id",
        index=True,
        ondelete="CASCADE",
    )
    account_id: uuid.UUID | None = None
    account_code: str | None = Field(default=None, max_length=100)
    account_name: str | None = Field(default=None, max_length=100)
    template_id: uuid.UUID | None = None
    template_code: str | None = Field(default=None, max_length=100)
    template_name: str | None = Field(default=None, max_length=100)
    from_email: str = Field(max_length=255)
    from_name: str | None = Field(default=None, max_length=100)
    to_email: str = Field(max_length=255, index=True)
    title: str = Field(max_length=255)
    content: str = Field(max_length=20_000)
    template_params: str | None = Field(default=None, max_length=4000)
    send_status: str = Field(default="pending", max_length=20)
    sent_at: datetime | None = Field(  # type: ignore
        default=None,
        sa_type=DateTime(timezone=True),
        index=True,
    )
    message_id: str | None = Field(default=None, max_length=255)
    send_code: str | None = Field(default=None, max_length=100)
    send_message: str | None = Field(default=None, max_length=2000)
    created_at: datetime | None = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore
        index=True,
    )


class MailLogPublic(SQLModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    account_id: uuid.UUID | None = None
    account_code: str | None = None
    account_name: str | None = None
    template_id: uuid.UUID | None = None
    template_code: str | None = None
    template_name: str | None = None
    from_email: str
    from_name: str | None = None
    to_email: str
    title: str
    content: str
    template_params: str | None = None
    send_status: str
    sent_at: datetime | None = None
    message_id: str | None = None
    send_code: str | None = None
    send_message: str | None = None
    created_at: datetime | None = None


class MailLogsPublic(SQLModel):
    items: list[MailLogPublic]
    total: int
    page: int
    page_size: int
