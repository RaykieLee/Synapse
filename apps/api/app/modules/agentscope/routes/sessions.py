from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlmodel import Session

from app.core.clock import get_datetime_utc
from app.modules.agentscope.application.schemas import (
    ConversationCreate,
    ConversationPage,
    ConversationRename,
    ConversationView,
    RunPage,
    RunView,
    TurnStart,
)
from app.modules.agentscope.infrastructure import (
    conversations,
    credentials,
    repository,
    resources,
)
from app.modules.agentscope.infrastructure.models import AgentConversation
from app.modules.agentscope.routes.workflows import AgentRoute, execute
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceContext,
    normalize_pagination,
    require_module_access,
    require_workspace_write,
)

router = APIRouter(
    prefix="/ai/sessions",
    tags=["agentscope"],
    route_class=AgentRoute,
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


def _get(
    session: Session,
    workspace: WorkspaceContext,
    session_id: UUID,
    *,
    lock: bool = False,
) -> AgentConversation:
    conversation = conversations.get_for_owner(
        session, session_id, workspace.user_id, lock=lock
    )
    if conversation is None:
        raise HTTPException(404, "Conversation not found")
    return conversation


def _get_agent(session: Session, definition_id: UUID):
    definition = repository.get_definition(session, definition_id)
    if definition is None or definition.specification["workflow"]["kind"] != "chat":
        raise HTTPException(404, "Chat agent not found")
    return definition


@router.get("", response_model=ConversationPage)
def list_sessions(
    session: SessionDep, workspace: CurrentWorkspace, page: int = 1, page_size: int = 20
) -> ConversationPage:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        rows, total = conversations.list_for_owner(
            session, workspace.user_id, page, page_size
        )
        return ConversationPage(
            items=[ConversationView.model_validate(row) for row in rows], total=total
        )


@router.post(
    "", response_model=ConversationView, status_code=201, dependencies=[execute]
)
def create_session(
    payload: ConversationCreate, session: SessionDep, workspace: CurrentWorkspace
) -> ConversationView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        _get_agent(session, payload.definition_id)
        conversation = AgentConversation(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_id=workspace.user_id,
            definition_id=payload.definition_id,
            title=payload.title,
        )
        session.add(conversation)
        view = ConversationView.model_validate(conversation)
        session.commit()
        return view


@router.get("/{session_id}", response_model=ConversationView)
def read_session(
    session_id: UUID, session: SessionDep, workspace: CurrentWorkspace
) -> ConversationView:
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        return ConversationView.model_validate(_get(session, workspace, session_id))


@router.patch("/{session_id}", response_model=ConversationView, dependencies=[execute])
def rename_session(
    session_id: UUID,
    payload: ConversationRename,
    session: SessionDep,
    workspace: CurrentWorkspace,
) -> ConversationView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        conversation = _get(session, workspace, session_id, lock=True)
        conversation.title = payload.title
        conversation.updated_at = get_datetime_utc()
        view = ConversationView.model_validate(conversation)
        session.commit()
        return view


@router.delete("/{session_id}", status_code=204, dependencies=[execute])
def delete_session(
    session_id: UUID, session: SessionDep, workspace: CurrentWorkspace
) -> Response:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        conversation = _get(session, workspace, session_id, lock=True)
        if conversations.has_active_turn(session, conversation):
            raise HTTPException(
                409, "Stop the active turn before deleting this conversation"
            )
        session.delete(conversation)
        session.commit()
    return Response(status_code=204)


@router.get("/{session_id}/turns", response_model=RunPage)
def list_turns(
    session_id: UUID,
    session: SessionDep,
    workspace: CurrentWorkspace,
    page: int = 1,
    page_size: int = 20,
) -> RunPage:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        _get(session, workspace, session_id)
        rows, total = repository.list_runs(
            session, workspace.user_id, page, page_size, conversation_id=session_id
        )
        return RunPage(items=[RunView.model_validate(row) for row in rows], total=total)


@router.post(
    "/{session_id}/turns",
    response_model=RunView,
    status_code=202,
    dependencies=[execute],
)
def start_turn(
    session_id: UUID,
    payload: TurnStart,
    session: SessionDep,
    workspace: CurrentWorkspace,
) -> RunView:
    require_workspace_write(workspace)
    with repository.scope(session, workspace.tenant_id, workspace.workspace_id):
        conversation = _get(session, workspace, session_id, lock=True)
        row = repository.find_request(session, workspace.user_id, payload.request_id)
        if row is None:
            if conversations.has_active_turn(session, conversation):
                raise HTTPException(409, "This conversation already has an active turn")
            definition = _get_agent(session, conversation.definition_id)
            key = credentials.encrypted_key(session, workspace.user_id, payload)
            if key is None:
                raise HTTPException(404, "Credential not found")
            try:
                row = repository.create_run(
                    session,
                    workspace.user_id,
                    definition,
                    payload,
                    gateway_key_encrypted=key,
                    conversation_id=session_id,
                    history=conversations.previous_messages(session, conversation),
                )
            except resources.ResourceUnavailable:
                raise HTTPException(404, "选中的资源不可用") from None
            conversation.updated_at = get_datetime_utc()
        if row.conversation_id != session_id or row.message != payload.message:
            raise HTTPException(409, "Request ID is already bound to another run")
        view = RunView.model_validate(row)
        session.commit()
        return view
