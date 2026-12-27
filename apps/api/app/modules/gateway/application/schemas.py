from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.modules.gateway.domain.request_headers import (
    MAX_HEADER_NAME_LENGTH,
    MAX_HEADER_VALUE_LENGTH,
    MAX_REQUEST_HEADERS,
    validate_header_name,
    validate_header_value,
)

# --- Providers ---


class ProviderRequestHeader(BaseModel):
    name: str = Field(..., min_length=1, max_length=MAX_HEADER_NAME_LENGTH)
    value: str = Field(default="", max_length=MAX_HEADER_VALUE_LENGTH)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, value: str) -> str:
        return validate_header_name(value)

    @field_validator("value")
    @classmethod
    def _validate_value(cls, value: str) -> str:
        return validate_header_value(value)


class ProviderKeyIn(BaseModel):
    label: str = ""
    api_key: str = ""
    enabled: bool = True
    weight: int = Field(default=1, ge=1, le=1000)
    request_headers: list[ProviderRequestHeader] = Field(
        default_factory=list, max_length=MAX_REQUEST_HEADERS
    )
    balance_request_headers: list[ProviderRequestHeader] = Field(
        default_factory=list, max_length=MAX_REQUEST_HEADERS
    )
    balance_url: str = ""
    balance_path: str = ""
    balance_method: Literal["GET", "POST"] = "GET"
    balance_token: str = ""
    low_balance_threshold: float | None = Field(default=None, ge=0)


class ProviderKeyCreate(BaseModel):
    label: str = ""
    api_key: str = Field(..., min_length=1)
    enabled: bool = True
    weight: int = Field(default=1, ge=1, le=1000)
    request_headers: list[ProviderRequestHeader] = Field(
        default_factory=list, max_length=MAX_REQUEST_HEADERS
    )
    balance_request_headers: list[ProviderRequestHeader] = Field(
        default_factory=list, max_length=MAX_REQUEST_HEADERS
    )
    balance_url: str = ""
    balance_path: str = ""
    balance_method: Literal["GET", "POST"] = "GET"
    balance_token: str = ""
    low_balance_threshold: float | None = Field(default=None, ge=0)


class ProviderKeyUpdate(BaseModel):
    label: str | None = None
    api_key: str | None = None
    enabled: bool | None = None
    weight: int | None = Field(default=None, ge=1, le=1000)
    position: int | None = Field(default=None, ge=0)
    request_headers: list[ProviderRequestHeader] | None = None
    balance_request_headers: list[ProviderRequestHeader] | None = None
    balance_url: str | None = None
    balance_path: str | None = None
    balance_method: Literal["GET", "POST"] | None = None
    balance_token: str | None = None
    low_balance_threshold: float | None = Field(default=None, ge=0)


class ProviderKeyOut(BaseModel):
    id: uuid.UUID
    provider_id: uuid.UUID
    label: str
    api_key_masked: str
    request_headers: list[ProviderRequestHeader] = Field(default_factory=list)
    balance_request_headers: list[ProviderRequestHeader] = Field(
        default_factory=list
    )
    balance_url: str = ""
    balance_path: str = ""
    balance_method: Literal["GET", "POST"] = "GET"
    balance_token_masked: str = ""
    has_balance_token: bool = False
    low_balance_threshold: float | None = None
    enabled: bool
    position: int
    weight: int
    request_count: int
    last_balance: str | None = None
    last_balance_numeric: float | None = None
    last_balance_detail: str | None = None
    last_balance_error: str | None = None
    last_balance_at: datetime | None = None
    is_low_balance: bool = False
    in_cooldown: bool = False
    created_at: datetime

    model_config = {"from_attributes": True}


class ProviderCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    slug: str = Field(
        ..., min_length=1, max_length=80, pattern=r"^[a-z0-9][a-z0-9_-]*$"
    )
    vendor: str = ""
    protocol: Literal[
        "openai_compatible", "anthropic", "gemini", "litellm_native", "mock"
    ] = "openai_compatible"
    base_url: str = ""
    api_key: str = ""
    keys: list[ProviderKeyIn] = Field(default_factory=list)
    key_routing: Literal["order", "rotate", "weighted", "least_used"] = "order"
    sink_on_429: bool = False
    models: list[str] = Field(default_factory=list)
    enabled: bool = True
    timeout_seconds: float = Field(default=30.0, ge=1.0, le=300.0)
    extra_config: dict[str, Any] = Field(default_factory=dict)


class ProviderUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    vendor: str | None = None
    protocol: (
        Literal["openai_compatible", "anthropic", "gemini", "litellm_native", "mock"]
        | None
    ) = None
    base_url: str | None = None
    api_key: str | None = None
    key_routing: Literal["order", "rotate", "weighted", "least_used"] | None = None
    sink_on_429: bool | None = None
    models: list[str] | None = None
    enabled: bool | None = None
    timeout_seconds: float | None = Field(default=None, ge=1.0, le=300.0)
    extra_config: dict[str, Any] | None = None


class ProviderOut(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    vendor: str = ""
    protocol: str
    base_url: str
    api_key_masked: str
    has_api_key: bool
    key_routing: str = "order"
    sink_on_429: bool = False
    keys: list[ProviderKeyOut] = Field(default_factory=list)
    models: list[str]
    enabled: bool
    timeout_seconds: float
    extra_config: dict[str, Any]
    in_cooldown: bool = False
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# --- Vendor Catalog & Dynamic Model Discovery ---


class VendorCatalogModelOut(BaseModel):
    id: str
    context_window: int | None = None
    max_output_tokens: int | None = None
    recommended: bool = True


class VendorCatalogItemOut(BaseModel):
    id: str
    label: str
    label_zh: str
    category: Literal["international", "china", "cloud_local"]
    icon: str
    monochrome: bool = False
    protocol: Literal[
        "openai_compatible", "anthropic", "gemini", "litellm_native", "mock"
    ]
    base_url: str
    models: list[str]
    model_details: list[VendorCatalogModelOut]
    supports_model_discovery: bool
    requires_api_key_for_discovery: bool
    description: str
    description_zh: str


class VendorCatalogOut(BaseModel):
    version: str
    litellm_version: str
    vendors: list[VendorCatalogItemOut]


class ProviderModelDiscoverRequest(BaseModel):
    protocol: Literal[
        "openai_compatible", "anthropic", "gemini", "litellm_native", "mock"
    ] = "openai_compatible"
    vendor: str = ""
    base_url: str = ""
    api_key: str | None = None
    request_headers: list[ProviderRequestHeader] | None = None
    provider_id: uuid.UUID | None = None
    timeout_seconds: float = Field(default=10.0, ge=2.0, le=30.0)


class DiscoveredModelOut(BaseModel):
    id: str
    display_name: str | None = None
    owned_by: str | None = None
    context_window: int | None = None
    max_output_tokens: int | None = None
    source: Literal["upstream", "catalog", "litellm", "mock"]
    recommended: bool = False


class ProviderModelDiscoverOut(BaseModel):
    source: Literal["upstream", "catalog_fallback", "mock"]
    discovery_protocol: Literal[
        "openai_models",
        "anthropic_models",
        "gemini_models",
        "ollama_tags",
        "mock",
        "catalog",
    ]
    endpoint_url: str
    credential_source: Literal["draft_key", "stored_key", "none"]
    credential_masked: str = ""
    models: list[DiscoveredModelOut]
    total: int
    latency_ms: int
    warning: str | None = None
    warning_code: (
        Literal[
            "UPSTREAM_AUTH_FAILED",
            "UPSTREAM_TIMEOUT",
            "UPSTREAM_UNSUPPORTED",
            "NO_API_KEY",
            "EMPTY_UPSTREAM_LIST",
            "UPSTREAM_ERROR",
        ]
        | None
    ) = None
    upstream_error: str | None = None


# --- Route Groups ---


class RouteGroupMemberIn(BaseModel):
    provider_id: uuid.UUID
    model_id: str = Field(..., min_length=1, max_length=160)
    weight: int = Field(default=100, ge=1, le=1000)
    position: int = Field(default=0, ge=0)
    enabled: bool = True


class RouteGroupMemberOut(BaseModel):
    id: uuid.UUID
    provider_id: uuid.UUID
    provider_slug: str = ""
    provider_name: str = ""
    model_id: str
    weight: int
    position: int
    enabled: bool


class RouteGroupCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    slug: str = Field(
        ..., min_length=1, max_length=80, pattern=r"^[a-z0-9][a-z0-9_-]*$"
    )
    description: str = ""
    strategy: Literal["priority", "weighted", "round_robin"] = "priority"
    enabled: bool = True
    semantic_pii_enabled: bool = False
    members: list[RouteGroupMemberIn] = Field(default_factory=list)


class RouteGroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    strategy: Literal["priority", "weighted", "round_robin"] | None = None
    enabled: bool | None = None
    semantic_pii_enabled: bool | None = None
    members: list[RouteGroupMemberIn] | None = None


class RouteGroupOut(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    description: str
    strategy: str
    enabled: bool
    semantic_pii_enabled: bool = False
    members: list[RouteGroupMemberOut]
    created_at: datetime
    updated_at: datetime


# --- API Keys (Tenant-scoped with optional Workspace scope) ---


class ApiKeyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    workspace_id: uuid.UUID | None = None
    allowed_groups: list[str] = Field(default_factory=list)
    token_quota_monthly: int | None = Field(default=None, ge=0, le=10**15)
    rate_limit_rpm: int = Field(default=60, ge=1, le=100000)
    enabled: bool = True
    semantic_pii_enabled: bool = False


class ApiKeyUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    workspace_id: uuid.UUID | None = None
    clear_workspace: bool = False
    allowed_groups: list[str] | None = None
    token_quota_monthly: int | None = Field(default=None, ge=0, le=10**15)
    rate_limit_rpm: int | None = Field(default=None, ge=1, le=100000)
    enabled: bool | None = None
    semantic_pii_enabled: bool | None = None


class ApiKeyOut(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID | None = None
    created_by: uuid.UUID | None = None
    name: str
    key_prefix: str
    enabled: bool
    allowed_groups: list[str]
    token_quota_monthly: int | None = Field(default=None, ge=0, le=10**15)
    rate_limit_rpm: int
    semantic_pii_enabled: bool = False
    total_requests: int
    total_tokens: int
    last_used_at: datetime | None
    created_at: datetime

    model_config = {"from_attributes": True}


class ApiKeyCreatedOut(ApiKeyOut):
    raw_key: str


# --- Redaction / Masking ---


class RedactionConfigUpdate(BaseModel):
    enabled: bool | None = None
    fail_closed: bool | None = None
    ttl_seconds: int | None = Field(default=None, ge=60, le=86400)
    semantic_pii_url: str | None = None


class RedactionConfigOut(BaseModel):
    enabled: bool
    fail_closed: bool
    ttl_seconds: int
    semantic_pii_url: str = ""
    active_mappings: int = 0
    cache_hits: int = 0
    cache_misses: int = 0
    cache_entries: int = 0
    rules_version: str = ""


class RedactionRuleCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    category: Literal[
        "secret", "personal", "network", "crypto", "email", "phone", "ip", "custom"
    ] = "custom"
    pattern: str = Field(..., min_length=1)
    placeholder_prefix: str = Field(default="CUSTOM", min_length=1, max_length=40)
    validator: str = ""
    enabled: bool = True
    description: str = ""


class RedactionRuleUpdate(BaseModel):
    name: str | None = None
    category: (
        Literal[
            "secret", "personal", "network", "crypto", "email", "phone", "ip", "custom"
        ]
        | None
    ) = None
    pattern: str | None = None
    placeholder_prefix: str | None = None
    validator: str | None = None
    enabled: bool | None = None
    description: str | None = None


class RedactionRuleOut(BaseModel):
    id: uuid.UUID
    name: str
    category: str
    pattern: str
    placeholder_prefix: str
    validator: str = ""
    enabled: bool
    is_builtin: bool
    description: str

    model_config = {"from_attributes": True}


class RedactionTestRequest(BaseModel):
    text: str
    session_id: str = "sandbox-session"
    use_semantic_pii: bool = False


class RedactionMatchOut(BaseModel):
    rule_name: str
    category: str
    placeholder: str
    original_preview: str
    layer: str = "tier1_regex"


class RedactionTestResponse(BaseModel):
    original: str
    redacted: str
    restored: str
    redaction_count: int
    cache_hit: bool = False
    semantic_used: bool = False
    matches: list[RedactionMatchOut]


# --- Usage & Logs ---


class RequestAttemptOut(BaseModel):
    id: uuid.UUID
    attempt_index: int
    provider_slug: str
    provider_name: str
    model_id: str
    status: str
    http_status: int
    latency_ms: int
    error_type: str | None
    error_message: str | None
    created_at: datetime

    model_config = {"from_attributes": True}


class GatewayRequestOut(BaseModel):
    id: str
    workspace_id: uuid.UUID | None = None
    api_key_name: str
    session_id: str = "default"
    agent_name: str = ""
    trace_id: str | None = None
    span_id: str | None = None
    parent_span_id: str | None = None
    reply_id: str | None = None
    requested_model: str
    resolved_group: str | None
    final_provider_slug: str | None
    final_model: str | None
    stream: bool
    status: str
    http_status: int
    redaction_count: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    context_window: int = 0
    prompt_breakdown: dict[str, Any] | None = None
    turn_summary: dict[str, Any] | None = None
    latency_ms: int
    ttft_ms: int | None
    tps: float | None = None
    error_message: str | None
    created_at: datetime
    attempts: list[RequestAttemptOut] = Field(default_factory=list)

    model_config = {"from_attributes": True}


class UsageSeriesPointOut(BaseModel):
    bucket: str
    requests: int
    failed: int
    prompt_tokens: int
    completion_tokens: int
    cache_read_tokens: int
    total_tokens: int


class UsageRequestsSummaryOut(BaseModel):
    total_requests: int
    succeeded: int
    failed: int
    blocked: int
    retried: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    cache_read_tokens: int
    cache_write_tokens: int
    cache_hit_rate: float | None = None
    total_redactions: int
    avg_latency_ms: int
    avg_ttft_ms: int | None = None
    avg_tps: float | None = None


class UsageFilterOptionsOut(BaseModel):
    providers: list[str] = Field(default_factory=list)
    models: list[str] = Field(default_factory=list)
    api_keys: list[str] = Field(default_factory=list)
    agents: list[str] = Field(default_factory=list)


class UsageRequestsPageOut(BaseModel):
    period: str
    page: int
    page_size: int
    total: int
    items: list[GatewayRequestOut] = Field(default_factory=list)
    summary: UsageRequestsSummaryOut
    bucket_unit: str = "day"
    series: list[UsageSeriesPointOut] = Field(default_factory=list)
    filters: UsageFilterOptionsOut


class ContextTurnPointOut(BaseModel):
    request_id: str
    created_at: datetime
    prompt_tokens: int
    completion_tokens: int
    cache_read_tokens: int
    cache_write_tokens: int
    context_window: int
    fill_ratio: float
    health: str
    model: str
    provider_slug: str | None = None
    status: str
    latency_ms: int
    prompt_breakdown: dict[str, Any] | None = None
    trace_id: str | None = None
    span_id: str | None = None
    parent_span_id: str | None = None
    reply_id: str | None = None
    ttft_ms: int | None = None
    tps: float | None = None
    redaction_count: int = 0
    attempt_count: int = 1
    error_message: str | None = None
    turn_summary: dict[str, Any] | None = None


class AgentScoreDimensionOut(BaseModel):
    key: Literal["cache", "lean", "pace", "reliable"]
    points: int
    most: int


class AgentTagOut(BaseModel):
    key: str
    tone: Literal["good", "warn", "info"]
    value: float = 0.0


class AgentEvaluationOut(BaseModel):
    agent: str
    requests: int
    sessions: int
    calls: int
    errors: int
    median_prompt: int
    p90_prompt: int
    baseline: int
    growth: int
    window: int
    cache_hit_rate: float | None = None
    peak_fill: float = 0.0
    compacts: int = 0
    mcp_tokens: int = 0
    shares: dict[str, float] = Field(default_factory=dict)
    score: int
    grade: Literal["excellent", "good", "fair", "needs_care"]
    scores: list[AgentScoreDimensionOut] = Field(default_factory=list)
    tags: list[AgentTagOut] = Field(default_factory=list)
    models: list[str] = Field(default_factory=list)
    latest_request_id: str | None = None
    latest_session_id: str | None = None
    latest_time: datetime | None = None


class ContextSessionOut(BaseModel):
    session_id: str
    agent_name: str
    api_key_name: str
    latest_request_id: str
    latest_model: str
    latest_provider_slug: str | None = None
    request_count: int
    compacts: int = 0
    latest_prompt_tokens: int
    peak_prompt_tokens: int
    context_window: int
    fill_ratio: float
    peak_fill_ratio: float
    health: str
    headroom_turns: int | None = None
    cache_hit_rate: float | None = None
    total_cache_read: int
    total_prompt_tokens: int
    last_active_at: datetime
    latest_breakdown: dict[str, Any] | None = None
    series: list[ContextTurnPointOut] = Field(default_factory=list)


class UsageContextOut(BaseModel):
    period: str
    total_sessions: int
    healthy_sessions: int
    filling_sessions: int
    near_full_sessions: int
    avg_fill_ratio: float
    overall_cache_hit_rate: float | None = None
    agents: list[AgentEvaluationOut] = Field(default_factory=list)
    sessions: list[ContextSessionOut] = Field(default_factory=list)


class OverviewStatsOut(BaseModel):
    providers_total: int
    providers_enabled: int
    groups_total: int
    keys_total: int
    keys_enabled: int
    requests_total: int
    requests_succeeded: int
    requests_failed: int
    total_tokens: int
    total_redactions: int
    avg_latency_ms: int
    masking_enabled: bool
    gateway_mode: str = "proxy"
    gateway_data_plane_url: str = ""


# --- Playground ---


class PlaygroundChatRequest(BaseModel):
    model: str
    message: str
    system_prompt: str = "You are a helpful assistant."
    session_id: str = "playground-session"
    agent_name: str = "playground"
    stream: bool = False
    api_key: str | None = None
    workspace_id: uuid.UUID | None = None


# --- Alerting (reuses Synapse Platform MailAccount) ---


class PlatformMailAccountSummary(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    email: str
    host: str
    port: int
    is_default: bool


class AlertConfigUpdate(BaseModel):
    enabled: bool | None = None
    mail_account_id: uuid.UUID | None = None
    clear_mail_account: bool = False
    to_emails: list[str] | None = None
    cooldown_minutes: int | None = Field(default=None, ge=1, le=1440)
    alert_on_failover: bool | None = None
    alert_on_all_failed: bool | None = None
    alert_on_low_balance: bool | None = None


class AlertConfigOut(BaseModel):
    enabled: bool
    mail_account_id: uuid.UUID | None = None
    to_emails: list[str]
    cooldown_minutes: int
    alert_on_failover: bool
    alert_on_all_failed: bool
    alert_on_low_balance: bool
    available_mail_accounts: list[PlatformMailAccountSummary] = Field(
        default_factory=list
    )


class AlertLogOut(BaseModel):
    id: uuid.UUID
    event_type: str
    severity: str
    subject: str
    message: str
    recipients: list[str]
    status: str
    error_message: str | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class ExecutionTokenIssueRequest(BaseModel):
    api_key: str | None = Field(default=None, max_length=512)
    use_workspace_route: bool = False
    ttl_seconds: int = Field(default=300, ge=30, le=900)


class ExecutionTokenIssueOut(BaseModel):
    execution_token: str
    key_id: uuid.UUID
    expires_at: int
    ttl_seconds: int


# --- Trace Observability ---


class TraceSpanAttributesIn(BaseModel):
    tool_name: str | None = None
    tool_call_id: str | None = None
    arguments_preview: str | None = None
    result_preview: str | None = None
    model: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read_tokens: int = 0
    finish_reason: str | None = None
    error_message: str | None = None

    model_config = {"extra": "allow"}


class TraceSpanIn(BaseModel):
    span_id: str = Field(
        ..., min_length=1, max_length=32, pattern=r"^[A-Za-z0-9._:-]{1,32}$"
    )
    parent_span_id: str | None = Field(
        default=None, max_length=32, pattern=r"^[A-Za-z0-9._:-]{1,32}$"
    )
    operation: Literal["invoke_agent", "chat", "execute_tool"]
    name: str = Field(default="", max_length=160)
    status: Literal["ok", "error", "unset"] = "unset"
    start_time_ms: int = Field(default=0, ge=0)
    end_time_ms: int = Field(default=0, ge=0)
    duration_ms: int = Field(default=0, ge=0)
    gateway_request_id: str | None = Field(default=None, max_length=48)
    attributes: TraceSpanAttributesIn = Field(default_factory=TraceSpanAttributesIn)


class TraceSpanIngestRequest(BaseModel):
    trace_id: str = Field(
        ..., min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._:-]{1,64}$"
    )
    session_id: str = Field(default="default", max_length=120)
    agent_name: str = Field(default="", max_length=80)
    reply_id: str | None = Field(default=None, max_length=80)
    spans: list[TraceSpanIn] = Field(default_factory=list, max_length=200)


class TraceSpanIngestResponse(BaseModel):
    ingested: int


class TraceSpanDetailOut(BaseModel):
    span_id: str
    parent_span_id: str | None = None
    operation: Literal[
        "invoke_agent", "chat", "execute_tool", "gateway_request", "attempt"
    ]
    name: str
    status: str
    start_time_ms: int
    end_time_ms: int
    duration_ms: int
    gateway_request_id: str | None = None
    model: str | None = None
    provider_slug: str | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cache_read_tokens: int = 0
    ttft_ms: int | None = None
    tps: float | None = None
    redaction_count: int = 0
    attributes: dict[str, Any] = Field(default_factory=dict)
    turn_summary: dict[str, Any] | None = None


class UsageTraceSummaryOut(BaseModel):
    trace_id: str
    synthetic: bool = False
    session_id: str
    agent_name: str
    reply_id: str | None = None
    started_at: datetime
    duration_ms: int
    status: Literal["ok", "error"]
    span_count: int
    llm_calls: int
    tool_calls: int
    total_tokens: int
    prompt_tokens: int
    completion_tokens: int
    cache_read_tokens: int
    models: list[str] = Field(default_factory=list)
    tool_names: list[str] = Field(default_factory=list)
    user_preview: str = ""
    output_preview: str = ""
    latest_request_id: str | None = None
    spans: list[TraceSpanDetailOut] = Field(default_factory=list)


class UsageTracesOut(BaseModel):
    period: str
    total_traces: int
    total_spans: int
    total_llm_calls: int
    total_tool_calls: int
    error_traces: int
    avg_duration_ms: int
    traces: list[UsageTraceSummaryOut] = Field(default_factory=list)
