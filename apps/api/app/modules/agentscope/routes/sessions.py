"""Personal session management, chat turn submission, and native SSE streaming routes."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Body, Depends, Query, Request, Response
from fastapi.responses import StreamingResponse

from app.modules.agentscope.application.session_service import SessionService
from app.modules.agentscope.application.tool_policy_service import ToolPolicyService
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import (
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
    return SessionMessagesResponse(
        session_id=session_id,
        items=[
            SessionMessagePublic(
                id=msg.id,
                role=msg.role,
                content=msg.content,
                name=msg.name,
                created_at=msg.created_at,
                metadata=msg.metadata,
            )
            for msg in messages
        ],
    )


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
            reason=body.reason,
            request_id=request_id,
            runtime=runtime,
            gateway=gateway,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ToolApprovalResponse.model_validate(outcome, from_attributes=True)
