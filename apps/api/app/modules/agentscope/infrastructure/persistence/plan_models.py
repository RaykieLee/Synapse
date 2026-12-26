from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Column, DateTime, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, SQLModel

from app.platform.web_api import register_workspace_scoped_model


class RuntimeActionPlan(SQLModel, table=True):
    __tablename__ = "runtime_action_plans"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    workspace_id: UUID = Field()
    owner_user_id: UUID = Field()
    agent_id: UUID = Field()
    session_id: UUID | None = Field(default=None)
    session_key: str = Field()
    conversation_id: str = Field()
    snapshot_id: str = Field()
    plan_sha256: str = Field()
    confirmation_code: str = Field()
    state: str = Field(default="awaiting_confirmation")
    mcp_service: str = Field(default="")
    prepare_tool: str = Field(default="")
    prepare_params_json: Any = Field(sa_column=Column(JSONB), default={})
    actions_json: Any = Field(sa_column=Column(JSONB))
    presentation_json: Any = Field(sa_column=Column(JSONB))
    inline_detail_json: Any | None = Field(sa_column=Column(JSONB), default=None)
    public_replacements_json: Any = Field(sa_column=Column(JSONB), default={})
    attachment_ref: str = Field(default="")
    source_turn_id: str = Field()
    confirmed_turn_id: str | None = Field(default=None)
    confirmation_message_id: str | None = Field(default=None)
    card_binding_id: UUID | None = Field(default=None)
    card_channel_id: UUID | None = Field(default=None)
    prepare_request_id: str = Field()
    blocked_request_pending: bool = Field(default=False)
    blocked_request_summary: str = Field(default="")
    expires_at: datetime = Field(sa_column=Column(DateTime(timezone=True)))
    created_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )
    updated_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )


register_workspace_scoped_model(RuntimeActionPlan)


class RuntimeActionPlanPointer(SQLModel, table=True):
    __tablename__ = "runtime_action_plan_pointers"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    workspace_id: UUID = Field()
    owner_user_id: UUID = Field()
    conversation_id: str = Field()
    current_plan_id: UUID | None = Field(default=None)
    updated_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )


register_workspace_scoped_model(RuntimeActionPlanPointer)


class RuntimeExecutionGrant(SQLModel, table=True):
    __tablename__ = "runtime_execution_grants"
    __table_args__ = {"schema": "agentscope"}
    id: UUID = Field(primary_key=True)
    tenant_id: UUID = Field()
    workspace_id: UUID = Field()
    plan_id: UUID = Field()
    snapshot_id: str = Field()
    plan_sha256: str = Field()
    owner_user_id: UUID = Field()
    conversation_id: str = Field()
    ticket_hmac_sha256: str = Field()
    signing_key_version: str = Field(default="v1")
    ticket_state: str = Field(default="issued")
    execution_request_id: str = Field()
    result_json: Any | None = Field(sa_column=Column(JSONB), default=None)
    consumed_at: datetime | None = Field(
        sa_column=Column(DateTime(timezone=True)), default=None
    )
    expires_at: datetime = Field(sa_column=Column(DateTime(timezone=True)))
    created_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )
    updated_at: datetime = Field(
        sa_column=Column(DateTime(timezone=True), server_default=text("now()"))
    )


register_workspace_scoped_model(RuntimeExecutionGrant)
