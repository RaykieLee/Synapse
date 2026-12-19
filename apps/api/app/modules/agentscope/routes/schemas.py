"""Pydantic request and response schemas for AgentScope v2 REST API."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.agentscope.domain.agent_config import AgentBehavior, AgentBehaviorPatch
from app.modules.agentscope.domain.media import IMAGE_COUNT, ImageAttachment
from app.modules.agentscope.domain.native_rag import RagBinding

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


class AgentCreateRequest(AgentBehavior):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1000)
    system_prompt: str = Field(default="", max_length=16000)
    scope: ScopeLiteral = "personal"
    default_credential_id: uuid.UUID | None = None
    default_model: str | None = Field(default=None, max_length=160)
    rag_binding: RagBinding | None = None


class AgentUpdateRequest(AgentBehaviorPatch):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    system_prompt: str | None = Field(default=None, max_length=16000)
    scope: ScopeLiteral | None = None
    default_credential_id: uuid.UUID | None = None
    default_model: str | None = Field(default=None, max_length=160)
    rag_binding: RagBinding | None = None


class AgentPublic(AgentBehavior):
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
    rag_binding: RagBinding = Field(default_factory=RagBinding)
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

    content: str = Field(default="", max_length=32000)
    attachments: list[ImageAttachment] = Field(
        default_factory=list, max_length=IMAGE_COUNT
    )

    @model_validator(mode="after")
    def require_content(self) -> SessionMessageCreateRequest:
        if not self.content.strip() and not self.attachments:
            raise ValueError("请输入消息或添加图片")
        return self


class SessionMessageAcceptedResponse(BaseModel):
    session_id: uuid.UUID
    status: str
    request_id: str


class MessageAttachmentPublic(BaseModel):
    index: int
    name: str
    media_type: str
    size_bytes: int


class SessionMessagePublic(BaseModel):
    id: str
    role: str
    content: list[dict[str, Any]]
    attachments: list[MessageAttachmentPublic] = Field(default_factory=list)
    name: str | None = None
    created_at: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class SessionMessagesResponse(BaseModel):
    session_id: uuid.UUID
    items: list[SessionMessagePublic]


class SessionStreamRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str | None = Field(default=None, max_length=32000)
    attachments: list[ImageAttachment] = Field(
        default_factory=list, max_length=IMAGE_COUNT
    )


class SessionInterruptResponse(BaseModel):
    session_id: uuid.UUID
    status: str
    interrupted: bool


class ToolApprovalCallItem(BaseModel):
    """Native AgentScope ToolCallBlock fields echoed back on HITL resume."""

    model_config = ConfigDict(extra="allow")

    id: str = Field(min_length=1, max_length=128)
    name: str = Field(min_length=1, max_length=160)
    input: str = ""
    state: str = "asking"
    suggested_rules: list[dict[str, Any]] | None = None


class ToolApprovalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approved: bool
    decision: Literal["approve", "reject", "allow_always"] = "approve"
    reply_id: str = Field(min_length=1, max_length=128)
    tool_calls: list[ToolApprovalCallItem] = Field(min_length=1, max_length=16)
    reason: str = Field(default="", max_length=500)


class ToolApprovalResponse(BaseModel):
    session_id: uuid.UUID
    approval_id: str
    approved: bool
    status: str
    request_id: str
    reply_id: str | None = None
    tool_names: list[str] = Field(default_factory=list)
    rules_saved: bool = False


class AskUserAnswerItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    question: str = Field(min_length=1, max_length=2000)
    selected: list[str] = Field(default_factory=list, max_length=16)
    other: str | None = Field(default=None, max_length=4000)


class AskUserResultRequest(BaseModel):
    """Answer payload shaped as native ``AskUserMetadata`` for 2.0.13."""

    model_config = ConfigDict(extra="forbid")

    reply_id: str = Field(min_length=1, max_length=128)
    tool_call_id: str = Field(min_length=1, max_length=128)
    tool_name: Literal["AskUser"] = "AskUser"
    answers: list[AskUserAnswerItem] = Field(min_length=1, max_length=4)
    output: str = Field(default="", max_length=16000)


class AskUserResultResponse(BaseModel):
    session_id: uuid.UUID
    reply_id: str
    status: str
    request_id: str


class ChatQueueItemPublic(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    created_at: str | None = None
    state: str = "queued"
    error: str | None = None
    input: dict[str, Any] | list[dict[str, Any]] | None = None


class ChatQueueResponse(BaseModel):
    session_id: uuid.UUID
    items: list[ChatQueueItemPublic]
    request_id: str


class ChatQueueReorderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_ids: list[str] = Field(min_length=1, max_length=64)


class ChatQueueSteerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reply_id: str = Field(min_length=1, max_length=128)


class ChatQueueUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(min_length=1, max_length=32000)


class BackgroundTaskPublic(BaseModel):
    model_config = ConfigDict(extra="allow")

    task_id: str
    session_id: str | None = None
    agent_id: str | None = None
    tool_name: str = ""
    summary: str = ""
    status: str = "running"
    started_at: str | None = None
    execution_started_at: str | None = None
    completed_at: str | None = None
    error_summary: str | None = None
    output: str | None = None


class BackgroundTaskListResponse(BaseModel):
    tasks: list[BackgroundTaskPublic]
    total: int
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
    enabled: bool | None = None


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
    enabled: bool = True
    mount_state: Literal["pending", "synced", "failed"] = "pending"
    source: Literal["custom", "hub"] = "custom"
    hub_id: str | None = None
    hub_card_id: str | None = None
    hub_version: str | None = None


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
    cron_expr: str | None = Field(default=None, min_length=1, max_length=120)
    timezone: str = Field(default="UTC", min_length=1, max_length=128)
    session_mode: Literal["stateful", "stateless"] = "stateless"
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
    cron_expr: str | None = Field(default=None, min_length=1, max_length=120)
    timezone: str | None = Field(default=None, min_length=1, max_length=128)
    session_mode: Literal["stateful", "stateless"] | None = None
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
    cron_expr: str | None = None
    timezone: str = "UTC"
    session_mode: Literal["stateful", "stateless"] = "stateless"
    bound_session_id: uuid.UUID | None = None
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


class SchedulePreviewResponse(BaseModel):
    next_run_at: datetime


class ScheduleListResponse(BaseModel):
    items: list[SchedulePublic]


class ScheduleDispatchPublic(BaseModel):
    id: uuid.UUID
    schedule_id: uuid.UUID
    trigger_kind: str
    status: str
    request_id: str
    runtime_session_id: str | None = None
    session_id: uuid.UUID | None = None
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
