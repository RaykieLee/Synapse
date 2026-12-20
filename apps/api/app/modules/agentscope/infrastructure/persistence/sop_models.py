"""Dual-RLS persistence models for Standard Operating Procedures (SOP)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Column,
    DateTime,
    ForeignKeyConstraint,
    Index,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.platform.web_api import register_workspace_scoped_model


def get_datetime_utc() -> datetime:
    return datetime.now(UTC)


class RuntimeSOP(SQLModel, table=True):
    """Workspace-scoped SOP procedure definition mirroring AgentScope 2.0.13 SOPData."""

    __tablename__ = "runtime_sop"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_sop_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_sop_scope_identity",
        ),
        Index(
            "ix_runtime_sop_scope",
            "tenant_id",
            "workspace_id",
            "resource_scope",
            "owner_user_id",
            "updated_at",
        ),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    owner_user_id: uuid.UUID = Field(index=True, nullable=False)
    owner_display_name: str = Field(default="", max_length=120, nullable=False)
    resource_scope: str = Field(default="workspace", max_length=16, nullable=False)
    name: str = Field(max_length=120, nullable=False)
    description: str = Field(default="", sa_column=Column(Text(), nullable=False))
    workspace_grain: str = Field(default="run", max_length=32, nullable=False)
    steps_json: list[dict[str, Any]] = Field(
        default_factory=list,
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    )
    status: str = Field(default="active", max_length=24, nullable=False)
    version: int = Field(default=1, nullable=False)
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


class RuntimeSOPRun(SQLModel, table=True):
    """Persistent execution state for one run of a RuntimeSOP."""

    __tablename__ = "runtime_sop_run"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_sop_run_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["sop_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_sop.id",
                "agentscope.runtime_sop.tenant_id",
                "agentscope.runtime_sop.workspace_id",
            ],
            name="fk_runtime_sop_run_sop",
            ondelete="CASCADE",
        ),
        Index(
            "ix_runtime_sop_run_lookup",
            "tenant_id",
            "workspace_id",
            "sop_id",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    sop_id: uuid.UUID = Field(index=True, nullable=False)
    owner_user_id: uuid.UUID = Field(index=True, nullable=False)
    owner_display_name: str = Field(default="", max_length=120, nullable=False)
    title: str = Field(default="", max_length=160, nullable=False)
    input_text: str = Field(default="", sa_column=Column(Text(), nullable=False))
    credential_id: uuid.UUID | None = Field(default=None, nullable=True)
    model: str | None = Field(default=None, max_length=160, nullable=True)
    phase: str = Field(default="pending", max_length=24, nullable=False)
    current_step_index: int = Field(default=0, nullable=False)
    steps_state_json: list[dict[str, Any]] = Field(
        default_factory=list,
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    )
    session_map_json: dict[str, str] = Field(
        default_factory=dict,
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    )
    final_output: str | None = Field(default=None, sa_column=Column(Text(), nullable=True))
    last_error: str | None = Field(default=None, sa_column=Column(Text(), nullable=True))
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


for _model in (RuntimeSOP, RuntimeSOPRun):
    register_workspace_scoped_model(_model)
