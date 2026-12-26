"""Persist rules and immutable queued runs in the AgentScope Workspace scope."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import JSON, Column, DateTime, ForeignKeyConstraint, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.core.clock import get_datetime_utc
from app.platform.web_api import register_workspace_scoped_model


class RuntimeMailRule(SQLModel, table=True):
    __tablename__ = "runtime_mail_rule"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            ondelete="CASCADE",
        ),
        UniqueConstraint("id", "tenant_id", "workspace_id"),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    agent_id: uuid.UUID
    account_id: uuid.UUID
    owner_user_id: uuid.UUID
    version: int = 1
    enabled: bool = False
    updated_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )
    config_json: dict[str, Any] = Field(
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False)
    )


class RuntimeMailRun(SQLModel, table=True):
    __tablename__ = "runtime_mail_run"
    __table_args__ = (
        ForeignKeyConstraint(
            ["rule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_mail_rule.id",
                "agentscope.runtime_mail_rule.tenant_id",
                "agentscope.runtime_mail_rule.workspace_id",
            ],
            ondelete="CASCADE",
        ),
        UniqueConstraint("rule_id", "mail_id"),
        UniqueConstraint("rule_id", "delivery_key"),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    rule_id: uuid.UUID
    agent_id: uuid.UUID
    account_id: uuid.UUID
    mail_id: uuid.UUID
    delivery_key: str = Field(max_length=64)
    owner_user_id: uuid.UUID
    rule_version: int
    snapshot_json: dict[str, Any] = Field(
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False)
    )
    status: str = Field(default="queued", max_length=24)
    lease_id: uuid.UUID | None = None
    lease_until: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    next_attempt_at: datetime | None = Field(
        default=None, sa_type=DateTime(timezone=True)
    )
    attempts: int = 0
    session_id: uuid.UUID | None = None
    runtime_reply_id: str | None = Field(default=None, max_length=128)
    submitted_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    thread_message_id: str | None = Field(default=None, max_length=998)
    thread_sender: str | None = Field(default=None, max_length=320)
    draft_body: str | None = None
    decided_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    decided_by: uuid.UUID | None = None
    outgoing_message_id: str | None = Field(default=None, max_length=450)
    created_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


register_workspace_scoped_model(RuntimeMailRule)
register_workspace_scoped_model(RuntimeMailRun)
