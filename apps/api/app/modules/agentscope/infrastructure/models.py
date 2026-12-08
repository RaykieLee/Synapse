from datetime import datetime
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import Column, DateTime, ForeignKeyConstraint, Index, UniqueConstraint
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


for model in (WorkflowDefinition, AgentRun, AgentRunEvent):
    register_workspace_scoped_model(model)
