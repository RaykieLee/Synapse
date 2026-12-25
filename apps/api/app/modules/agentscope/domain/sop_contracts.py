"""Typed contracts for Standard Operating Procedures (SOP), A2A resolve, and Goal runs."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ScopeLiteral = Literal["personal", "workspace"]
VerifierKind = Literal["none", "agent", "human"]
WorkspaceGrain = Literal["run", "per_session_key"]
SOPPhase = Literal[
    "pending", "running", "waiting_human", "completed", "failed", "cancelled"
]
StepStatus = Literal[
    "pending", "running", "waiting_human", "approved", "rejected", "failed", "skipped"
]


class SOPStepSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:8], min_length=1, max_length=64)
    subject: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=4000)
    executor_agent_id: uuid.UUID
    executor_session_key: str = Field(default="default", min_length=1, max_length=64)
    verifier_kind: VerifierKind = "none"
    verifier_agent_id: uuid.UUID | None = None
    verifier_session_key: str = Field(default="reviewer", min_length=1, max_length=64)
    verifier_criteria: str = Field(default="", max_length=4000)
    max_attempts: int = Field(default=3, ge=1, le=10)

    @model_validator(mode="after")
    def check_verifier(self):
        if self.verifier_kind == "agent" and self.verifier_agent_id is None:
            raise ValueError("Agent verifier requires verifier_agent_id")
        return self


class SOPCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    scope: ScopeLiteral = "workspace"
    workspace_grain: WorkspaceGrain = "run"
    steps: list[SOPStepSpec] = Field(min_length=1, max_length=20)


class SOPUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    scope: ScopeLiteral | None = None
    workspace_grain: WorkspaceGrain | None = None
    steps: list[SOPStepSpec] | None = Field(default=None, min_length=1, max_length=20)


class SOPPublic(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ScopeLiteral
    name: str
    description: str
    workspace_grain: WorkspaceGrain
    steps: list[SOPStepSpec]
    status: str
    version: int
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


class SOPListResponse(BaseModel):
    items: list[SOPPublic]


class SOPStepState(BaseModel):
    step_id: str
    subject: str
    verifier_kind: VerifierKind = "none"
    executor_agent_id: str = ""
    verifier_agent_id: str | None = None
    status: StepStatus = "pending"
    attempts: int = 0
    max_attempts: int = 3
    output: str = ""
    verdict: Literal["pending", "approved", "rejected"] = "pending"
    verdict_comment: str = ""
    session_id: str | None = None
    verifier_session_id: str | None = None
    error: str | None = None
    started_at: str | None = None
    finished_at: str | None = None


class SOPRunCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(default="", max_length=160)
    input_text: str = Field(min_length=1, max_length=16000)
    credential_id: uuid.UUID | None = None
    model: str | None = Field(default=None, max_length=160)


class SOPVerdictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approved: bool
    comment: str = Field(default="", max_length=4000)


class SOPRunPublic(BaseModel):
    id: uuid.UUID
    sop_id: uuid.UUID
    sop_name: str = ""
    owner_user_id: uuid.UUID
    owner_display_name: str
    title: str
    input_text: str
    credential_id: uuid.UUID | None = None
    model: str | None = None
    phase: SOPPhase
    current_step_index: int
    steps_state: list[SOPStepState]
    final_output: str | None = None
    last_error: str | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class SOPRunListResponse(BaseModel):
    items: list[SOPRunPublic]


class SOPSchemaResponse(BaseModel):
    version: str = "2.0.13"
    workspace_grains: list[str] = ["run", "per_session_key"]
    verifier_kinds: list[str] = ["none", "agent", "human"]
    phases: list[str] = [
        "pending",
        "running",
        "waiting_human",
        "completed",
        "failed",
        "cancelled",
    ]
    json_schema: dict[str, Any] = Field(default_factory=dict)


class A2AResolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_card_url: str = Field(min_length=1, max_length=1024)
    auth_header_name: str | None = Field(default=None, max_length=120)
    auth_header_value: str | None = Field(default=None, max_length=512)
    timeout_seconds: int = Field(default=15, ge=2, le=60)


class A2AResolveResponse(BaseModel):
    reachable: bool
    name: str = ""
    description: str = ""
    protocol_version: str = ""
    url: str = ""
    capabilities: dict[str, Any] = Field(default_factory=dict)
    skills: list[dict[str, Any]] = Field(default_factory=list)
    error: str | None = None


class GoalRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(min_length=1, max_length=16000)
    credential_id: uuid.UUID | None = None
    model: str | None = Field(default=None, max_length=160)


class GoalRoundRecord(BaseModel):
    round: int
    executor_output: str
    verifier_output: str
    approved: bool


class GoalRunResponse(BaseModel):
    status: Literal["completed", "max_iters_reached", "failed"]
    agent_id: uuid.UUID
    verifier_agent_id: uuid.UUID
    rounds: list[GoalRoundRecord]
    final_output: str
    error: str | None = None
