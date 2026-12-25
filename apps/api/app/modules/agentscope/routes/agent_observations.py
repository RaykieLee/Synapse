"""Read private AgentScope collaboration and middleware summaries."""

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response

from app.modules.agentscope.application.agent_observations import (
    PrivateMemory,
    SessionObservations,
    SessionTeam,
    TeamTranscript,
)
from app.modules.agentscope.application.workspace_assembly import (
    runtime_context,
    session_binding,
)
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    RuntimePortDep,
    raise_domain_http_error,
)
from app.platform.web_api import CurrentWorkspace, SessionDep, require_module_access

router = APIRouter(
    prefix="/ai",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


async def _session_read(
    runtime, session, workspace, request_id, session_id, suffix, query=None
):
    try:
        binding = session_binding(session, workspace, session_id)
        session.close()
        return await runtime.read_agent_features(
            runtime_context(workspace, request_id), binding, suffix, query
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.get("/sessions/{session_id}/team", response_model=SessionTeam)
async def get_team(
    session_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    return await _session_read(
        runtime, session, workspace, request_id, session_id, "team"
    )


@router.get(
    "/sessions/{session_id}/team/{member_id}/messages", response_model=TeamTranscript
)
async def get_team_transcript(
    session_id: UUID,
    member_id: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    response: Response,
    before: str | None = Query(None, max_length=128),
):
    response.headers["Cache-Control"] = "no-store"
    return await _session_read(
        runtime,
        session,
        workspace,
        request_id,
        session_id,
        "messages",
        {"member_id": member_id, **({"before": before} if before else {})},
    )


@router.get("/sessions/{session_id}/observations", response_model=SessionObservations)
async def get_observations(
    session_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"
    return await _session_read(
        runtime, session, workspace, request_id, session_id, "observations"
    )


@router.get("/memory", response_model=PrivateMemory)
async def get_memory(
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    response: Response,
    q: str = Query("", max_length=120),
):
    response.headers["Cache-Control"] = "no-store"
    session.close()
    try:
        return await runtime.read_agent_features(
            runtime_context(workspace, request_id), None, "memory", {"q": q}
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
