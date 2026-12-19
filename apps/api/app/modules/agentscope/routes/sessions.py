"""Personal session management, chat turn submission, and native SSE streaming routes."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Body, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse

from app.core.bounded_request import BoundedRequestRoute
from app.modules.agentscope.application.chat_interactions_service import (
    ChatInteractionsService,
)
from app.modules.agentscope.application.session_service import SessionService
from app.modules.agentscope.application.tool_policy_service import ToolPolicyService
from app.modules.agentscope.application.workspace_assembly import sync_registry
from app.modules.agentscope.domain.media import image_from_block, scrub_native_media
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    ResourceNotFoundError,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import (
    AskUserResultRequest,
    AskUserResultResponse,
    ChatQueueItemPublic,
    ChatQueueReorderRequest,
    ChatQueueResponse,
    ChatQueueSteerRequest,
    ChatQueueUpdateRequest,
    MessageAttachmentPublic,
    SessionCreateRequest,
    SessionInterruptResponse,
    SessionListResponse,
    SessionMessageAcceptedResponse,
    SessionMessageCreateRequest,
    SessionMessagePublic,
    SessionMessagesResponse,
    SessionPublic,
    SessionStreamRequest,
    SessionUpdateRequest,
    ToolApprovalRequest,
    ToolApprovalResponse,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/sessions",
    route_class=BoundedRequestRoute,
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("", response_model=SessionListResponse)
def list_sessions(
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    q: str | None = Query(default=None, max_length=120),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
) -> SessionListResponse:
    service = SessionService(runtime=runtime)
    try:
        views, total, normalized_page, normalized_size = service.list_sessions(
            session,
            workspace=workspace,
            q=q,
            page=page,
            page_size=page_size,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SessionListResponse(
        items=[SessionPublic.model_validate(v, from_attributes=True) for v in views],
        total=total,
        page=normalized_page,
        page_size=normalized_size,
    )


@router.post("", status_code=201, response_model=SessionPublic)
async def create_session(
    body: SessionCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> SessionPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    owner_name = resolve_actor_display_name(user_directory, workspace)
    service = SessionService(runtime=runtime)
    try:
        view = await service.create_session(
            session,
            workspace=workspace,
            name=body.name,
            agent_id=body.agent_id,
            credential_id=body.credential_id,
            model=body.model,
            owner_display_name=owner_name,
            request_id=request_id,
        )
        await sync_registry(session, workspace, request_id, runtime)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SessionPublic.model_validate(view, from_attributes=True)


@router.get("/{session_id}", response_model=SessionPublic)
async def get_session(
    session_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> SessionPublic:
    service = SessionService(runtime=runtime)
    try:
        view = await service.get_session(
            session,
            workspace=workspace,
            session_id=session_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SessionPublic.model_validate(view, from_attributes=True)


@router.patch("/{session_id}", response_model=SessionPublic)
async def update_session(
    session_id: uuid.UUID,
    body: SessionUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> SessionPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = SessionService(runtime=runtime)
    try:
        view = await service.update_session(
            session,
            workspace=workspace,
            session_id=session_id,
            name=body.name,
            agent_id=body.agent_id,
            credential_id=body.credential_id,
            model=body.model,
            fields_set=set(body.model_fields_set),
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SessionPublic.model_validate(view, from_attributes=True)


@router.delete("/{session_id}", status_code=204)
async def delete_session(
    session_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = SessionService(runtime=runtime)
    try:
        await service.delete_session(
            session,
            workspace=workspace,
            session_id=session_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204, headers={"X-Request-ID": request_id})


@router.get("/{session_id}/messages", response_model=SessionMessagesResponse)
async def list_session_messages(
    session_id: uuid.UUID,
    response: Response,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> SessionMessagesResponse:
    service = SessionService(runtime=runtime)
    try:
        messages = await service.list_messages(
            session,
            workspace=workspace,
            session_id=session_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    response.headers["Cache-Control"] = "no-store"
    return SessionMessagesResponse(
        session_id=session_id,
        items=[
            SessionMessagePublic(
                id=msg.id,
                role=msg.role,
                content=scrub_native_media(
                    [block for block in msg.content if block.get("type") != "data"]
                ),
                attachments=[
                    MessageAttachmentPublic(
                        index=index,
                        name=image.name,
                        media_type=image.media_type,
                        size_bytes=len(image.decoded()),
                    )
                    for index, block in enumerate(msg.content)
                    if msg.role == "user"
                    and (image := image_from_block(block)) is not None
                ],
                name=msg.name,
                created_at=msg.created_at,
                metadata=scrub_native_media(msg.metadata),
            )
            for msg in messages
        ],
    )


@router.get(
    "/{session_id}/messages/{message_id}/attachments/{index}",
    responses={
        200: {
            "content": {
                mime: {"schema": {"type": "string", "format": "binary"}}
                for mime in ("image/png", "image/jpeg", "image/webp", "image/gif")
            }
        }
    },
)
async def get_session_image(
    session_id: uuid.UUID,
    message_id: str,
    index: int,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> Response:
    service = SessionService(runtime=runtime)
    try:
        messages = await service.list_messages(
            session, workspace=workspace, session_id=session_id, request_id=request_id
        )
        for message in messages:
            if (
                message.id == message_id
                and message.role == "user"
                and 0 <= index < len(message.content)
            ):
                image = image_from_block(message.content[index])
                if image:
                    return Response(
                        image.decoded(),
                        media_type=image.media_type,
                        headers={
                            "Cache-Control": "no-store",
                            "X-Content-Type-Options": "nosniff",
                        },
                    )
        raise ResourceNotFoundError(
            "图片附件不存在", code="SESSION_ATTACHMENT_NOT_FOUND"
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post(
    "/{session_id}/messages",
    status_code=202,
    response_model=SessionMessageAcceptedResponse,
)
async def send_session_message(
    session_id: uuid.UUID,
    body: SessionMessageCreateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> SessionMessageAcceptedResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    sender_name = resolve_actor_display_name(user_directory, workspace) or None
    service = SessionService(runtime=runtime, gateway=gateway)
    try:
        await service.send_message(
            session,
            workspace=workspace,
            session_id=session_id,
            content=body.content,
            attachments=body.attachments,
            sender_name=sender_name,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SessionMessageAcceptedResponse(
        session_id=session_id,
        status="accepted",
        request_id=request_id,
    )


@router.get("/{session_id}/stream")
async def stream_session_get(
    session_id: uuid.UUID,
    request: Request,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> StreamingResponse:
    last_event_id = request.headers.get("last-event-id")
    service = SessionService(runtime=runtime)
    try:
        stream_handle = await service.open_stream(
            session,
            workspace=workspace,
            session_id=session_id,
            request_id=request_id,
            last_event_id=last_event_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)

    return StreamingResponse(
        stream_handle.chunks,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Request-ID": stream_handle.headers.get("X-Request-ID", request_id),
        },
    )


@router.post("/{session_id}/stream")
async def stream_session_post(
    session_id: uuid.UUID,
    request: Request,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
    body: SessionStreamRequest | None = Body(default=None),
) -> StreamingResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    last_event_id = request.headers.get("last-event-id")
    sender_name = resolve_actor_display_name(user_directory, workspace) or None
    service = SessionService(runtime=runtime, gateway=gateway)
    try:
        stream_handle = await service.open_stream(
            session,
            workspace=workspace,
            session_id=session_id,
            request_id=request_id,
            last_event_id=last_event_id,
            content=body.content if body else None,
            attachments=body.attachments if body else None,
            sender_name=sender_name,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)

    return StreamingResponse(
        stream_handle.chunks,
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Request-ID": stream_handle.headers.get("X-Request-ID", request_id),
        },
    )


@router.post("/{session_id}/interrupt", response_model=SessionInterruptResponse)
async def interrupt_session(
    session_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> SessionInterruptResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = SessionService(runtime=runtime)
    try:
        interrupted = await service.interrupt_session(
            session,
            workspace=workspace,
            session_id=session_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return SessionInterruptResponse(
        session_id=session_id,
        status="interrupted" if interrupted else "idle",
        interrupted=interrupted,
    )


@router.post(
    "/{session_id}/approvals/{approval_id}",
    response_model=ToolApprovalResponse,
)
async def submit_session_tool_approval(
    session_id: uuid.UUID,
    approval_id: str,
    body: ToolApprovalRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> ToolApprovalResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ToolPolicyService()
    try:
        outcome = await service.submit_approval(
            session,
            workspace=workspace,
            session_id=session_id,
            approval_id=approval_id,
            approved=body.approved,
            decision=body.decision,
            reply_id=body.reply_id,
            tool_calls=[call.model_dump(by_alias=False) for call in body.tool_calls],
            reason=body.reason,
            request_id=request_id,
            runtime=runtime,
            gateway=gateway,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ToolApprovalResponse.model_validate(outcome, from_attributes=True)


@router.post(
    "/{session_id}/external-results",
    status_code=202,
    response_model=AskUserResultResponse,
)
async def submit_session_external_result(
    session_id: uuid.UUID,
    body: AskUserResultRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    request_id: RequestIdDep,
) -> AskUserResultResponse:
    """Submit a client-side tool answer (``AskUser``) via native 2.0.13.

    Builds an ``ExternalExecutionResultEvent`` whose single
    ``ToolResultBlock`` carries the ``AskUserMetadata`` answers and posts it
    to ``POST /chat/``; the resumed assistant turn streams on the session SSE.
    """
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ChatInteractionsService(runtime=runtime, gateway=gateway)
    try:
        result = await service.submit_external_result(
            session,
            workspace=workspace,
            session_id=session_id,
            reply_id=body.reply_id,
            tool_call_id=body.tool_call_id,
            tool_name=body.tool_name,
            answers=[answer.model_dump() for answer in body.answers],
            output=body.output,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return AskUserResultResponse.model_validate(result, from_attributes=True)


@router.get("/{session_id}/queue", response_model=ChatQueueResponse)
async def get_session_chat_queue(
    session_id: uuid.UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> ChatQueueResponse:
    service = ChatInteractionsService(runtime=runtime)
    try:
        items = await service.get_queue(
            session, workspace=workspace, session_id=session_id, request_id=request_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ChatQueueResponse(
        session_id=session_id,
        items=[ChatQueueItemPublic.model_validate(item) for item in items],
        request_id=request_id,
    )


@router.patch("/{session_id}/queue/order", response_model=ChatQueueResponse)
async def reorder_session_chat_queue(
    session_id: uuid.UUID,
    body: ChatQueueReorderRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> ChatQueueResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ChatInteractionsService(runtime=runtime)
    try:
        items = await service.reorder_queue(
            session,
            workspace=workspace,
            session_id=session_id,
            item_ids=body.item_ids,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ChatQueueResponse(
        session_id=session_id,
        items=[ChatQueueItemPublic.model_validate(item) for item in items],
        request_id=request_id,
    )


@router.post("/{session_id}/queue/{item_id}/steer", response_model=ChatQueueResponse)
async def steer_session_chat_queue_item(
    session_id: uuid.UUID,
    item_id: str,
    body: ChatQueueSteerRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> ChatQueueResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ChatInteractionsService(runtime=runtime)
    try:
        items = await service.steer_queue_item(
            session,
            workspace=workspace,
            session_id=session_id,
            item_id=item_id,
            reply_id=body.reply_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ChatQueueResponse(
        session_id=session_id,
        items=[ChatQueueItemPublic.model_validate(item) for item in items],
        request_id=request_id,
    )


@router.patch("/{session_id}/queue/{item_id}", response_model=ChatQueueResponse)
async def update_session_chat_queue_item(
    session_id: uuid.UUID,
    item_id: str,
    body: ChatQueueUpdateRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> ChatQueueResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ChatInteractionsService(runtime=runtime)
    try:
        items = await service.update_queue_item(
            session,
            workspace=workspace,
            session_id=session_id,
            item_id=item_id,
            content=body.content,
            sender_name=resolve_actor_display_name(user_directory, workspace) or None,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ChatQueueResponse(
        session_id=session_id,
        items=[ChatQueueItemPublic.model_validate(item) for item in items],
        request_id=request_id,
    )


@router.delete("/{session_id}/queue/{item_id}", response_model=ChatQueueResponse)
async def delete_session_chat_queue_item(
    session_id: uuid.UUID,
    item_id: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
) -> ChatQueueResponse:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:execute",
        request_id=request_id,
    )
    service = ChatInteractionsService(runtime=runtime)
    try:
        items = await service.delete_queue_item(
            session,
            workspace=workspace,
            session_id=session_id,
            item_id=item_id,
            request_id=request_id,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ChatQueueResponse(
        session_id=session_id,
        items=[ChatQueueItemPublic.model_validate(item) for item in items],
        request_id=request_id,
    )
