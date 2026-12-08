from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, SecretStr, StringConstraints

from app.modules.agentscope.domain.workflows import Label, WorkflowModel

ResourceKind = Literal["knowledge", "document", "skill", "mcp", "channel", "voice"]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
SkillText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=8000)
]
DocumentText = Annotated[str, StringConstraints(min_length=1, max_length=100000)]
Identifier = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]


class KnowledgeData(WorkflowModel):
    kind: Literal["knowledge"]


class DocumentData(WorkflowModel):
    kind: Literal["document"]
    content: DocumentText


class SkillData(WorkflowModel):
    kind: Literal["skill"]
    instructions: SkillText


class McpData(WorkflowModel):
    kind: Literal["mcp"]
    server: Identifier


class ChannelData(WorkflowModel):
    kind: Literal["channel"]
    platform: Literal["feishu", "dingtalk", "discord"]
    destination: Identifier


class VoiceData(WorkflowModel):
    kind: Literal["voice"]
    voice: Identifier
    language: Identifier = "zh-CN"
    rate: float = Field(default=1, ge=0.5, le=2)


ResourceData = Annotated[
    KnowledgeData | DocumentData | SkillData | McpData | ChannelData | VoiceData,
    Field(discriminator="kind"),
]


class ResourceWrite(WorkflowModel):
    title: Label
    note: Note = ""
    data: ResourceData


class ResourceView(ResourceWrite):
    id: UUID
    parent_id: UUID | None
    owner_id: UUID
    updated_at: datetime
    endpoint_configured: bool = False


class ResourceSummary(BaseModel):
    id: UUID
    kind: ResourceKind
    title: str
    note: str
    owner_id: UUID
    updated_at: datetime


class ResourcePage(BaseModel):
    items: list[ResourceSummary]
    total: int


class ConnectorSecret(WorkflowModel):
    endpoint: Annotated[SecretStr, Field(min_length=1, max_length=1024)]


class ConnectorView(BaseModel):
    id: str
    title: str


class McpInspection(BaseModel):
    tools: list[str]


class ChannelDelivery(WorkflowModel):
    message: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1500)
    ]
