from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import AwareDatetime, Field, StringConstraints

from app.modules.agentscope.domain.workflows import Label, WorkflowModel


class ScheduleWrite(WorkflowModel):
    title: Label
    definition_id: UUID
    credential_id: UUID
    message: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)
    ]
    starts_at: AwareDatetime
    interval_minutes: int | None = Field(default=None, ge=1, le=525600)
    enabled: bool = True


class ScheduleView(ScheduleWrite):
    id: UUID
    next_run_at: datetime | None
    last_run_id: UUID | None
    last_error: str | None


class SchedulePage(WorkflowModel):
    items: list[ScheduleView]
    total: int
