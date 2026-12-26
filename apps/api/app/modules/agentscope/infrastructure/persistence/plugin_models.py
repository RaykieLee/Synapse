"""Plugin registry projections. Defaults and constraints live in the migration."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Column, DateTime, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.platform.web_api import register_workspace_scoped_model


class PluginArtifact(SQLModel, table=True):
    __tablename__ = "plugin_artifact"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    workspace_id: UUID = Field()
    plugin_id: str = Field()
    plugin_type: str = Field()
    trust_tier: str = Field()
    display_name: str = Field()
    description: str = Field(default="")
    owner_user_id: UUID = Field()
    source_catalog_id: UUID | None = Field(default=None)
    status: str = Field(default="active")
    created_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )
    updated_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )


register_workspace_scoped_model(PluginArtifact)


class PluginVersion(SQLModel, table=True):
    __tablename__ = "plugin_version"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    workspace_id: UUID = Field()
    artifact_id: UUID = Field()
    plugin_id: str = Field()
    semver: str = Field()
    plugin_type: str = Field()
    trust_tier: str = Field()
    lifecycle_state: str = Field(default="draft")
    artifact_format: str = Field()
    object_bucket: str = Field()
    object_key: str = Field()
    sha256: str = Field()
    size_bytes: int = Field()
    synapse_api_range: str = Field()
    agentscope_spec: str = Field()
    isolation_mode: str = Field()
    entrypoint_module: str = Field(default="")
    entrypoint_symbol: str = Field(default="")
    manifest_json: dict[str, Any] = Field(sa_column=Column(JSONB))
    permissions_json: dict[str, Any] = Field(sa_column=Column(JSONB), default={})
    scan_report_json: dict[str, Any] = Field(sa_column=Column(JSONB), default={})
    signature_jws: str | None = Field(default=None)
    signing_key_id: str | None = Field(default=None)
    yank_reason: str | None = Field(default=None)
    uploaded_by: UUID = Field()
    verified_at: datetime | None = Field(
        sa_column=Column(DateTime(timezone=True)), default=None
    )
    activated_at: datetime | None = Field(
        sa_column=Column(DateTime(timezone=True)), default=None
    )
    yanked_at: datetime | None = Field(
        sa_column=Column(DateTime(timezone=True)), default=None
    )
    created_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )
    updated_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )


register_workspace_scoped_model(PluginVersion)


class PluginBinding(SQLModel, table=True):
    __tablename__ = "plugin_binding"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    workspace_id: UUID = Field()
    target_kind: str = Field()
    target_id: UUID = Field()
    plugin_type: str = Field()
    plugin_id: str = Field()
    active_version_id: UUID = Field()
    previous_version_id: UUID | None = Field(default=None)
    pinned_semver: str = Field()
    pinned_sha256: str = Field()
    pin_mode: str = Field(default="exact")
    config_json: dict[str, Any] = Field(sa_column=Column(JSONB), default={})
    auto_rollback_yank: bool = Field(default=True)
    enabled: bool = Field(default=True)
    health_state: str = Field(default="pending")
    last_health_error: str | None = Field(default=None)
    binding_revision: int = Field(default=1)
    updated_by: UUID = Field()
    created_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )
    updated_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )


register_workspace_scoped_model(PluginBinding)


class PluginAuditEvent(SQLModel, table=True):
    __tablename__ = "plugin_audit_event"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    workspace_id: UUID = Field()
    plugin_id: str = Field()
    version_id: UUID | None = Field(default=None)
    binding_id: UUID | None = Field(default=None)
    action: str = Field()
    actor_user_id: UUID | None = Field(default=None)
    pod_id: str | None = Field(default=None)
    request_id: str = Field()
    detail_json: dict[str, Any] = Field(sa_column=Column(JSONB), default={})
    created_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )


register_workspace_scoped_model(PluginAuditEvent)


class TenantPluginCatalog(SQLModel, table=True):
    __tablename__ = "tenant_plugin_catalog"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    plugin_id: str = Field()
    semver: str = Field()
    plugin_type: str = Field()
    object_bucket: str = Field()
    object_key: str = Field()
    sha256: str = Field()
    signature_jws: str = Field()
    signing_key_id: str = Field()
    manifest_json: dict[str, Any] = Field(sa_column=Column(JSONB))
    lifecycle_state: str = Field(default="verified")
    approved_by: UUID = Field()
    approved_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )
