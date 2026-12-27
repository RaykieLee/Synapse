"""Typed runtime synchronization and its signed per-turn authority check."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlmodel import select

from app.modules.agentscope.application.tool_policy_service import (
    build_tool_policy_header_in_uow,
)
from app.modules.agentscope.application.workspace_assembly import (
    MountOutcome,
    MountSnapshot,
    desired_mounts,
    own_sessions,
    scoped,
    session_binding,
    sync_registry,
)
from app.modules.agentscope.domain.agent_config import AgentBehavior
from app.modules.agentscope.domain.resource_scope import AgentScopeError, actor_owner_id
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    RuntimePortDep,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.modules.agentscope.routes.rag_runtime import SignedContext, _workspace
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    require_module_access,
    workspace_actor_has_module_access,
)

router = APIRouter(tags=["agentscope"])


class MountLookup(BaseModel):
    session_id: str = Field(min_length=1, max_length=128)


class TurnMountSnapshot(MountSnapshot):
    pack_binding_id: UUID | None = None
    behavior: AgentBehavior = Field(default_factory=AgentBehavior)
    tool_policy_json: str = "{}"
    external_channel: bool = False


@router.post(
    "/ai/internal/mounts/desired",
    include_in_schema=False,
    response_model=TurnMountSnapshot,
)
async def turn_mounts(
    body: MountLookup, ctx: SignedContext, session: SessionDep, response: Response
):
    response.headers["Cache-Control"] = "no-store"
    if ctx.runtime_owner_id != actor_owner_id(
        ctx.tenant_id, ctx.workspace_id, ctx.actor_user_id
    ):
        raise HTTPException(403, "Expected a personal runtime owner")
    if not workspace_actor_has_module_access(
        session,
        tenant_id=ctx.tenant_id,
        workspace_id=ctx.workspace_id,
        user_id=ctx.actor_user_id,
        module_code="agentscope",
        permission_code="agent:execute",
        write=True,
    ):
        raise HTTPException(403, "Workspace execution access was revoked")
    workspace = _workspace(ctx)
    with scoped(session, workspace):
        row = session.exec(
            own_sessions(workspace).where(
                RuntimeResource.runtime_resource_id == body.session_id,
                RuntimeResource.runtime_owner_id == ctx.runtime_owner_id,
            )
        ).first()
        behavior = AgentBehavior()
        policy = build_tool_policy_header_in_uow(session)
        if row is not None:
            agent = session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.tenant_id == ctx.tenant_id,
                    RuntimeResource.workspace_id == ctx.workspace_id,
                    RuntimeResource.resource_type == "agent",
                    RuntimeResource.status == "active",
                    RuntimeResource.runtime_resource_id
                    == row.config_json.get("runtime_agent_id"),
                    (RuntimeResource.resource_scope == "workspace")
                    | (RuntimeResource.owner_user_id == ctx.actor_user_id),
                )
            ).first()
            if agent is None:
                raise HTTPException(404, "Session agent is unavailable")
            if row.config_json.get("external_channel_id"):
                from app.modules.agentscope.infrastructure.persistence.channel_models import (
                    RuntimeChannel,
                )

                channel = session.get(
                    RuntimeChannel, UUID(row.config_json["external_channel_id"])
                )
                if (
                    channel is None
                    or not channel.enabled
                    or channel.created_by != ctx.actor_user_id
                    or agent.resource_scope != "workspace"
                ):
                    raise HTTPException(403, "IM channel execution is unavailable")
            behavior = AgentBehavior.from_resource(agent.config_json)
            pack_id = None
            if behavior.engine == "builtin.harness.structured_decision":
                from app.modules.agentscope.infrastructure.persistence.plugin_models import (
                    PluginBinding,
                )

                packs = session.exec(
                    select(PluginBinding).where(
                        PluginBinding.enabled,
                        PluginBinding.plugin_type == "domain_pack",
                        (
                            (PluginBinding.target_kind == "agent")
                            & (PluginBinding.target_id == agent.id)
                        )
                        | (
                            (PluginBinding.target_kind == "workspace")
                            & (PluginBinding.target_id == workspace.workspace_id)
                        ),
                    )
                ).all()
                candidates = [p for p in packs if p.target_kind == "agent"] or list(
                    packs
                )
                if len(candidates) > 1:
                    raise HTTPException(409, "Select one domain pack for this agent")
                if candidates:
                    if candidates[0].health_state != "healthy":
                        raise HTTPException(409, "Domain pack is not ready")
                    pack_id = candidates[0].id
            if row.config_json.get("external_channel_id"):
                return TurnMountSnapshot(
                    external_channel=True,
                    pack_binding_id=pack_id,
                    behavior=AgentBehavior(
                        permission_mode="dont_ask",
                        engine=behavior.engine,
                        decision_services=behavior.decision_services,
                    ),
                )
    if row is None:
        # Native schedule sessions are dispatched by the existing platform scheduler.
        return TurnMountSnapshot(tool_policy_json=policy)
    desired, _ = desired_mounts(session, workspace)
    return TurnMountSnapshot(
        items=desired.items,
        behavior=behavior,
        tool_policy_json=policy,
        pack_binding_id=pack_id,
    )


@router.put(
    "/ai/sessions/{session_id}/mounts",
    response_model=MountOutcome,
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)
async def sync_session_mounts(
    session_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    try:
        session_binding(session, workspace, session_id)
        return await sync_registry(
            session, workspace, request_id, runtime, session_id=session_id
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
