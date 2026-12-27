from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(UTC)


class GatewayBase(DeclarativeBase):
    pass


class Provider(GatewayBase):
    __tablename__ = "providers"
    __table_args__ = (
        UniqueConstraint("tenant_id", "slug", name="uq_gateway_providers_tenant_slug"),
        {"schema": "gateway"},
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    vendor: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    protocol: Mapped[str] = mapped_column(
        String(40), default="openai_compatible", nullable=False
    )
    base_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    api_key_encrypted: Mapped[str] = mapped_column(Text, default="", nullable=False)
    api_key_masked: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    key_routing: Mapped[str] = mapped_column(String(24), default="order", nullable=False)
    sink_on_429: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    models: Mapped[list[Any]] = mapped_column(JSON, default=list, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    timeout_seconds: Mapped[float] = mapped_column(Float, default=30.0, nullable=False)
    extra_config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    group_members: Mapped[list[RouteGroupMember]] = relationship(
        back_populates="provider", cascade="all, delete-orphan"
    )
    keys: Mapped[list[ProviderKey]] = relationship(
        back_populates="provider",
        cascade="all, delete-orphan",
        order_by="ProviderKey.position",
    )


class ProviderKey(GatewayBase):
    __tablename__ = "provider_keys"
    __table_args__ = {"schema": "gateway"}

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    provider_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("gateway.providers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    api_key_encrypted: Mapped[str] = mapped_column(Text, default="", nullable=False)
    api_key_masked: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    request_headers_encrypted: Mapped[str] = mapped_column(
        Text, default="", nullable=False
    )
    balance_request_headers_encrypted: Mapped[str] = mapped_column(
        Text, default="", nullable=False
    )
    balance_url: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    balance_path: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    balance_method: Mapped[str] = mapped_column(String(8), default="GET", nullable=False)
    balance_token_encrypted: Mapped[str] = mapped_column(
        Text, default="", nullable=False
    )
    balance_token_masked: Mapped[str] = mapped_column(
        String(64), default="", nullable=False
    )
    low_balance_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    weight: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    request_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_balance: Mapped[str | None] = mapped_column(String(80), nullable=True)
    last_balance_numeric: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_balance_detail: Mapped[str | None] = mapped_column(String(240), nullable=True)
    last_balance_error: Mapped[str | None] = mapped_column(String(300), nullable=True)
    last_balance_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    provider: Mapped[Provider] = relationship(back_populates="keys")


class RouteGroup(GatewayBase):
    __tablename__ = "route_groups"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id", "slug", name="uq_gateway_route_groups_tenant_slug"
        ),
        {"schema": "gateway"},
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    description: Mapped[str] = mapped_column(String(400), default="", nullable=False)
    strategy: Mapped[str] = mapped_column(
        String(32), default="priority", nullable=False
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    semantic_pii_enabled: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    members: Mapped[list[RouteGroupMember]] = relationship(
        back_populates="group",
        cascade="all, delete-orphan",
        order_by="RouteGroupMember.position",
    )


class RouteGroupMember(GatewayBase):
    __tablename__ = "route_group_members"
    __table_args__ = {"schema": "gateway"}

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    group_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("gateway.route_groups.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    provider_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("gateway.providers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    model_id: Mapped[str] = mapped_column(String(160), nullable=False)
    weight: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    group: Mapped[RouteGroup] = relationship(back_populates="members")
    provider: Mapped[Provider] = relationship(back_populates="group_members")


class ApiKey(GatewayBase):
    __tablename__ = "api_keys"
    __table_args__ = {"schema": "gateway"}

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    workspace_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, nullable=True, index=True
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    key_prefix: Mapped[str] = mapped_column(String(24), nullable=False)
    key_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allowed_groups: Mapped[list[Any]] = mapped_column(JSON, default=list, nullable=False)
    token_quota_monthly: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    reserved_monthly: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    budget_month: Mapped[str] = mapped_column(String(7), default="", nullable=False)
    rate_limit_rpm: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    semantic_pii_enabled: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False
    )
    total_requests: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class RedactionConfig(GatewayBase):
    __tablename__ = "redaction_config"
    __table_args__ = (
        UniqueConstraint("tenant_id", name="uq_gateway_redaction_config_tenant"),
        {"schema": "gateway"},
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    fail_closed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    ttl_seconds: Mapped[int] = mapped_column(Integer, default=3600, nullable=False)
    hmac_salt: Mapped[str] = mapped_column(String(128), nullable=False)
    semantic_pii_url: Mapped[str] = mapped_column(
        String(500), default="", nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class RedactionRule(GatewayBase):
    __tablename__ = "redaction_rules"
    __table_args__ = {"schema": "gateway"}

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(40), default="custom", nullable=False)
    pattern: Mapped[str] = mapped_column(Text, nullable=False)
    placeholder_prefix: Mapped[str] = mapped_column(
        String(40), default="REDACTED", nullable=False
    )
    validator: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_builtin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    description: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class GatewayRequest(GatewayBase):
    __tablename__ = "gateway_requests"
    __table_args__ = {"schema": "gateway"}

    id: Mapped[str] = mapped_column(String(48), primary_key=True)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    workspace_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, nullable=True, index=True
    )
    api_key_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid,
        ForeignKey("gateway.api_keys.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    api_key_name: Mapped[str] = mapped_column(
        String(120), default="playground", nullable=False
    )
    session_id: Mapped[str] = mapped_column(
        String(120), default="default", nullable=False, index=True
    )
    agent_name: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    span_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    parent_span_id: Mapped[str | None] = mapped_column(
        String(32), nullable=True, index=True
    )
    reply_id: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    requested_model: Mapped[str] = mapped_column(String(160), nullable=False)
    resolved_group: Mapped[str | None] = mapped_column(String(80), nullable=True)
    final_provider_slug: Mapped[str | None] = mapped_column(String(80), nullable=True)
    final_model: Mapped[str | None] = mapped_column(String(160), nullable=True)
    stream: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), default="pending", nullable=False, index=True
    )
    http_status: Mapped[int] = mapped_column(Integer, default=200, nullable=False)
    redaction_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    cache_read_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    cache_write_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    context_window: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    prompt_breakdown: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    turn_summary: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    ttft_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    tps: Mapped[float | None] = mapped_column(Float, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )

    attempts: Mapped[list[RequestAttempt]] = relationship(
        back_populates="request",
        cascade="all, delete-orphan",
        order_by="RequestAttempt.attempt_index",
    )


class RequestAttempt(GatewayBase):
    __tablename__ = "request_attempts"
    __table_args__ = {"schema": "gateway"}

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    request_id: Mapped[str] = mapped_column(
        String(48),
        ForeignKey("gateway.gateway_requests.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    attempt_index: Mapped[int] = mapped_column(Integer, nullable=False)
    provider_slug: Mapped[str] = mapped_column(String(80), nullable=False)
    provider_name: Mapped[str] = mapped_column(String(120), nullable=False)
    model_id: Mapped[str] = mapped_column(String(160), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    http_status: Mapped[int] = mapped_column(Integer, default=200, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error_type: Mapped[str | None] = mapped_column(String(80), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    request: Mapped[GatewayRequest] = relationship(back_populates="attempts")


class TraceSpan(GatewayBase):
    __tablename__ = "trace_spans"
    __table_args__ = (
        UniqueConstraint(
            "tenant_id",
            "trace_id",
            "span_id",
            name="uq_gateway_trace_spans_tenant_trace_span",
        ),
        {"schema": "gateway"},
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    workspace_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, nullable=True, index=True
    )
    trace_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    span_id: Mapped[str] = mapped_column(String(32), nullable=False)
    parent_span_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    session_id: Mapped[str] = mapped_column(
        String(120), default="default", nullable=False, index=True
    )
    agent_name: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    reply_id: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    operation: Mapped[str] = mapped_column(String(40), nullable=False)
    name: Mapped[str] = mapped_column(String(160), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="unset", nullable=False)
    start_time_ms: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    end_time_ms: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    gateway_request_id: Mapped[str | None] = mapped_column(
        String(48), nullable=True, index=True
    )
    attributes: Mapped[dict[str, Any]] = mapped_column(
        JSON, default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )


class AlertConfig(GatewayBase):
    """Per-tenant gateway alert policy (reuses Synapse Platform MailAccount for SMTP delivery)."""

    __tablename__ = "alert_config"
    __table_args__ = (
        UniqueConstraint("tenant_id", name="uq_gateway_alert_config_tenant"),
        {"schema": "gateway"},
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Optional logical reference to Synapse Platform MailAccount.id (NULL = use tenant default active account)
    mail_account_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    to_emails: Mapped[list[Any]] = mapped_column(JSON, default=list, nullable=False)
    cooldown_minutes: Mapped[int] = mapped_column(Integer, default=15, nullable=False)
    alert_on_failover: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    alert_on_all_failed: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    alert_on_low_balance: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class AlertLog(GatewayBase):
    __tablename__ = "alert_logs"
    __table_args__ = {"schema": "gateway"}

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    tenant_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    severity: Mapped[str] = mapped_column(
        String(24), default="warning", nullable=False
    )
    subject: Mapped[str] = mapped_column(String(240), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    recipients: Mapped[list[Any]] = mapped_column(JSON, default=list, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="sent", nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False, index=True
    )


GATEWAY_OWNED_TABLES = (
    "providers",
    "provider_keys",
    "route_groups",
    "route_group_members",
    "api_keys",
    "redaction_config",
    "redaction_rules",
    "gateway_requests",
    "request_attempts",
    "trace_spans",
    "alert_config",
    "alert_logs",
)
