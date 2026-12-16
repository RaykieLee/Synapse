"""Pydantic request and response schemas for AgentScope v2 REST API."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

ScopeLiteral = Literal["personal", "workspace"]


class CredentialCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    scope: ScopeLiteral = "personal"
    api_key: str = Field(min_length=1, max_length=512)


class CredentialUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=80)
    scope: ScopeLiteral | None = None
    api_key: str | None = Field(default=None, max_length=512)


class CredentialPublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ScopeLiteral
    name: str
    key_prefix_masked: str
    status: str
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


class CredentialListResponse(BaseModel):
    items: list[CredentialPublic]


class GatewayModelPublic(BaseModel):
    id: str
    owned_by: str = ""
    name: str = ""
    description: str = ""
    is_route_group: bool = False
    strategy: str = ""
    member_count: int = 0


class GatewayModelsResponse(BaseModel):
    credential_id: uuid.UUID | None = None
    source: Literal["credential", "route_group"] = "credential"
    models: list[GatewayModelPublic]


class AgentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    system_prompt: str = Field(default="", max_length=16000)
    scope: ScopeLiteral = "personal"
    default_credential_id: uuid.UUID | None = None
    default_model: str | None = Field(default=None, max_length=160)


class AgentUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    system_prompt: str | None = Field(default=None, max_length=16000)
    scope: ScopeLiteral | None = None
    default_credential_id: uuid.UUID | None = None
    default_model: str | None = Field(default=None, max_length=160)


class AgentPublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ScopeLiteral
    name: str
    description: str
    system_prompt: str
    default_credential_id: uuid.UUID | None = None
    default_credential_name: str | None = None
    default_credential_available: bool = True
    default_model: str | None = None
    status: str
    version: int
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


class AgentListResponse(BaseModel):
    items: list[AgentPublic]


class SessionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(default="", max_length=120)
    agent_id: uuid.UUID
    credential_id: uuid.UUID | None = None
    model: str | None = Field(default=None, max_length=160)


class SessionUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    agent_id: uuid.UUID | None = None
    credential_id: uuid.UUID | None = None
    model: str | None = Field(default=None, max_length=160)


class SessionPublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    scope: Literal["personal"] = "personal"
    name: str
    agent_id: uuid.UUID | None = None
    agent_name: str | None = None
    agent_scope: ScopeLiteral | None = None
    agent_available: bool = False
    credential_id: uuid.UUID | None = None
    credential_name: str | None = None
    credential_available: bool = True
    model: str | None = None
    status: str
    runtime_status: str | None = None
    version: int
    created_at: datetime
    updated_at: datetime


class SessionListResponse(BaseModel):
    items: list[SessionPublic]
    total: int
    page: int
    page_size: int


class SessionMessageCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(min_length=1, max_length=32000)


class SessionMessageAcceptedResponse(BaseModel):
    session_id: uuid.UUID
    status: str
    request_id: str


class SessionMessagePublic(BaseModel):
    id: str
    role: str
    content: list[dict[str, Any]]
    name: str | None = None
    created_at: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class SessionMessagesResponse(BaseModel):
    session_id: uuid.UUID
    items: list[SessionMessagePublic]


class SessionStreamRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str | None = Field(default=None, max_length=32000)


class SessionInterruptResponse(BaseModel):
    session_id: uuid.UUID
    status: str
    interrupted: bool


class ToolApprovalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approved: bool
    reason: str = Field(default="", max_length=500)


class ToolApprovalResponse(BaseModel):
    session_id: uuid.UUID
    approval_id: str
    approved: bool
    status: str
    request_id: str


ManagedResourceKindLiteral = Literal["mcp", "skill"]
McpTransportLiteral = Literal["http", "sse", "stdio"]
ToolActionLiteral = Literal["allow", "ask", "deny"]


class ManagedResourceCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    scope: ScopeLiteral = "personal"
    transport: McpTransportLiteral | None = None
    url: str | None = Field(default=None, max_length=2000)
    command: str | None = Field(default=None, max_length=160)
    args: list[str] = Field(default_factory=list, max_length=32)
    auth_header: str | None = Field(default=None, max_length=1024)
    instructions: str = Field(default="", max_length=16000)


class ManagedResourceUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    scope: ScopeLiteral | None = None
    transport: McpTransportLiteral | None = None
    url: str | None = Field(default=None, max_length=2000)
    command: str | None = Field(default=None, max_length=160)
    args: list[str] | None = Field(default=None, max_length=32)
    auth_header: str | None = Field(default=None, max_length=1024)
    clear_auth_header: bool = False
    instructions: str | None = Field(default=None, max_length=16000)


class ManagedResourcePublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    kind: ManagedResourceKindLiteral
    scope: ScopeLiteral
    name: str
    description: str
    transport: McpTransportLiteral | None = None
    url: str | None = None
    command: str | None = None
    args: list[str] = Field(default_factory=list)
    has_auth_header: bool = False
    auth_header_masked: str | None = None
    instructions: str = ""
    status: str
    version: int
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


class ManagedResourceListResponse(BaseModel):
    items: list[ManagedResourcePublic]


class ToolPolicyUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool_name: str = Field(min_length=1, max_length=160)
    action: ToolActionLiteral
    note: str = Field(default="", max_length=500)


class ToolPolicyPublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    tool_name: str
    action: ToolActionLiteral
    updated_by: uuid.UUID
    note: str
    created_at: datetime
    updated_at: datetime


class ToolPolicyListResponse(BaseModel):
    items: list[ToolPolicyPublic]
    default_high_risk_tools: list[str]


class ToolAuditPublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    actor_user_id: uuid.UUID
    session_id: uuid.UUID | None = None
    approval_id: str | None = None
    tool_name: str
    decision: str
    request_id: str
    detail_json: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class ToolAuditListResponse(BaseModel):
    items: list[ToolAuditPublic]
    total: int
    page: int
    page_size: int


class ScheduleCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    agent_id: uuid.UUID
    credential_id: uuid.UUID | None = None
    model: str = Field(min_length=1, max_length=160)
    prompt: str = Field(min_length=1, max_length=16000)
    interval_minutes: int = Field(default=60, ge=1, le=43200)
    enabled: bool = True


class ScheduleUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    agent_id: uuid.UUID | None = None
    credential_id: uuid.UUID | None = None
    model: str | None = Field(default=None, max_length=160)
    prompt: str | None = Field(default=None, min_length=1, max_length=16000)
    interval_minutes: int | None = Field(default=None, ge=1, le=43200)
    enabled: bool | None = None


class SchedulePublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    name: str
    description: str
    agent_id: uuid.UUID
    agent_name: str | None = None
    credential_id: uuid.UUID | None = None
    credential_name: str | None = None
    model: str
    prompt: str
    interval_minutes: int
    enabled: bool
    status: str
    status_reason: str = ""
    next_run_at: datetime
    last_run_at: datetime | None = None
    last_run_status: str | None = None
    last_error: str | None = None
    version: int
    created_at: datetime
    updated_at: datetime


class ScheduleListResponse(BaseModel):
    items: list[SchedulePublic]


class ScheduleDispatchPublic(BaseModel):
    id: uuid.UUID
    schedule_id: uuid.UUID
    trigger_kind: str
    status: str
    request_id: str
    runtime_session_id: str | None = None
    error_message: str | None = None
    started_at: datetime
    finished_at: datetime | None = None


class ScheduleDispatchListResponse(BaseModel):
    schedule_id: uuid.UUID
    items: list[ScheduleDispatchPublic]


class KnowledgeBaseCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    scope: ScopeLiteral = "personal"
    embedding_credential_id: uuid.UUID | None = None
    embedding_model: str | None = Field(default=None, max_length=160)


class KnowledgeBaseUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    scope: ScopeLiteral | None = None
    embedding_credential_id: uuid.UUID | None = None
    embedding_model: str | None = Field(default=None, max_length=160)


class KnowledgeBasePublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ScopeLiteral
    name: str
    description: str
    embedding_credential_id: uuid.UUID | None = None
    embedding_credential_name: str | None = None
    embedding_model: str | None = None
    document_count: int = 0
    status: str
    version: int
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


class KnowledgeBaseListResponse(BaseModel):
    items: list[KnowledgeBasePublic]


class KnowledgeDocumentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    scope: ScopeLiteral = "workspace"
    file_asset_id: uuid.UUID | None = None
    content_text: str = Field(default="", max_length=64000)


class KnowledgeDocumentPublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    knowledge_base_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ScopeLiteral
    title: str
    file_asset_id: uuid.UUID | None = None
    content_preview: str
    chunk_count: int
    status: str
    can_delete: bool
    created_at: datetime
    updated_at: datetime


class KnowledgeDocumentListResponse(BaseModel):
    knowledge_base_id: uuid.UUID
    items: list[KnowledgeDocumentPublic]


class KnowledgeDocumentDownloadResponse(BaseModel):
    file_id: uuid.UUID
    original_name: str
    content_type: str | None = None
    size: int
    download_url: str
    expires_in_seconds: int


class KnowledgeSearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str = Field(min_length=1, max_length=500)
    knowledge_base_id: uuid.UUID | None = None
    top_k: int = Field(default=5, ge=1, le=20)


class KnowledgeSearchHitPublic(BaseModel):
    knowledge_base_id: uuid.UUID
    knowledge_base_name: str
    document_id: uuid.UUID
    title: str
    scope: ScopeLiteral
    file_asset_id: uuid.UUID | None = None
    snippet: str
    score: float


class KnowledgeSearchResponse(BaseModel):
    query: str
    total: int
    hits: list[KnowledgeSearchHitPublic]


class PlatformFileOptionPublic(BaseModel):
    id: uuid.UUID
    original_name: str
    content_type: str | None = None
    size: int


class PlatformFileOptionListResponse(BaseModel):
    items: list[PlatformFileOptionPublic]
