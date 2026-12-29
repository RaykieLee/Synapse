"""Workspace-scoped models for the AgentScope Bot Home runtime."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    ForeignKeyConstraint,
    Index,
    Integer,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.platform.web_api import register_workspace_scoped_model


def get_datetime_utc() -> datetime:
    return datetime.now(UTC)


def _json_column() -> Any:
    return Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False)


def _timestamp(nullable: bool = False) -> Any:
    return Field(
        default_factory=get_datetime_utc if not nullable else None,
        sa_type=DateTime(timezone=True),
        nullable=nullable,
    )


class BotScopeMixin(SQLModel):
    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    owner_user_id: uuid.UUID = Field(index=True, nullable=False)
    created_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=False,
    )
    updated_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=False,
    )


class RuntimeBot(BotScopeMixin, table=True):
    """A person's private Bot identity, bound to reusable AgentScope assets."""

    __tablename__ = "runtime_bot"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_user_id",
            "name",
            name="uq_runtime_bot_owner_name",
        ),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_bot_scope",
        ),
        Index(
            "ix_runtime_bot_owner_status",
            "tenant_id",
            "workspace_id",
            "owner_user_id",
            "status",
            "updated_at",
        ),
        {"schema": "agentscope"},
    )

    owner_display_name: str = Field(default="", max_length=120, nullable=False)
    name: str = Field(max_length=120, nullable=False)
    description: str = Field(default="", sa_column=Column(Text(), nullable=False))
    identity: str = Field(default="", sa_column=Column(Text(), nullable=False))
    agent_id: uuid.UUID = Field(nullable=False)
    credential_id: uuid.UUID | None = Field(default=None, nullable=True)
    model: str | None = Field(default=None, max_length=160, nullable=True)
    memory_enabled: bool = Field(
        default=True, sa_column=Column(Boolean(), nullable=False)
    )
    paused: bool = Field(default=False, sa_column=Column(Boolean(), nullable=False))
    status: str = Field(default="active", max_length=24, nullable=False)
    config_json: dict[str, Any] = Field(default_factory=dict, sa_column=_json_column())
    version: int = Field(default=1, nullable=False)


class RuntimeBotConversation(BotScopeMixin, table=True):
    """A Bot Home or a recoverable side conversation.

    ``home_key`` is ``"home"`` for the one canonical Home and ``NULL`` for side
    chats.  The database unique constraint is the concurrency authority: two
    concurrent Home opens cannot create two rows, let alone two runtime sessions.
    """

    __tablename__ = "runtime_bot_conversation"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_conversation_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_conversation_bot",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "owner_user_id",
            "home_key",
            name="uq_runtime_bot_home",
        ),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_bot_conversation_scope",
        ),
        Index(
            "ix_runtime_bot_conversation_list",
            "tenant_id",
            "workspace_id",
            "bot_id",
            "owner_user_id",
            "updated_at",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    kind: str = Field(default="chat", max_length=16, nullable=False)
    home_key: str | None = Field(default=None, max_length=16, nullable=True)
    title: str = Field(max_length=120, nullable=False)
    status: str = Field(default="active", max_length=24, nullable=False)
    session_id: uuid.UUID | None = Field(default=None, nullable=True)
    provisioning_token: str | None = Field(default=None, max_length=64, nullable=True)
    provisioning_until: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    external_channel_id: uuid.UUID | None = Field(default=None, nullable=True)
    external_chat_id: str | None = Field(default=None, max_length=200, nullable=True)
    external_sender_id: str | None = Field(default=None, max_length=200, nullable=True)
    external_thread_id: str | None = Field(default=None, max_length=200, nullable=True)
    last_message_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    version: int = Field(default=1, nullable=False)


class RuntimeBotMessage(BotScopeMixin, table=True):
    """Local transcript metadata stored beside AgentScope's authoritative chat."""

    __tablename__ = "runtime_bot_message"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_message_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["conversation_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_conversation.id",
                "agentscope.runtime_bot_conversation.tenant_id",
                "agentscope.runtime_bot_conversation.workspace_id",
            ],
            name="fk_runtime_bot_message_conversation",
            ondelete="CASCADE",
        ),
        Index(
            "ix_runtime_bot_message_timeline",
            "tenant_id",
            "workspace_id",
            "conversation_id",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    conversation_id: uuid.UUID = Field(index=True, nullable=False)
    role: str = Field(max_length=16, nullable=False)
    content: str = Field(sa_column=Column(Text(), nullable=False))
    run_id: uuid.UUID | None = Field(default=None, nullable=True)


class RuntimeBotMemory(BotScopeMixin, table=True):
    """Owner-private memory facts shared across that owner's Bot conversations."""

    __tablename__ = "runtime_bot_memory"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_memory_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_memory_bot",
            ondelete="CASCADE",
        ),
        Index(
            "ix_runtime_bot_memory_owner",
            "tenant_id",
            "workspace_id",
            "bot_id",
            "owner_user_id",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    content: str = Field(sa_column=Column(Text(), nullable=False))
    source_kind: str = Field(default="home", max_length=32, nullable=False)
    source_id: str | None = Field(default=None, max_length=128, nullable=True)
    source_label: str = Field(default="", max_length=200, nullable=False)


class RuntimeBotItem(BotScopeMixin, table=True):
    """A six-state Bot work item with acceptance kept separate from run status."""

    __tablename__ = "runtime_bot_item"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_item_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_item_bot",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "owner_user_id",
            "number",
            name="uq_runtime_bot_item_number",
        ),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_bot_item_scope",
        ),
        Index(
            "ix_runtime_bot_item_board",
            "tenant_id",
            "workspace_id",
            "bot_id",
            "owner_user_id",
            "status",
            "updated_at",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    conversation_id: uuid.UUID | None = Field(default=None, nullable=True)
    number: int = Field(sa_column=Column(Integer(), nullable=False))
    title: str = Field(max_length=240, nullable=False)
    description: str = Field(default="", sa_column=Column(Text(), nullable=False))
    done_means: str | None = Field(default=None, sa_column=Column(Text(), nullable=True))
    status: str = Field(default="planned", max_length=24, nullable=False)
    acceptance_status: str = Field(default="pending", max_length=24, nullable=False)
    acceptance_note: str = Field(default="", sa_column=Column(Text(), nullable=False))
    accepted_by: uuid.UUID | None = Field(default=None, nullable=True)
    accepted_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    last_event_id: uuid.UUID | None = Field(default=None, nullable=True)
    last_activity_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=False,
    )
    version: int = Field(default=1, nullable=False)


class RuntimeBotItemEvent(BotScopeMixin, table=True):
    """Append-only, per-item numbered event journal."""

    __tablename__ = "runtime_bot_item_event"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_item_event_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["item_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_item.id",
                "agentscope.runtime_bot_item.tenant_id",
                "agentscope.runtime_bot_item.workspace_id",
            ],
            name="fk_runtime_bot_item_event_item",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "item_id",
            "seq",
            name="uq_runtime_bot_item_event_seq",
        ),
        Index(
            "ix_runtime_bot_item_event_timeline",
            "tenant_id",
            "workspace_id",
            "item_id",
            "seq",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    item_id: uuid.UUID = Field(index=True, nullable=False)
    seq: int = Field(nullable=False)
    kind: str = Field(max_length=48, nullable=False)
    actor_type: str = Field(default="orca", max_length=16, nullable=False)
    actor_user_id: uuid.UUID | None = Field(default=None, nullable=True)
    body: str = Field(default="", sa_column=Column(Text(), nullable=False))
    payload_json: dict[str, Any] = Field(default_factory=dict, sa_column=_json_column())


class RuntimeBotItemLink(BotScopeMixin, table=True):
    __tablename__ = "runtime_bot_item_link"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_item_link_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["item_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_item.id",
                "agentscope.runtime_bot_item.tenant_id",
                "agentscope.runtime_bot_item.workspace_id",
            ],
            name="fk_runtime_bot_item_link_item",
            ondelete="CASCADE",
        ),
        Index(
            "ix_runtime_bot_item_link_item",
            "tenant_id",
            "workspace_id",
            "item_id",
            "kind",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    item_id: uuid.UUID = Field(index=True, nullable=False)
    kind: str = Field(max_length=24, nullable=False)
    ref_id: str = Field(default="", max_length=128, nullable=False)
    label: str = Field(default="", max_length=200, nullable=False)
    url: str | None = Field(default=None, max_length=2000, nullable=True)
    state: str = Field(default="linked", max_length=32, nullable=False)


class RuntimeBotRun(BotScopeMixin, table=True):
    """One execution attempt. Terminal rows are immutable evidence."""

    __tablename__ = "runtime_bot_run"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_run_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_run_bot",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "idempotency_key",
            name="uq_runtime_bot_run_idempotency",
        ),
        Index(
            "ix_runtime_bot_run_board",
            "tenant_id",
            "workspace_id",
            "bot_id",
            "status",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    conversation_id: uuid.UUID | None = Field(default=None, nullable=True)
    item_id: uuid.UUID | None = Field(default=None, nullable=True)
    message_id: uuid.UUID | None = Field(default=None, nullable=True)
    attempt: int = Field(default=1, nullable=False)
    status: str = Field(default="queued", max_length=24, nullable=False)
    trigger_kind: str = Field(default="home_message", max_length=32, nullable=False)
    source_kind: str = Field(default="home", max_length=32, nullable=False)
    source_id: str | None = Field(default=None, max_length=128, nullable=True)
    source_label: str = Field(default="", max_length=200, nullable=False)
    idempotency_key: str | None = Field(default=None, max_length=200, nullable=True)
    parent_run_id: uuid.UUID | None = Field(default=None, nullable=True)
    schedule_id: uuid.UUID | None = Field(default=None, nullable=True)
    lease_token: str | None = Field(default=None, max_length=64, nullable=True)
    lease_expires_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    prompt: str = Field(default="", sa_column=Column(Text(), nullable=False))
    report: str = Field(default="", sa_column=Column(Text(), nullable=False))
    error: str | None = Field(default=None, sa_column=Column(Text(), nullable=True))
    question_id: uuid.UUID | None = Field(default=None, nullable=True)
    started_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    finished_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )


class RuntimeBotQuestion(BotScopeMixin, table=True):
    """One idempotently answerable human question raised by a Bot run."""

    __tablename__ = "runtime_bot_question"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_question_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "run_id",
            name="uq_runtime_bot_question_run",
        ),
        Index(
            "ix_runtime_bot_question_open",
            "tenant_id",
            "workspace_id",
            "item_id",
            "status",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    item_id: uuid.UUID | None = Field(default=None, nullable=True)
    run_id: uuid.UUID = Field(index=True, nullable=False)
    conversation_id: uuid.UUID | None = Field(default=None, nullable=True)
    prompt: str = Field(sa_column=Column(Text(), nullable=False))
    questions_json: list[dict[str, Any]] = Field(
        default_factory=list,
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    )
    reply_id: str | None = Field(default=None, max_length=128, nullable=True)
    tool_call_id: str | None = Field(default=None, max_length=128, nullable=True)
    tool_name: str = Field(default="AskUser", max_length=160, nullable=False)
    status: str = Field(default="open", max_length=16, nullable=False)
    answer_text: str | None = Field(default=None, sa_column=Column(Text(), nullable=True))
    answer_json: list[dict[str, Any]] | None = Field(
        default=None,
        sa_column=Column(
            JSON().with_variant(JSONB(), "postgresql"), nullable=True
        ),
    )
    external_json: dict[str, Any] = Field(default_factory=dict, sa_column=_json_column())
    resume_run_id: uuid.UUID | None = Field(default=None, nullable=True)
    answered_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )


class RuntimeBotSchedule(BotScopeMixin, table=True):
    """Personal timed wake-up for a Bot; the run stores the source link."""

    __tablename__ = "runtime_bot_schedule"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_schedule_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_schedule_bot",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_bot_schedule_scope",
        ),
        Index(
            "ix_runtime_bot_schedule_due",
            "tenant_id",
            "workspace_id",
            "status",
            "enabled",
            "next_run_at",
            "lease_until",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    name: str = Field(max_length=120, nullable=False)
    prompt: str = Field(sa_column=Column(Text(), nullable=False))
    interval_minutes: int = Field(default=60, nullable=False)
    cron_expr: str | None = Field(default=None, max_length=120, nullable=True)
    timezone: str = Field(default="UTC", max_length=128, nullable=False)
    trigger_kind: str = Field(default="schedule", max_length=24, nullable=False)
    event_source: str | None = Field(default=None, max_length=64, nullable=True)
    event_type: str | None = Field(default=None, max_length=128, nullable=True)
    event_subject: str | None = Field(default=None, max_length=200, nullable=True)
    deadline_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    consumed_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    consumed_event_key: str | None = Field(default=None, max_length=200, nullable=True)
    last_event_key: str | None = Field(default=None, max_length=200, nullable=True)
    enabled: bool = Field(default=True, sa_column=Column(Boolean(), nullable=False))
    status: str = Field(default="active", max_length=24, nullable=False)
    next_run_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=False,
    )
    last_run_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    last_run_id: uuid.UUID | None = Field(default=None, nullable=True)
    last_run_status: str | None = Field(default=None, max_length=24, nullable=True)
    lease_owner: str | None = Field(default=None, max_length=128, nullable=True)
    lease_until: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
    version: int = Field(default=1, nullable=False)


class RuntimeBotChannel(BotScopeMixin, table=True):
    """Optional source binding to an existing workspace channel aggregate."""

    __tablename__ = "runtime_bot_channel"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_channel_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["channel_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_channel.id",
                "agentscope.runtime_channel.tenant_id",
                "agentscope.runtime_channel.workspace_id",
            ],
            name="fk_runtime_bot_channel_channel",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "channel_id",
            name="uq_runtime_bot_channel_owner",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    channel_id: uuid.UUID = Field(index=True, nullable=False)
    source_label: str = Field(default="", max_length=200, nullable=False)
    enabled: bool = Field(default=True, sa_column=Column(Boolean(), nullable=False))


class RuntimeBotShare(BotScopeMixin, table=True):
    """Owner-granted use access; each member keeps a viewer-relative Home."""

    __tablename__ = "runtime_bot_share"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_share_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["bot_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot.id",
                "agentscope.runtime_bot.tenant_id",
                "agentscope.runtime_bot.workspace_id",
            ],
            name="fk_runtime_bot_share_bot",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "bot_id",
            "shared_user_id",
            name="uq_runtime_bot_share_member",
        ),
        Index(
            "ix_runtime_bot_share_member",
            "tenant_id",
            "workspace_id",
            "shared_user_id",
            "status",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    shared_user_id: uuid.UUID = Field(index=True, nullable=False)
    role: str = Field(default="use", max_length=24, nullable=False)
    status: str = Field(default="active", max_length=24, nullable=False)


class RuntimeBotHandoff(BotScopeMixin, table=True):
    """Explicit, content-minimized task handoff between two same-workspace Bots."""

    __tablename__ = "runtime_bot_handoff"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_handoff_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_user_id",
            "idempotency_key",
            name="uq_runtime_bot_handoff_idempotency",
        ),
        Index(
            "ix_runtime_bot_handoff_source",
            "tenant_id",
            "workspace_id",
            "source_item_id",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    from_bot_id: uuid.UUID = Field(index=True, nullable=False)
    to_bot_id: uuid.UUID = Field(index=True, nullable=False)
    source_item_id: uuid.UUID = Field(index=True, nullable=False)
    target_item_id: uuid.UUID = Field(index=True, nullable=False)
    source_run_id: uuid.UUID | None = Field(default=None, nullable=True)
    note: str = Field(default="", sa_column=Column(Text(), nullable=False))
    status: str = Field(default="accepted", max_length=24, nullable=False)
    idempotency_key: str | None = Field(default=None, max_length=200, nullable=True)


class RuntimeBotScheduleEvent(BotScopeMixin, table=True):
    """Idempotent event-delivery journal for event and wait-once schedules."""

    __tablename__ = "runtime_bot_schedule_event"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_bot_schedule_event_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["schedule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_bot_schedule.id",
                "agentscope.runtime_bot_schedule.tenant_id",
                "agentscope.runtime_bot_schedule.workspace_id",
            ],
            name="fk_runtime_bot_schedule_event_schedule",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "schedule_id",
            "event_key",
            name="uq_runtime_bot_schedule_event_key",
        ),
        Index(
            "ix_runtime_bot_schedule_event_schedule",
            "tenant_id",
            "workspace_id",
            "schedule_id",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    bot_id: uuid.UUID = Field(index=True, nullable=False)
    schedule_id: uuid.UUID = Field(index=True, nullable=False)
    event_source: str = Field(max_length=64, nullable=False)
    event_type: str = Field(max_length=128, nullable=False)
    event_key: str = Field(max_length=200, nullable=False)
    subject: str | None = Field(default=None, max_length=200, nullable=True)
    status: str = Field(max_length=24, nullable=False)
    run_id: uuid.UUID | None = Field(default=None, nullable=True)


for _model in (
    RuntimeBot,
    RuntimeBotConversation,
    RuntimeBotMessage,
    RuntimeBotMemory,
    RuntimeBotItem,
    RuntimeBotItemEvent,
    RuntimeBotItemLink,
    RuntimeBotRun,
    RuntimeBotQuestion,
    RuntimeBotSchedule,
    RuntimeBotChannel,
    RuntimeBotShare,
    RuntimeBotHandoff,
    RuntimeBotScheduleEvent,
):
    register_workspace_scoped_model(_model)
