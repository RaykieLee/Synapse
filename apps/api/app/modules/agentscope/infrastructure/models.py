from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    Column,
    DateTime,
    ForeignKeyConstraint,
    Index,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.core.clock import get_datetime_utc
from app.platform.web_api import register_workspace_scoped_model


def workspace_fk(table: str) -> ForeignKeyConstraint:
    return ForeignKeyConstraint(
        ["workspace_id", "tenant_id"],
        ["workspace.id", "workspace.tenant_id"],
        name=f"fk_agent_{table}_workspace",
        ondelete="CASCADE",
    )


class WorkflowDefinition(SQLModel, table=True):
    __tablename__ = "workflow"
    __table_args__ = (
        workspace_fk("workflow"),
        Index(
            "ix_agent_workflow_scope", "tenant_id", "workspace_id", "updated_at", "id"
        ),
        {"schema": "agentscope"},
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    owner_id: UUID
    specification: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    updated_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


class AgentCredential(SQLModel, table=True):
    __tablename__ = "credential"
    __table_args__ = (
        workspace_fk("credential"),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_id",
            "title",
            name="uq_agent_credential_title",
        ),
        {"schema": "agentscope"},
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    owner_id: UUID
    title: str = Field(max_length=80)
    gateway_key_encrypted: str
    updated_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


class AgentResource(SQLModel, table=True):
    __tablename__ = "resource"
    __table_args__ = (
        workspace_fk("resource"),
        UniqueConstraint(
            "id", "tenant_id", "workspace_id", name="uq_agent_resource_scope"
        ),
        ForeignKeyConstraint(
            ["parent_id", "tenant_id", "workspace_id"],
            [
                "agentscope.resource.id",
                "agentscope.resource.tenant_id",
                "agentscope.resource.workspace_id",
            ],
            name="fk_agent_resource_parent",
            ondelete="CASCADE",
        ),
        Index(
            "ix_agent_resource_scope",
            "tenant_id",
            "workspace_id",
            "kind",
            "parent_id",
            "updated_at",
        ),
        {"schema": "agentscope"},
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    owner_id: UUID
    parent_id: UUID | None = None
    kind: str = Field(max_length=16)
    title: str = Field(max_length=80)
    note: str = Field(default="", sa_type=Text)
    data: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    encrypted_endpoint: str | None = Field(default=None, sa_type=Text)
    updated_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


class AgentSchedule(SQLModel, table=True):
    __tablename__ = "schedule"
    __table_args__ = (
        workspace_fk("schedule"),
        UniqueConstraint(
            "id", "tenant_id", "workspace_id", name="uq_agent_schedule_scope"
        ),
        Index("ix_agent_schedule_owner", "tenant_id", "workspace_id", "owner_id", "id"),
        {"schema": "agentscope"},
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    owner_id: UUID
    specification: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    last_run_id: UUID | None = None
    last_error: str | None = Field(default=None, max_length=48)


class ScheduleDispatch(SQLModel, table=True):
    __tablename__ = "schedule_dispatch"
    __table_args__ = (
        ForeignKeyConstraint(
            ["schedule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.schedule.id",
                "agentscope.schedule.tenant_id",
                "agentscope.schedule.workspace_id",
            ],
            name="fk_agent_schedule_dispatch",
            ondelete="CASCADE",
        ),
        Index("ix_agent_schedule_due", "tenant_id", "due_at", "schedule_id"),
        {"schema": "agentscope"},
    )

    schedule_id: UUID = Field(primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    due_at: datetime | None = Field(default=None, sa_type=DateTime(timezone=True))


class AgentConversation(SQLModel, table=True):
    __tablename__ = "conversation"
    __table_args__ = (
        workspace_fk("conversation"),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            "owner_id",
            name="uq_agent_conversation_scope",
        ),
        Index(
            "ix_agent_conversation_owner",
            "tenant_id",
            "workspace_id",
            "owner_id",
            "updated_at",
            "id",
        ),
        {"schema": "agentscope"},
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    owner_id: UUID
    definition_id: UUID
    title: str = Field(max_length=80)
    created_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )
    updated_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


class AgentRun(SQLModel, table=True):
    __tablename__ = "run"
    __table_args__ = (
        workspace_fk("run"),
        UniqueConstraint("id", "tenant_id", "workspace_id", name="uq_agent_run_scope"),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "owner_id",
            "request_id",
            name="uq_agent_run_request",
        ),
        ForeignKeyConstraint(
            ["conversation_id", "tenant_id", "workspace_id", "owner_id"],
            [
                "agentscope.conversation.id",
                "agentscope.conversation.tenant_id",
                "agentscope.conversation.workspace_id",
                "agentscope.conversation.owner_id",
            ],
            name="fk_agent_run_conversation",
            ondelete="CASCADE",
        ),
        Index("ix_agent_run_conversation", "conversation_id", "created_at", "id"),
        Index(
            "ix_agent_run_owner",
            "tenant_id",
            "workspace_id",
            "owner_id",
            "created_at",
            "id",
        ),
        {"schema": "agentscope"},
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    owner_id: UUID
    definition_id: UUID
    conversation_id: UUID | None = None
    request_id: UUID
    title: str = Field(max_length=80)
    kind: str = Field(max_length=16)
    snapshot: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    message: str = Field(max_length=16000)
    status: str = Field(default="queued", max_length=16)
    result: dict[str, Any] | None = Field(default=None, sa_column=Column(JSONB))
    pending: list[dict[str, Any]] = Field(
        default_factory=list, sa_column=Column(JSONB, nullable=False)
    )
    checkpoint: dict[str, Any] | None = Field(default=None, sa_column=Column(JSONB))
    history: list[dict[str, str]] | None = Field(default=None, sa_column=Column(JSONB))
    resource_context: dict[str, Any] | None = Field(
        default=None, sa_column=Column(JSONB)
    )
    response: dict[str, Any] | None = Field(default=None, sa_column=Column(JSONB))
    gateway_key_encrypted: str | None = None
    error_code: str | None = Field(default=None, max_length=48)
    event_sequence: int = 0
    created_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )
    updated_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


def run_fk(table: str) -> ForeignKeyConstraint:
    return ForeignKeyConstraint(
        ["run_id", "tenant_id", "workspace_id"],
        [
            "agentscope.run.id",
            "agentscope.run.tenant_id",
            "agentscope.run.workspace_id",
        ],
        name=f"fk_agent_{table}_run",
        ondelete="CASCADE",
    )


class AgentRunEvent(SQLModel, table=True):
    __tablename__ = "run_event"
    __table_args__ = (run_fk("event"), {"schema": "agentscope"})

    run_id: UUID = Field(primary_key=True)
    sequence: int = Field(primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    kind: str = Field(max_length=32)
    data: dict[str, Any] = Field(sa_column=Column(JSONB, nullable=False))
    created_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )


class RunDispatch(SQLModel, table=True):
    __tablename__ = "run_dispatch"
    __table_args__ = (
        run_fk("dispatch"),
        Index("ix_agent_dispatch_due", "available_at", "run_id"),
        {"schema": "agentscope"},
    )

    run_id: UUID = Field(primary_key=True)
    tenant_id: UUID
    workspace_id: UUID
    available_at: datetime = Field(
        default_factory=get_datetime_utc, sa_type=DateTime(timezone=True)
    )
    lease_id: UUID | None = None


for model in (
    WorkflowDefinition,
    AgentCredential,
    AgentResource,
    AgentSchedule,
    AgentConversation,
    AgentRun,
    AgentRunEvent,
):
    register_workspace_scoped_model(model)
