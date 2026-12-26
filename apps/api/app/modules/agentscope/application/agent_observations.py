"""Private team and middleware read models across the runtime boundary."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field


class TeamMember(BaseModel):
    session_id: str
    name: str
    role: Literal["created", "invited"]
    running: bool


class SessionTeam(BaseModel):
    root_session_id: str
    name: str | None
    members: list[TeamMember]


class TranscriptMessage(BaseModel):
    id: str
    role: Literal["user", "assistant"]
    name: str
    text: str


class TeamTranscript(BaseModel):
    items: list[TranscriptMessage]
    before: str | None


class ObservationBase(BaseModel):
    session_id: str
    reply_id: str | None = None
    at: datetime


class TeamMessage(ObservationBase):
    kind: Literal["team_message"]
    sender: str
    target: str | None
    text: str
    status: str


class TraceSpan(BaseModel):
    id: str = Field(pattern=r"^[0-9a-f]{16}$")
    parent_id: str | None = None
    operation: Literal["invoke_agent", "chat", "execute_tool"]
    status: Literal["ok", "error", "unset"]
    duration_ms: int
    name: str | None = None
    start_time_ms: int | None = None
    end_time_ms: int | None = None
    tool_name: str | None = None
    tool_call_id: str | None = None
    arguments_preview: str | None = None
    result_preview: str | None = None
    model: str | None = None
    input_tokens: int | None = None
    output_tokens: int | None = None
    cache_read_tokens: int | None = None
    finish_reason: str | None = None
    error_message: str | None = None


class ReplyTrace(ObservationBase):
    kind: Literal["trace"]
    trace_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    spans: list[TraceSpan]


class ReplyBudgetUsage(ObservationBase):
    kind: Literal["budget"]
    weighted_tokens: float
    limit: float
    status: Literal["running", "threshold", "wrapping_up"]


class ReplyMemoryActivity(ObservationBase):
    kind: Literal["memory"]
    status: Literal["recalled", "searched", "saved", "unavailable"]


class ReplyCompletion(ObservationBase):
    kind: Literal["turn"]
    status: Literal["completed", "error", "interrupted"]


class SessionObservations(BaseModel):
    items: list[
        Annotated[
            TeamMessage
            | ReplyTrace
            | ReplyBudgetUsage
            | ReplyMemoryActivity
            | ReplyCompletion,
            Field(discriminator="kind"),
        ]
    ]


class MemoryCard(BaseModel):
    id: str
    text: str
    updated_at: datetime


class PrivateMemory(BaseModel):
    available: bool
    items: list[MemoryCard]
