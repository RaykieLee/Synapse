"""Dual-RLS workspace-scoped control-plane models for AgentScope v2 resources."""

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
    """Return timezone-aware UTC timestamp for model defaults."""
    return datetime.now(UTC)


class RuntimeResource(SQLModel, table=True):
    """Authoritative Synapse ownership and runtime mapping for AgentScope assets."""

    __tablename__ = "runtime_resource"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_resource_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "resource_type",
            "runtime_resource_id",
            name="uq_runtime_resource_external",
        ),
        Index(
            "ix_runtime_resource_scope",
            "tenant_id",
            "workspace_id",
            "resource_type",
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
    resource_type: str = Field(max_length=32, nullable=False)
    resource_scope: str = Field(max_length=16, nullable=False)
    name: str = Field(max_length=120, nullable=False)
    description: str = Field(default="", sa_column=Column(Text(), nullable=False))
    runtime_provider: str = Field(default="agentscope", max_length=32, nullable=False)
    runtime_owner_id: str = Field(max_length=64, nullable=False)
    runtime_resource_id: str = Field(max_length=128, nullable=False)
    status: str = Field(default="active", max_length=32, nullable=False)
    config_json: dict[str, Any] = Field(
        default_factory=dict,
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    )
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


class RuntimeCredential(SQLModel, table=True):
    """Encrypted Gateway credential authority with masked display metadata."""

    __tablename__ = "runtime_credential"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_credential_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "scope",
            "runtime_owner_id",
            "name",
            name="uq_runtime_credential_scope_name",
        ),
        Index(
            "ix_runtime_credential_scope",
            "tenant_id",
            "workspace_id",
            "scope",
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
    scope: str = Field(max_length=16, nullable=False)
    name: str = Field(max_length=80, nullable=False)
    key_prefix_masked: str = Field(max_length=64, nullable=False)
    encrypted_gateway_key: str = Field(sa_column=Column(Text(), nullable=False))
    runtime_owner_id: str = Field(max_length=64, nullable=False)
    runtime_credential_id: str = Field(max_length=128, nullable=False)
    status: str = Field(default="active", max_length=32, nullable=False)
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


class RuntimeSchedule(SQLModel, table=True):
    """Main-DB authoritative personal scheduled task with distributed lease state."""

    __tablename__ = "runtime_schedule"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_schedule_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_schedule_scope_identity",
        ),
        Index(
            "ix_runtime_schedule_due",
            "tenant_id",
            "status",
            "enabled",
            "next_run_at",
            "lease_until",
        ),
        Index(
            "ix_runtime_schedule_owner",
            "tenant_id",
            "workspace_id",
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
    name: str = Field(max_length=120, nullable=False)
    description: str = Field(default="", sa_column=Column(Text(), nullable=False))
    agent_id: uuid.UUID = Field(nullable=False)
    credential_id: uuid.UUID = Field(nullable=False)
    model: str = Field(max_length=160, nullable=False)
    prompt: str = Field(sa_column=Column(Text(), nullable=False))
    interval_minutes: int = Field(default=60, nullable=False)
    cron_expr: str | None = Field(default=None, max_length=120)
    timezone: str = Field(default="UTC", max_length=128, nullable=False)
    session_mode: str = Field(default="stateless", max_length=16, nullable=False)
    bound_session_id: uuid.UUID | None = Field(default=None)
    enabled: bool = Field(default=True, nullable=False)
    status: str = Field(default="active", max_length=32, nullable=False)
    status_reason: str = Field(default="", sa_column=Column(Text(), nullable=False))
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
    last_run_status: str | None = Field(default=None, max_length=32, nullable=True)
    last_error: str | None = Field(
        default=None, sa_column=Column(Text(), nullable=True)
    )
    lease_owner: str | None = Field(default=None, max_length=120, nullable=True)
    lease_until: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )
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


class RuntimeScheduleDispatch(SQLModel, table=True):
    """Execution dispatch ledger for manual and scheduled runs."""

    __tablename__ = "runtime_schedule_dispatch"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_schedule_dispatch_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["schedule_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_schedule.id",
                "agentscope.runtime_schedule.tenant_id",
                "agentscope.runtime_schedule.workspace_id",
            ],
            name="fk_runtime_schedule_dispatch_schedule",
            ondelete="CASCADE",
        ),
        Index(
            "ix_runtime_schedule_dispatch_lookup",
            "tenant_id",
            "workspace_id",
            "schedule_id",
            "started_at",
        ),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    schedule_id: uuid.UUID = Field(nullable=False)
    owner_user_id: uuid.UUID = Field(nullable=False)
    trigger_kind: str = Field(default="scheduled", max_length=32, nullable=False)
    status: str = Field(max_length=32, nullable=False)
    request_id: str = Field(max_length=128, nullable=False)
    runtime_session_id: str | None = Field(default=None, max_length=128, nullable=True)
    session_id: uuid.UUID | None = Field(default=None)
    error_message: str | None = Field(
        default=None, sa_column=Column(Text(), nullable=True)
    )
    started_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=False,
    )
    finished_at: datetime | None = Field(
        default=None,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=True,
    )


class RuntimeToolPolicy(SQLModel, table=True):
    """Workspace-level tool risk policy override (allow / ask / deny)."""

    __tablename__ = "runtime_tool_policy"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_tool_policy_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "tool_name",
            name="uq_runtime_tool_policy_name",
        ),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    tool_name: str = Field(max_length=160, nullable=False)
    action: str = Field(max_length=16, nullable=False)
    updated_by: uuid.UUID = Field(nullable=False)
    note: str = Field(default="", sa_column=Column(Text(), nullable=False))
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


class RuntimeToolAudit(SQLModel, table=True):
    """Workspace-scoped structured audit record for tool approval & execution decisions."""

    __tablename__ = "runtime_tool_audit"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_tool_audit_workspace",
            ondelete="CASCADE",
        ),
        Index(
            "ix_runtime_tool_audit_lookup",
            "tenant_id",
            "workspace_id",
            "tool_name",
            "decision",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    actor_user_id: uuid.UUID = Field(nullable=False)
    session_id: uuid.UUID | None = Field(default=None, nullable=True)
    approval_id: str | None = Field(default=None, max_length=128, nullable=True)
    tool_name: str = Field(max_length=160, nullable=False)
    decision: str = Field(max_length=32, nullable=False)
    request_id: str = Field(max_length=128, nullable=False)
    detail_json: dict[str, Any] = Field(
        default_factory=dict,
        sa_column=Column(JSON().with_variant(JSONB(), "postgresql"), nullable=False),
    )
    created_at: datetime = Field(
        default_factory=get_datetime_utc,
        sa_type=DateTime(timezone=True),  # type: ignore[call-overload]
        nullable=False,
    )


class RuntimeKnowledgeBase(SQLModel, table=True):
    """Workspace-shared or personal permissioned knowledge base metadata."""

    __tablename__ = "runtime_knowledge_base"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_kb_workspace",
            ondelete="CASCADE",
        ),
        UniqueConstraint(
            "id",
            "tenant_id",
            "workspace_id",
            name="uq_runtime_kb_scope_identity",
        ),
        UniqueConstraint(
            "tenant_id",
            "workspace_id",
            "resource_scope",
            "owner_user_id",
            "name",
            name="uq_runtime_kb_name_scope",
        ),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    owner_user_id: uuid.UUID = Field(index=True, nullable=False)
    owner_display_name: str = Field(default="", max_length=120, nullable=False)
    resource_scope: str = Field(default="personal", max_length=24, nullable=False)
    name: str = Field(max_length=120, nullable=False)
    description: str = Field(default="", sa_column=Column(Text(), nullable=False))
    embedding_credential_id: uuid.UUID | None = Field(default=None, nullable=True)
    embedding_model: str | None = Field(default=None, max_length=160, nullable=True)
    rerank_credential_id: uuid.UUID | None = Field(default=None, nullable=True)
    rerank_model: str | None = Field(default=None, max_length=160, nullable=True)
    native_id: str | None = Field(default=None, max_length=80, nullable=True)
    native_credential_id: str | None = Field(default=None, max_length=80, nullable=True)
    embedding_dimensions: int | None = Field(default=None)
    chunk_size: int = Field(default=512, nullable=False)
    chunk_overlap: int = Field(default=50, nullable=False)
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


class RuntimeKnowledgeDocument(SQLModel, table=True):
    """Row-level & workspace-scoped document backed by FileAsset or inline text."""

    __tablename__ = "runtime_knowledge_document"
    __table_args__ = (
        ForeignKeyConstraint(
            ["workspace_id", "tenant_id"],
            ["workspace.id", "workspace.tenant_id"],
            name="fk_runtime_kb_doc_workspace",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["knowledge_base_id", "tenant_id", "workspace_id"],
            [
                "agentscope.runtime_knowledge_base.id",
                "agentscope.runtime_knowledge_base.tenant_id",
                "agentscope.runtime_knowledge_base.workspace_id",
            ],
            name="fk_runtime_kb_doc_base",
            ondelete="CASCADE",
        ),
        Index(
            "ix_runtime_kb_doc_lookup",
            "tenant_id",
            "workspace_id",
            "knowledge_base_id",
            "created_at",
        ),
        {"schema": "agentscope"},
    )

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    tenant_id: uuid.UUID = Field(index=True, nullable=False)
    workspace_id: uuid.UUID = Field(index=True, nullable=False)
    knowledge_base_id: uuid.UUID = Field(index=True, nullable=False)
    owner_user_id: uuid.UUID = Field(index=True, nullable=False)
    owner_display_name: str = Field(default="", max_length=120, nullable=False)
    resource_scope: str = Field(default="workspace", max_length=24, nullable=False)
    title: str = Field(max_length=200, nullable=False)
    file_asset_id: uuid.UUID | None = Field(default=None, index=True, nullable=True)
    content_text: str = Field(default="", sa_column=Column(Text(), nullable=False))
    chunk_count: int = Field(default=1, nullable=False)
    status: str = Field(default="active", max_length=24, nullable=False)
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


for _model in (
    RuntimeResource,
    RuntimeCredential,
    RuntimeSchedule,
    RuntimeScheduleDispatch,
    RuntimeToolPolicy,
    RuntimeToolAudit,
    RuntimeKnowledgeBase,
    RuntimeKnowledgeDocument,
):
    register_workspace_scoped_model(_model)
