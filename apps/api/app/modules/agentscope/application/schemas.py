from datetime import datetime
from typing import Annotated, Any
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    StringConstraints,
    model_validator,
)

from app.modules.agentscope.domain.workflows import (
    Label,
    RunStatus,
    Workflow,
    WorkflowModel,
)


class WorkflowWrite(WorkflowModel):
    title: Label
    model_route: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)
    ]
    workflow: Workflow


class WorkflowView(WorkflowWrite):
    id: UUID
    owner_id: UUID
    updated_at: datetime


class WorkflowPage(BaseModel):
    items: list[WorkflowView]
    total: int


GatewayKey = Annotated[SecretStr, Field(min_length=1, max_length=512)]


class GatewayAuthorization(WorkflowModel):
    gateway_key: GatewayKey | None = None
    credential_id: UUID | None = None

    @model_validator(mode="after")
    def one_credential(self) -> GatewayAuthorization:
        if (self.gateway_key is None) == (self.credential_id is None):
            raise ValueError("Provide a gateway key or a saved credential")
        if (
            self.gateway_key is not None
            and not self.gateway_key.get_secret_value().strip()
        ):
            raise ValueError("Gateway key is blank")
        return self


class TurnStart(GatewayAuthorization):
    request_id: UUID
    message: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)
    ]
    knowledge_ids: list[UUID] = Field(default_factory=list, max_length=3)
    skill_ids: list[UUID] = Field(default_factory=list, max_length=2)
    mcp_ids: list[UUID] = Field(default_factory=list, max_length=2)


class RunStart(TurnStart):
    definition_id: UUID


class ConfirmationCall(BaseModel):
    id: str
    prompt: str


class PendingConfirmation(BaseModel):
    reply_id: str
    agent: str
    calls: list[ConfirmationCall]


class RunConfirm(GatewayAuthorization):
    reply_id: str = Field(min_length=1, max_length=128)
    decisions: dict[str, bool] = Field(min_length=1, max_length=32)


class RunView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    definition_id: UUID | None
    conversation_id: UUID | None
    title: str
    kind: str
    status: RunStatus
    message: str
    result: dict[str, Any] | None
    pending: list[PendingConfirmation]
    error_code: str | None
    created_at: datetime
    updated_at: datetime


class RunPage(BaseModel):
    items: list[RunView]
    total: int


class ConversationRename(WorkflowModel):
    title: Label


class ConversationCreate(ConversationRename):
    definition_id: UUID


class ConversationView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    definition_id: UUID
    created_at: datetime
    updated_at: datetime


class ConversationPage(BaseModel):
    items: list[ConversationView]
    total: int


class AgentCredentialWrite(WorkflowModel):
    title: Label
    gateway_key: GatewayKey


class AgentCredentialView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    updated_at: datetime


class RunEventView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    sequence: int
    kind: str
    data: dict[str, Any]
    created_at: datetime
