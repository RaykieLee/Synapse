from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Label = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
]
Instructions = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=8000)
]


class WorkflowModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Participant(WorkflowModel):
    name: Label
    instructions: Instructions
    human_confirmation: bool = False


class ChatWorkflow(WorkflowModel):
    kind: Literal["chat"]
    agent: Participant


class TeamWorkflow(WorkflowModel):
    kind: Literal["team"]
    leader: Participant
    members: Annotated[list[Participant], Field(min_length=1, max_length=8)]

    @model_validator(mode="after")
    def unique_participants(self) -> TeamWorkflow:
        names = [member.name.casefold() for member in self.members]
        if len(set(names)) != len(names) or self.leader.name.casefold() in names:
            raise ValueError("Team participant names must be unique")
        return self


class GoalWorkflow(WorkflowModel):
    kind: Literal["goal"]
    executor: Participant
    verifier: Participant
    max_attempts: int = Field(default=3, ge=1, le=6)


class ProcedureStep(WorkflowModel):
    title: Label
    instructions: Instructions
    executor: Participant
    verifier: Participant | None = None
    max_attempts: int = Field(default=3, ge=1, le=6)


class ProcedureWorkflow(WorkflowModel):
    kind: Literal["sop"]
    steps: Annotated[list[ProcedureStep], Field(min_length=1, max_length=10)]

    @model_validator(mode="after")
    def unique_steps(self) -> ProcedureWorkflow:
        titles = [step.title.casefold() for step in self.steps]
        if len(set(titles)) != len(titles):
            raise ValueError("SOP step titles must be unique")
        return self


Workflow = Annotated[
    ChatWorkflow | TeamWorkflow | GoalWorkflow | ProcedureWorkflow,
    Field(discriminator="kind"),
]

RunStatus = Literal["queued", "running", "awaiting", "completed", "failed", "cancelled"]
WorkflowKind = Literal["chat", "team", "goal", "sop"]
FINAL_STATUSES = frozenset({"completed", "failed", "cancelled"})
IDLE_STATUSES = FINAL_STATUSES | {"awaiting"}
