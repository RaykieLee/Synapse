"""Typed channel contracts. Secrets are accepted on mutation only."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, SecretStr, StringConstraints

Platform = Literal["feishu", "dingtalk", "discord"]
Strategy = Literal["thread", "chat", "sender"]
Status = Literal["enabled", "disabled", "failed"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
ExternalId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Secrets = Annotated[dict[str, SecretStr], Field(max_length=8)]


class ChannelCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name
    platform: Platform
    credentials: Secrets
    default_agent_id: UUID
    session_strategy: Strategy = "thread"
    mention_required: bool = True
    enabled: bool = False


class ChannelUpdate(BaseModel):
    expected_revision: int | None = Field(default=None,ge=1)
    model_config = ConfigDict(extra="forbid")

    name: Name | None = None
    credentials: Secrets | None = None
    default_agent_id: UUID | None = None
    session_strategy: Strategy | None = None
    mention_required: bool | None = None
    enabled: bool | None = None


class ChannelPublic(BaseModel):
    revision: int = 1
    transport_mode: Literal["webhook","gateway"]="webhook"
    lease_epoch: int=0
    heartbeat_at:datetime|None=None
    id: UUID
    name: str
    platform: Platform
    default_agent_id: UUID
    default_agent_name: str | None
    session_strategy: Strategy
    mention_required: bool
    enabled: bool
    sync_status: Literal["pending", "healthy", "failed"]
    synced_at: datetime | None
    last_error: str | None
    configured_fields: list[str]
    webhook_path: str
    inbound_count: int
    outbound_count: int
    last_activity_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ChannelList(BaseModel):
    items: list[ChannelPublic]
    total: int
    can_configure: bool
    can_execute: bool


class RouteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_id: UUID
    external_chat_id: ExternalId | None = None
    external_sender_id: ExternalId | None = None
    external_guild_id: ExternalId | None = None
    keyword_prefix: ExternalId | None = None
    session_strategy: Strategy = "thread"
    priority: int = Field(default=100, ge=0, le=10000)
    enabled: bool = True


class RoutePublic(RouteInput):
    id: UUID


class RouteList(BaseModel):
    items: list[RoutePublic]


class RouteUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_id: UUID | None = None
    external_chat_id: ExternalId | None = None
    external_sender_id: ExternalId | None = None
    external_guild_id: ExternalId | None = None
    keyword_prefix: ExternalId | None = None
    session_strategy: Strategy | None = None
    priority: int | None = Field(default=None, ge=0, le=10000)
    enabled: bool | None = None


class ChannelEventPublic(BaseModel):
    id: UUID
    direction: Literal["inbound", "outbound"]
    external_message_id: str
    external_chat_id: str
    external_sender_id: str
    route_id: UUID | None
    agent_id: UUID | None
    session_id: UUID | None
    can_open_session: bool = False
    status: Literal["processing", "delivered", "failed", "ignored"]
    error_summary: str | None
    latency_ms: int | None
    created_at: datetime


class EventList(BaseModel):
    items: list[ChannelEventPublic]
    total: int


class NormalizedEvent(BaseModel):
    turn_ref: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    background: str = Field(default="",max_length=8000)
    message_id: ExternalId
    chat_id: ExternalId
    sender_id: ExternalId
    guild_id: ExternalId | None = None
    thread_id: ExternalId | None = None
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=8000)]
    group: bool = False
    mentioned: bool = False
    reply_token: SecretStr | None = None


class CardClick(BaseModel):
    sender:ExternalId
    chat:ExternalId
    message:ExternalId
    event_id:ExternalId
    action:Literal["confirm","cancel","submit"]
    inputs:dict[Annotated[str,StringConstraints(min_length=1,max_length=64)],Annotated[str,StringConstraints(max_length=4000)]]=Field(default_factory=dict,max_length=32)
    version:Literal[2]


class WorkerVerification(BaseModel):
    card_action:CardClick|None=None
    kind: Literal["challenge", "ignored", "message","card_action"]
    event: NormalizedEvent | None = None
    acknowledgement: dict[str, str | int] = Field(default_factory=dict)


class WorkerHealth(BaseModel):
    status: Literal["healthy"]


class SimulationInput(BaseModel):
    chat_id: ExternalId
    sender_id: ExternalId
    guild_id: ExternalId | None = None
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=8000)]
    group: bool = False
    mentioned: bool = False


class SimulationResult(BaseModel):
    status: Literal["matched", "ignored"]
    agent_id: UUID | None = None
    route_id: UUID | None = None
    session_strategy: Strategy | None = None
