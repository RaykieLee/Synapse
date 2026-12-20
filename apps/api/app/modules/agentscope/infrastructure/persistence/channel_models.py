"""Workspace-owned channel configuration and delivery metadata."""

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, Text
from sqlmodel import Field, SQLModel

from app.core.clock import get_datetime_utc
from app.platform.web_api import register_workspace_scoped_model


class ChannelScope(SQLModel):
    id: UUID = Field(default_factory=uuid4, primary_key=True)
    tenant_id: UUID = Field(nullable=False)
    workspace_id: UUID = Field(nullable=False)
    created_at: datetime = Field(default_factory=get_datetime_utc, sa_type=DateTime(timezone=True))


class RuntimeChannel(ChannelScope, table=True):
    __tablename__ = "runtime_channel"
    __table_args__ = {"schema": "agentscope"}

    platform: str = Field(max_length=16)
    name: str = Field(max_length=120)
    credentials: str = Field(sa_type=Text)
    configured_fields: str = Field(sa_type=Text)
    default_agent_id: UUID
    session_strategy: str = Field(max_length=16)
    mention_required: bool
    enabled: bool
    sync_status: str = Field(default="pending", max_length=16)
    last_error: str | None = Field(default=None, max_length=200)
    synced_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))
    revision: int = 1
    created_by: UUID
    updated_at: datetime = Field(default_factory=get_datetime_utc, sa_type=DateTime(timezone=True))


class RuntimeChannelRoute(ChannelScope, table=True):
    __tablename__ = "runtime_channel_route"
    __table_args__ = {"schema": "agentscope"}

    channel_id: UUID
    agent_id: UUID
    external_chat_id: str | None = Field(default=None, max_length=200)
    external_sender_id: str | None = Field(default=None, max_length=200)
    external_guild_id: str | None = Field(default=None, max_length=200)
    keyword_prefix: str | None = Field(default=None, max_length=200)
    session_strategy: str = Field(max_length=16)
    priority: int
    enabled: bool


class RuntimeChannelEvent(ChannelScope, table=True):
    __tablename__ = "runtime_channel_event"
    __table_args__ = {"schema": "agentscope"}

    channel_id: UUID
    direction: str = Field(max_length=8)
    external_message_id: str = Field(max_length=200)
    external_chat_id: str = Field(max_length=200)
    external_sender_id: str = Field(max_length=200)
    route_id: UUID | None = None
    agent_id: UUID | None = None
    session_id: UUID | None = None
    session_key: str | None = Field(default=None, max_length=64)
    status: str = Field(max_length=16)
    error_summary: str | None = Field(default=None, max_length=200)
    latency_ms: int | None = None


for model in (RuntimeChannel, RuntimeChannelRoute, RuntimeChannelEvent):
    register_workspace_scoped_model(model)
