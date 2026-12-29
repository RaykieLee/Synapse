"""Bot Home, memory, items, runs, schedules and channel bindings."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.agentscope.application.bot_service import (
    BotService,
    dispatch_bot_run,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/bots",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


def _as_uuid(value: uuid.UUID | str) -> uuid.UUID:
    return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))


class BotCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=4000)
    identity: str = Field(default="", max_length=16000)
    agent_id: uuid.UUID
    credential_id: uuid.UUID | None = None
    model: str | None = Field(default=None, max_length=160)
    memory_enabled: bool = True


class BotUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=4000)
    identity: str | None = Field(default=None, max_length=16000)
    agent_id: uuid.UUID | None = None
    credential_id: uuid.UUID | None = None
    model: str | None = Field(default=None, max_length=160)
    memory_enabled: bool | None = None
    paused: bool | None = None


class BotPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str
    identity: str
    agent_id: uuid.UUID
    credential_id: uuid.UUID | None
    model: str | None
    memory_enabled: bool
    paused: bool
    status: str
    owner_user_id: uuid.UUID
    access_role: str
    owner_display_name: str
    version: int
    created_at: datetime
    updated_at: datetime


class BotListResponse(BaseModel):
    items: list[BotPublic]


class BotShareCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    shared_user_id: uuid.UUID


class BotSharePublic(BaseModel):
    id: uuid.UUID
    bot_id: uuid.UUID
    shared_user_id: uuid.UUID
    role: str
    status: str
    created_at: datetime
    updated_at: datetime


class BotShareListResponse(BaseModel):
    items: list[BotSharePublic]


class ConversationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=120)


class ConversationPublic(BaseModel):
    id: uuid.UUID
    bot_id: uuid.UUID
    kind: str
    title: str
    status: str
    session_id: uuid.UUID | None
    external_channel_id: uuid.UUID | None
    external_chat_id: str | None
    last_message_at: datetime | None
    created_at: datetime
    updated_at: datetime
    version: int


class ConversationListResponse(BaseModel):
    items: list[ConversationPublic]


class MessageCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(min_length=1, max_length=32000)
    item_id: uuid.UUID | None = None
    source_kind: str | None = Field(default=None, max_length=32)
    source_id: str | None = Field(default=None, max_length=128)
    source_label: str | None = Field(default=None, max_length=200)
    idempotency_key: str | None = Field(default=None, max_length=200)


class MessagePublic(BaseModel):
    id: uuid.UUID
    conversation_id: uuid.UUID
    role: str
    content: str
    run_id: uuid.UUID | None
    created_at: datetime


class MessageListResponse(BaseModel):
    items: list[MessagePublic]


class MemoryCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(min_length=1, max_length=8000)
    source_kind: Literal["home", "manual", "schedule", "channel"] = "manual"
    source_id: str | None = Field(default=None, max_length=128)
    source_label: str = Field(default="Home", max_length=200)


class MemoryPublic(BaseModel):
    id: uuid.UUID
    content: str
    source_kind: str
    source_id: str | None
    source_label: str
    created_at: datetime


class MemoryListResponse(BaseModel):
    items: list[MemoryPublic]


class ItemCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=16000)
    done_means: str | None = Field(default=None, max_length=4000)
    status: Literal["planned", "working"] = "planned"
    conversation_id: uuid.UUID | None = None
    source_kind: str | None = Field(default=None, max_length=32)
    source_id: str | None = Field(default=None, max_length=128)


class ItemUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = Field(default=None, max_length=16000)
    done_means: str | None = Field(default=None, max_length=4000)
    status: Literal["planned", "working", "waiting", "needs_you"] | None = None


class ItemCommentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    body: str = Field(min_length=1, max_length=8000)


class ItemCloseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["done", "canceled"]
    note: str = Field(default="", max_length=4000)


class ItemAcceptanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    passed: bool
    note: str = Field(default="", max_length=4000)


class ItemHandoffRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_bot_id: uuid.UUID
    note: str = Field(default="", max_length=4000)
    idempotency_key: str | None = Field(default=None, max_length=200)


class ItemLinkPublic(BaseModel):
    id: uuid.UUID
    kind: str
    ref_id: str
    label: str
    url: str | None
    state: str
    created_at: datetime


class ItemEventPublic(BaseModel):
    id: uuid.UUID
    seq: int
    kind: str
    actor_type: str
    actor_user_id: uuid.UUID | None
    body: str
    payload: dict[str, Any]
    created_at: datetime


class ItemPublic(BaseModel):
    id: uuid.UUID
    bot_id: uuid.UUID
    conversation_id: uuid.UUID | None
    number: int
    title: str
    description: str
    done_means: str | None
    status: str
    acceptance_status: str
    acceptance_note: str
    accepted_by: uuid.UUID | None
    accepted_at: datetime | None
    last_event_id: uuid.UUID | None
    last_activity_at: datetime
    version: int
    created_at: datetime
    updated_at: datetime
    links: list[ItemLinkPublic] = Field(default_factory=list)
    events: list[ItemEventPublic] = Field(default_factory=list)


class ItemListResponse(BaseModel):
    items: list[ItemPublic]


class HandoffPublic(BaseModel):
    id: uuid.UUID
    from_bot_id: uuid.UUID
    to_bot_id: uuid.UUID
    source_item_id: uuid.UUID
    target_item_id: uuid.UUID
    source_run_id: uuid.UUID | None
    note: str
    status: str
    idempotency_key: str | None
    created_at: datetime
    updated_at: datetime


class ItemHandoffResponse(BaseModel):
    handoff: HandoffPublic
    source_item: ItemPublic
    target_item: ItemPublic


class RunPublic(BaseModel):
    id: uuid.UUID
    bot_id: uuid.UUID
    conversation_id: uuid.UUID | None
    item_id: uuid.UUID | None
    message_id: uuid.UUID | None
    attempt: int
    status: str
    trigger_kind: str
    source_kind: str
    source_id: str | None
    source_label: str
    idempotency_key: str | None
    parent_run_id: uuid.UUID | None
    schedule_id: uuid.UUID | None
    lease_token: str | None
    lease_expires_at: datetime | None
    prompt: str
    report: str
    error: str | None
    question_id: uuid.UUID | None
    started_at: datetime | None
    finished_at: datetime | None
    created_at: datetime
    updated_at: datetime


class RunListResponse(BaseModel):
    items: list[RunPublic]


class QuestionPayload(BaseModel):
    model_config = ConfigDict(extra="allow")

    prompt: str | None = None
    questions: list[dict[str, Any]] = Field(default_factory=list)
    reply_id: str | None = Field(default=None, max_length=128)
    tool_call_id: str | None = Field(default=None, max_length=128)
    tool_name: str = Field(default="AskUser", max_length=160)


class RunReportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    attempt: int = Field(ge=1)
    lease_token: str | None = Field(default=None, max_length=64)
    status: Literal["completed", "failed", "waiting"]
    report: str = Field(default="", max_length=32000)
    error: str | None = Field(default=None, max_length=4000)
    question: QuestionPayload | None = None


class QuestionPublic(BaseModel):
    id: uuid.UUID
    bot_id: uuid.UUID
    item_id: uuid.UUID | None
    run_id: uuid.UUID
    conversation_id: uuid.UUID | None
    prompt: str
    questions: list[dict[str, Any]]
    status: str
    answer_text: str | None
    answers: list[dict[str, Any]] = Field(default_factory=list)
    resume_run_id: uuid.UUID | None
    answered_at: datetime | None
    created_at: datetime


class QuestionListResponse(BaseModel):
    items: list[QuestionPublic]


class QuestionAnswerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answer_text: str | None = Field(default=None, min_length=1, max_length=8000)
    answers: list[dict[str, Any]] | None = Field(default=None, min_length=1, max_length=4)

    @model_validator(mode="after")
    def _require_answer(self) -> QuestionAnswerRequest:
        if not (self.answer_text and self.answer_text.strip()) and not self.answers:
            raise ValueError("答复内容不能为空")
        return self


class ScheduleCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    prompt: str = Field(min_length=1, max_length=16000)
    interval_minutes: int = Field(default=60, ge=1, le=525600)
    cron_expr: str | None = Field(default=None, max_length=120)
    timezone: str = Field(default="UTC", max_length=128)
    enabled: bool = True
    trigger_kind: Literal["schedule", "event", "wait_once"] = "schedule"
    event_source: str | None = Field(default=None, max_length=64)
    event_type: str | None = Field(default=None, max_length=128)
    event_subject: str | None = Field(default=None, max_length=200)
    deadline_at: datetime | None = None


class ScheduleUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    prompt: str | None = Field(default=None, min_length=1, max_length=16000)
    interval_minutes: int | None = Field(default=None, ge=1, le=525600)
    cron_expr: str | None = Field(default=None, max_length=120)
    timezone: str | None = Field(default=None, max_length=128)
    enabled: bool | None = None
    trigger_kind: Literal["schedule", "event", "wait_once"] | None = None
    event_source: str | None = Field(default=None, max_length=64)
    event_type: str | None = Field(default=None, max_length=128)
    event_subject: str | None = Field(default=None, max_length=200)
    deadline_at: datetime | None = None


class SchedulePublic(BaseModel):
    id: uuid.UUID
    bot_id: uuid.UUID
    name: str
    prompt: str
    interval_minutes: int
    cron_expr: str | None
    timezone: str
    trigger_kind: str
    event_source: str | None
    event_type: str | None
    event_subject: str | None
    deadline_at: datetime | None
    consumed_at: datetime | None
    consumed_event_key: str | None
    last_event_key: str | None
    enabled: bool
    status: str
    next_run_at: datetime
    last_run_at: datetime | None
    last_run_id: uuid.UUID | None
    last_run_status: str | None
    created_at: datetime
    updated_at: datetime
    version: int


class ScheduleListResponse(BaseModel):
    items: list[SchedulePublic]


class ScheduleEventRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str = Field(min_length=1, max_length=64)
    event_type: str = Field(min_length=1, max_length=128)
    event_key: str = Field(min_length=1, max_length=200)
    subject: str | None = Field(default=None, max_length=200)
    occurred_at: datetime | None = None


class ScheduleEventResult(BaseModel):
    matched: int
    dispatched: int
    duplicates: int
    ignored: int
    event_key: str
    run_ids: list[uuid.UUID]


class ChannelBindRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    channel_id: uuid.UUID
    source_label: str = Field(default="", max_length=200)


class BotChannelPublic(BaseModel):
    id: uuid.UUID | None = None
    channel_id: uuid.UUID
    name: str
    platform: str
    source_label: str
    enabled: bool


class BotChannelListResponse(BaseModel):
    items: list[BotChannelPublic]


# ------------------------------------------------------------------ bots
@router.get("", response_model=BotListResponse)
def list_bots(
    workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep
) -> BotListResponse:
    service = BotService()
    try:
        return BotListResponse(items=service.list_bots(session, workspace=workspace))
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post("", status_code=201, response_model=BotPublic)
def create_bot(
    body: BotCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    request_id: RequestIdDep,
) -> BotPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.create_bot(
            session,
            workspace=workspace,
            name=body.name,
            description=body.description,
            identity=body.identity,
            agent_id=body.agent_id,
            credential_id=body.credential_id,
            model=body.model,
            memory_enabled=body.memory_enabled,
            owner_display_name=resolve_actor_display_name(user_directory, workspace),
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BotPublic.model_validate(view)


@router.get("/{bot_id}", response_model=BotPublic)
def get_bot(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> BotPublic:
    service = BotService()
    try:
        return BotPublic.model_validate(
            service.read_bot(session, workspace=workspace, bot_id=bot_id)
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.patch("/{bot_id}", response_model=BotPublic)
def update_bot(
    bot_id: uuid.UUID,
    body: BotUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> BotPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.update_bot(
            session,
            workspace=workspace,
            bot_id=bot_id,
            name=body.name,
            description=body.description,
            identity=body.identity,
            agent_id=body.agent_id,
            credential_id=body.credential_id,
            model=body.model,
            fields_set=set(body.model_fields_set),
            memory_enabled=body.memory_enabled,
            paused=body.paused,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BotPublic.model_validate(view)


# --------------------------------------------------------------- sharing
@router.get("/{bot_id}/shares", response_model=BotShareListResponse)
def list_bot_shares(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> BotShareListResponse:
    service = BotService()
    try:
        items = service.list_shares(session, workspace=workspace, bot_id=bot_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BotShareListResponse(
        items=[BotSharePublic.model_validate(item) for item in items]
    )


@router.post("/{bot_id}/shares", status_code=201, response_model=BotSharePublic)
def create_bot_share(
    bot_id: uuid.UUID,
    body: BotShareCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> BotSharePublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.create_share(
            session,
            workspace=workspace,
            bot_id=bot_id,
            shared_user_id=body.shared_user_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BotSharePublic.model_validate(view)


@router.delete("/{bot_id}/shares/{share_id}", status_code=204)
def delete_bot_share(
    bot_id: uuid.UUID,
    share_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        service.delete_share(
            session, workspace=workspace, bot_id=bot_id, share_id=share_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


# ------------------------------------------------------------ conversations
@router.post("/{bot_id}/home", response_model=ConversationPublic)
def ensure_bot_home(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ConversationPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        return ConversationPublic.model_validate(
            service.ensure_home(session, workspace=workspace, bot_id=bot_id)
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.get("/{bot_id}/conversations", response_model=ConversationListResponse)
def list_conversations(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ConversationListResponse:
    service = BotService()
    try:
        items = service.list_conversations(
            session, workspace=workspace, bot_id=bot_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ConversationListResponse(
        items=[ConversationPublic.model_validate(item) for item in items]
    )


@router.post(
    "/{bot_id}/conversations", status_code=201, response_model=ConversationPublic
)
def create_conversation(
    bot_id: uuid.UUID,
    body: ConversationCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ConversationPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.create_conversation(
            session,
            workspace=workspace,
            bot_id=bot_id,
            title=body.title,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ConversationPublic.model_validate(view)


@router.get(
    "/{bot_id}/conversations/{conversation_id}/messages",
    response_model=MessageListResponse,
)
def list_messages(
    bot_id: uuid.UUID,
    conversation_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> MessageListResponse:
    service = BotService()
    try:
        items = service.list_messages(
            session,
            workspace=workspace,
            bot_id=bot_id,
            conversation_id=conversation_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return MessageListResponse(
        items=[MessagePublic.model_validate(item) for item in items]
    )


@router.post(
    "/{bot_id}/conversations/{conversation_id}/messages",
    status_code=202,
    response_model=RunPublic,
)
def create_message(
    bot_id: uuid.UUID,
    conversation_id: uuid.UUID,
    body: MessageCreateRequest,
    background: BackgroundTasks,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> RunPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService(runtime=runtime, gateway=gateway)
    try:
        run = service.create_message_run(
            session,
            workspace=workspace,
            bot_id=bot_id,
            conversation_id=conversation_id,
            content=body.content,
            item_id=body.item_id,
            source_kind=body.source_kind,
            source_id=body.source_id,
            source_label=body.source_label,
            idempotency_key=body.idempotency_key,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    background.add_task(
        dispatch_bot_run,
        session.get_bind(),
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        owner_user_id=workspace.user_id,
        bot_id=bot_id,
        run_id=_as_uuid(run["id"]),
        request_id=request_id,
        runtime=runtime,
        gateway=gateway,
    )
    return RunPublic.model_validate(run)


# ----------------------------------------------------------------- memory
@router.get("/{bot_id}/memory", response_model=MemoryListResponse)
def list_memory(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> MemoryListResponse:
    service = BotService()
    try:
        items = service.list_memory(session, workspace=workspace, bot_id=bot_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return MemoryListResponse(
        items=[MemoryPublic.model_validate(item) for item in items]
    )


@router.post("/{bot_id}/memory", status_code=201, response_model=MemoryPublic)
def add_memory(
    bot_id: uuid.UUID,
    body: MemoryCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> MemoryPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService(runtime=runtime)
    try:
        view = service.add_memory(
            session,
            workspace=workspace,
            bot_id=bot_id,
            content=body.content,
            source_kind=body.source_kind,
            source_id=body.source_id,
            source_label=body.source_label,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return MemoryPublic.model_validate(view)


@router.delete("/{bot_id}/memory/{memory_id}", status_code=204)
def delete_memory(
    bot_id: uuid.UUID,
    memory_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService(runtime=runtime)
    try:
        service.delete_memory(
            session, workspace=workspace, bot_id=bot_id, memory_id=memory_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


# ------------------------------------------------------------------ items
@router.get("/{bot_id}/items", response_model=ItemListResponse)
def list_items(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    status: str | None = Query(default=None),
) -> ItemListResponse:
    service = BotService()
    try:
        items = service.list_items(
            session, workspace=workspace, bot_id=bot_id, status=status
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ItemListResponse(items=[ItemPublic.model_validate(item) for item in items])


@router.post("/{bot_id}/items", status_code=201, response_model=ItemPublic)
def create_item(
    bot_id: uuid.UUID,
    body: ItemCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ItemPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.create_item(
            session,
            workspace=workspace,
            bot_id=bot_id,
            title=body.title,
            description=body.description,
            done_means=body.done_means,
            status=body.status,
            conversation_id=body.conversation_id,
            source_kind=body.source_kind,
            source_id=body.source_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ItemPublic.model_validate(view)


@router.get("/{bot_id}/items/{item_id}", response_model=ItemPublic)
def get_item(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ItemPublic:
    service = BotService()
    try:
        return ItemPublic.model_validate(
            service.get_item(
                session, workspace=workspace, bot_id=bot_id, item_id=item_id
            )
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.patch("/{bot_id}/items/{item_id}", response_model=ItemPublic)
def update_item(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    body: ItemUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ItemPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.update_item(
            session,
            workspace=workspace,
            bot_id=bot_id,
            item_id=item_id,
            title=body.title,
            description=body.description,
            done_means=body.done_means,
            status=body.status,
            fields_set=set(body.model_fields_set),
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ItemPublic.model_validate(view)


@router.post("/{bot_id}/items/{item_id}/comments", response_model=ItemPublic)
def add_item_comment(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    body: ItemCommentRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ItemPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        return ItemPublic.model_validate(
            service.add_item_comment(
                session,
                workspace=workspace,
                bot_id=bot_id,
                item_id=item_id,
                body=body.body,
            )
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post("/{bot_id}/items/{item_id}/close", response_model=ItemPublic)
def close_item(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    body: ItemCloseRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ItemPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        return ItemPublic.model_validate(
            service.close_item(
                session,
                workspace=workspace,
                bot_id=bot_id,
                item_id=item_id,
                target=body.status,
                note=body.note,
            )
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post("/{bot_id}/items/{item_id}/acceptance", response_model=ItemPublic)
def accept_item(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    body: ItemAcceptanceRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ItemPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        return ItemPublic.model_validate(
            service.accept_item(
                session,
                workspace=workspace,
                bot_id=bot_id,
                item_id=item_id,
                passed=body.passed,
                note=body.note,
            )
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post(
    "/{bot_id}/items/{item_id}/handoff",
    status_code=201,
    response_model=ItemHandoffResponse,
)
def handoff_item(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    body: ItemHandoffRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ItemHandoffResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        result = service.handoff_item(
            session,
            workspace=workspace,
            bot_id=bot_id,
            item_id=item_id,
            target_bot_id=body.target_bot_id,
            note=body.note,
            idempotency_key=body.idempotency_key,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ItemHandoffResponse.model_validate(result)


@router.get("/{bot_id}/items/{item_id}/questions", response_model=QuestionListResponse)
def list_item_questions(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> QuestionListResponse:
    service = BotService()
    try:
        items = service.list_questions(
            session, workspace=workspace, bot_id=bot_id, item_id=item_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return QuestionListResponse(
        items=[QuestionPublic.model_validate(item) for item in items]
    )


@router.get(
    "/{bot_id}/items/{item_id}/questions/{question_id}",
    response_model=QuestionPublic,
)
def get_item_question(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    question_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> QuestionPublic:
    service = BotService()
    try:
        return QuestionPublic.model_validate(
            service.read_question(
                session,
                workspace=workspace,
                bot_id=bot_id,
                item_id=item_id,
                question_id=question_id,
            )
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post(
    "/{bot_id}/items/{item_id}/questions/{question_id}/answer",
    status_code=202,
    response_model=QuestionPublic,
)
def answer_item_question(
    bot_id: uuid.UUID,
    item_id: uuid.UUID,
    question_id: uuid.UUID,
    body: QuestionAnswerRequest,
    background: BackgroundTasks,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> QuestionPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService(runtime=runtime, gateway=gateway)
    try:
        view = service.answer_question(
            session,
            workspace=workspace,
            bot_id=bot_id,
            item_id=item_id,
            question_id=question_id,
            answer_text=body.answer_text,
            answers=body.answers,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    if view.get("dispatched") and view.get("resume_run_id"):
        background.add_task(
            dispatch_bot_run,
            session.get_bind(),
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_user_id=workspace.user_id,
            bot_id=bot_id,
            run_id=_as_uuid(view["resume_run_id"]),
            request_id=request_id,
            runtime=runtime,
            gateway=gateway,
        )
    return QuestionPublic.model_validate(view)


# ------------------------------------------------------------------- runs
@router.get("/{bot_id}/runs", response_model=RunListResponse)
def list_runs(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    item_id: uuid.UUID | None = Query(default=None),
    conversation_id: uuid.UUID | None = Query(default=None),
    status: str | None = Query(default=None),
    source_kind: str | None = Query(default=None),
    source_id: str | None = Query(default=None),
) -> RunListResponse:
    service = BotService()
    try:
        items = service.list_runs(
            session,
            workspace=workspace,
            bot_id=bot_id,
            item_id=item_id,
            conversation_id=conversation_id,
            status=status,
            source_kind=source_kind,
            source_id=source_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return RunListResponse(items=[RunPublic.model_validate(item) for item in items])


@router.get("/{bot_id}/runs/{run_id}", response_model=RunPublic)
def get_run(
    bot_id: uuid.UUID,
    run_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> RunPublic:
    service = BotService()
    try:
        return RunPublic.model_validate(
            service.read_run(
                session, workspace=workspace, bot_id=bot_id, run_id=run_id
            )
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post("/{bot_id}/runs/{run_id}/retry", status_code=202, response_model=RunPublic)
def retry_run(
    bot_id: uuid.UUID,
    run_id: uuid.UUID,
    background: BackgroundTasks,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> RunPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService(runtime=runtime, gateway=gateway)
    try:
        run = service.retry_run(
            session, workspace=workspace, bot_id=bot_id, run_id=run_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    background.add_task(
        dispatch_bot_run,
        session.get_bind(),
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        owner_user_id=workspace.user_id,
        bot_id=bot_id,
        run_id=_as_uuid(run["id"]),
        request_id=request_id,
        runtime=runtime,
        gateway=gateway,
    )
    return RunPublic.model_validate(run)


@router.post("/{bot_id}/runs/{run_id}/cancel", response_model=RunPublic)
async def cancel_run(
    bot_id: uuid.UUID,
    run_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> RunPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService(runtime=runtime, gateway=gateway)
    try:
        view = await service.cancel_run(
            session,
            workspace=workspace,
            bot_id=bot_id,
            run_id=run_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return RunPublic.model_validate(view)


@router.post("/{bot_id}/runs/{run_id}/report", response_model=RunPublic)
def report_run(
    bot_id: uuid.UUID,
    run_id: uuid.UUID,
    body: RunReportRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> RunPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.report_run(
            session,
            workspace=workspace,
            bot_id=bot_id,
            run_id=run_id,
            attempt=body.attempt,
            lease_token=body.lease_token,
            outcome=body.status,
            report=body.report,
            error=body.error,
            question=body.question.model_dump() if body.question is not None else None,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return RunPublic.model_validate(view)


# --------------------------------------------------------------- schedules
@router.get("/{bot_id}/schedules", response_model=ScheduleListResponse)
def list_schedules(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ScheduleListResponse:
    service = BotService()
    try:
        items = service.list_schedules(session, workspace=workspace, bot_id=bot_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ScheduleListResponse(
        items=[SchedulePublic.model_validate(item) for item in items]
    )


@router.post("/{bot_id}/schedules", status_code=201, response_model=SchedulePublic)
def create_schedule(
    bot_id: uuid.UUID,
    body: ScheduleCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> SchedulePublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.create_schedule(
            session,
            workspace=workspace,
            bot_id=bot_id,
            name=body.name,
            prompt=body.prompt,
            interval_minutes=body.interval_minutes,
            cron_expr=body.cron_expr,
            timezone=body.timezone,
            enabled=body.enabled,
            trigger_kind=body.trigger_kind,
            event_source=body.event_source,
            event_type=body.event_type,
            event_subject=body.event_subject,
            deadline_at=body.deadline_at,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SchedulePublic.model_validate(view)


@router.patch("/{bot_id}/schedules/{schedule_id}", response_model=SchedulePublic)
def update_schedule(
    bot_id: uuid.UUID,
    schedule_id: uuid.UUID,
    body: ScheduleUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> SchedulePublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.update_schedule(
            session,
            workspace=workspace,
            bot_id=bot_id,
            schedule_id=schedule_id,
            name=body.name,
            prompt=body.prompt,
            interval_minutes=body.interval_minutes,
            cron_expr=body.cron_expr,
            fields_set=set(body.model_fields_set),
            timezone=body.timezone,
            enabled=body.enabled,
            trigger_kind=body.trigger_kind,
            event_source=body.event_source,
            event_type=body.event_type,
            event_subject=body.event_subject,
            deadline_at=body.deadline_at,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SchedulePublic.model_validate(view)


@router.post(
    "/{bot_id}/schedules/events",
    status_code=202,
    response_model=ScheduleEventResult,
)
def receive_schedule_event(
    bot_id: uuid.UUID,
    body: ScheduleEventRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ScheduleEventResult:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService()
    try:
        result = service.receive_schedule_event(
            session,
            workspace=workspace,
            bot_id=bot_id,
            source=body.source,
            event_type=body.event_type,
            event_key=body.event_key,
            subject=body.subject,
            occurred_at=body.occurred_at,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ScheduleEventResult.model_validate(result)


@router.delete("/{bot_id}/schedules/{schedule_id}", status_code=204)
def delete_schedule(
    bot_id: uuid.UUID,
    schedule_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        service.delete_schedule(
            session, workspace=workspace, bot_id=bot_id, schedule_id=schedule_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


@router.post(
    "/{bot_id}/schedules/{schedule_id}/run",
    status_code=202,
    response_model=RunPublic,
)
def run_schedule_now(
    bot_id: uuid.UUID,
    schedule_id: uuid.UUID,
    background: BackgroundTasks,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> RunPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = BotService(runtime=runtime, gateway=gateway)
    try:
        run = service.create_schedule_run(
            session,
            workspace=workspace,
            bot_id=bot_id,
            schedule_id=schedule_id,
            manual=True,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    background.add_task(
        dispatch_bot_run,
        session.get_bind(),
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        owner_user_id=workspace.user_id,
        bot_id=bot_id,
        run_id=_as_uuid(run["id"]),
        request_id=request_id,
        runtime=runtime,
        gateway=gateway,
    )
    return RunPublic.model_validate(run)


@router.get(
    "/{bot_id}/schedules/{schedule_id}/runs", response_model=RunListResponse
)
def list_schedule_runs(
    bot_id: uuid.UUID,
    schedule_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> RunListResponse:
    service = BotService()
    try:
        items = service.list_runs(
            session,
            workspace=workspace,
            bot_id=bot_id,
            item_id=None,
            conversation_id=None,
            status=None,
            schedule_id=schedule_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return RunListResponse(items=[RunPublic.model_validate(item) for item in items])


# --------------------------------------------------------------- channels
@router.get("/{bot_id}/channels", response_model=BotChannelListResponse)
def list_bot_channels(
    bot_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> BotChannelListResponse:
    service = BotService()
    try:
        items = service.list_channels(session, workspace=workspace, bot_id=bot_id)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BotChannelListResponse(
        items=[BotChannelPublic.model_validate(item) for item in items]
    )


@router.post("/{bot_id}/channels", status_code=201, response_model=BotChannelPublic)
def bind_bot_channel(
    bot_id: uuid.UUID,
    body: ChannelBindRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> BotChannelPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        view = service.bind_channel(
            session,
            workspace=workspace,
            bot_id=bot_id,
            channel_id=body.channel_id,
            source_label=body.source_label,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return BotChannelPublic.model_validate(view)


@router.delete("/{bot_id}/channels/{channel_id}", status_code=204)
def unbind_bot_channel(
    bot_id: uuid.UUID,
    channel_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = BotService()
    try:
        service.unbind_channel(
            session, workspace=workspace, bot_id=bot_id, channel_id=channel_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)
