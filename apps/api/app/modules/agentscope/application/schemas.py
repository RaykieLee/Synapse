from datetime import datetime
from typing import Annotated, Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, SecretStr, StringConstraints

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


class RunStart(WorkflowModel):
    definition_id: UUID
    request_id: UUID
    message: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)
    ]
    gateway_key: SecretStr = Field(min_length=1, max_length=512)


class ConfirmationCall(BaseModel):
    id: str
    prompt: str


class PendingConfirmation(BaseModel):
    reply_id: str
    agent: str
    calls: list[ConfirmationCall]


class RunConfirm(WorkflowModel):
    reply_id: str = Field(min_length=1, max_length=128)
    decisions: dict[str, bool] = Field(min_length=1, max_length=32)
    gateway_key: SecretStr = Field(min_length=1, max_length=512)


class RunView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    definition_id: UUID | None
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


class RunEventView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    sequence: int
    kind: str
    data: dict[str, Any]
    created_at: datetime
