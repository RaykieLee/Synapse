"""Workspace channel administration and public, platform-authenticated ingress."""

from contextlib import contextmanager
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
)
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func
from sqlmodel import col, select

from app.core.clock import get_datetime_utc
from app.modules.agentscope.application.channel_control import notify
from app.modules.agentscope.application.channel_delivery import (
    ChannelChanged,
    ConversationBusy,
    claim,
    creator_can_execute,
    execute_delivery,
)
from app.modules.agentscope.application.channel_service import (
    changed,
    channel_row,
    channel_scope,
    channel_view,
    match_route,
    route_rows,
    secrets_for_worker,
    shared_agent,
    update_credentials,
)
from app.modules.agentscope.domain.channel_contracts import (
    ChannelCreate,
    ChannelEventPublic,
    ChannelList,
    ChannelPublic,
    ChannelUpdate,
    EventList,
    NormalizedEvent,
    Platform,
    RouteInput,
    RouteList,
    RoutePublic,
    RouteUpdate,
    SimulationInput,
    SimulationResult,
    Status,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
    ResourceNotFoundError,
)
from app.modules.agentscope.infrastructure.persistence.channel_models import (
    RuntimeChannel,
    RuntimeChannelEvent,
    RuntimeChannelRoute,
)
from app.modules.agentscope.infrastructure.runtime.channel_client import (
    ChannelWorkerClient,
    InvalidWebhook,
    WorkerUnavailable,
)
from app.modules.agentscope.routes.dependencies import (
    GatewayModelClientDep,
    RequestIdDep,
    RuntimePortDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceContext,
    require_module_access,
)

router = APIRouter(prefix="/ai/channels", tags=["agentscope"], dependencies=[Depends(require_module_access("agentscope", "agent:read"))])
ingress = APIRouter(prefix="/ai/channels/webhooks", tags=["agentscope"], include_in_schema=False)
MAX_WEBHOOK_BYTES = 256 * 1024
Page = Annotated[int, Query(ge=1, le=1_000_000)]
PageSize = Annotated[int, Query(ge=1, le=100)]


def channel_worker() -> ChannelWorkerClient:
    return ChannelWorkerClient()


Worker = Annotated[ChannelWorkerClient, Depends(channel_worker)]


@contextmanager
def domain_errors(request_id):
    try:
        yield
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


def configure(session, workspace, request_id):
    enforce_write_permission(session, workspace, permission_code="agent:configure", request_id=request_id)


def execute(session, workspace, request_id):
    enforce_write_permission(session, workspace, permission_code="agent:execute", request_id=request_id)


@router.get("", response_model=ChannelList)
def list_channels(workspace: CurrentWorkspace, session: SessionDep, platform: Platform | None = None,
                  status: Status | None = None, page: Page = 1, page_size: PageSize = 20):
    can_configure, _ = check_workspace_configure(session, workspace)
    can_execute = creator_can_execute(session, workspace)
    query = select(RuntimeChannel)
    if platform:
        query = query.where(RuntimeChannel.platform == platform)
    if status:
        criteria = {
            "enabled": RuntimeChannel.enabled.is_(True) & (RuntimeChannel.sync_status != "failed"),
            "disabled": RuntimeChannel.enabled.is_(False),
            "failed": RuntimeChannel.enabled.is_(True) & (RuntimeChannel.sync_status == "failed"),
        }
        query = query.where(criteria[status])
    with channel_scope(session, workspace):
        total = session.exec(select(func.count()).select_from(query.subquery())).one()
        rows = session.exec(query.order_by(col(RuntimeChannel.updated_at).desc(), col(RuntimeChannel.id))
                            .offset((page - 1) * page_size).limit(page_size)).all()
        return ChannelList(items=[channel_view(session, row) for row in rows], total=total, can_configure=can_configure, can_execute=can_execute)


@router.post("", status_code=201, response_model=ChannelPublic)
def create_channel(body: ChannelCreate, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    configure(session, workspace, request_id)
    if body.enabled:
        execute(session, workspace, request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        shared_agent(session, body.default_agent_id)
        row = RuntimeChannel(**body.model_dump(exclude={"credentials"}), tenant_id=workspace.tenant_id,
                             workspace_id=workspace.workspace_id, created_by=workspace.user_id,
                             credentials="{}", configured_fields="[]")
        update_credentials(row, body.credentials)
        session.add(row)
        view = channel_view(session, row)
        session.commit()
        return view


@router.get("/{channel_id}", response_model=ChannelPublic)
def get_channel(channel_id: UUID, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    with domain_errors(request_id), channel_scope(session, workspace):
        return channel_view(session, channel_row(session, channel_id))


@router.patch("/{channel_id}", response_model=ChannelPublic)
async def patch_channel(channel_id: UUID, body: ChannelUpdate, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep, worker: Worker):
    configure(session, workspace, request_id)
    if body.enabled is True:
        execute(session, workspace, request_id)
    tested_revision=None
    if body.credentials and any(v.get_secret_value().strip() for v in body.credentials.values()):
        with domain_errors(request_id),channel_scope(session,workspace):
            candidate=channel_row(session,channel_id)
            if ("owner_open_id" in body.credentials or "owner_open_id" in candidate.configured_fields) and workspace.user_id!=candidate.created_by:
                raise HTTPException(403,"仅渠道创建者可设置本人渠道身份")
            session.expunge(candidate)
            update_credentials(candidate,body.credentials)
            tested_revision=candidate.revision
            secrets=secrets_for_worker(candidate)
        session.close()
        try:
            await worker.health(workspace,request_id,channel_id,candidate.platform,secrets)
        except WorkerUnavailable:
            raise HTTPException(422,"候选凭据连接失败，已保留当前配置") from None
        configure(session,workspace,request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        row = channel_row(session, channel_id, lock=True)
        if any(v is not None and v!=row.revision for v in (body.expected_revision,tested_revision)):
            raise HTTPException(409,"渠道已调整，请刷新后重试")
        if body.default_agent_id is not None:
            shared_agent(session, body.default_agent_id)
        if body.credentials:
            update_credentials(row, body.credentials)
        for key, value in body.model_dump(exclude={"credentials","expected_revision"}, exclude_none=True).items():
            setattr(row, key, value)
        changed(row)
        session.add(row)
        view = channel_view(session, row)
        session.commit()
        notify(workspace, channel_id)
        return view


@router.delete("/{channel_id}", status_code=204)
def delete_channel(channel_id: UUID, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    configure(session, workspace, request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        session.delete(channel_row(session, channel_id, lock=True))
        session.commit()
        notify(workspace, channel_id)
    return Response(status_code=204)


@router.post("/{channel_id}/sync", response_model=ChannelPublic)
async def sync_channel(channel_id: UUID, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep, worker: Worker):
    execute(session, workspace, request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        row = channel_row(session, channel_id)
        revision, platform, secrets = row.revision, row.platform, secrets_for_worker(row)
    session.close()
    failure = None
    try:
        await worker.health(workspace, request_id, channel_id, platform, secrets)
    except WorkerUnavailable:
        failure = "WORKER_OR_PLATFORM_UNAVAILABLE"
    with domain_errors(request_id), channel_scope(session, workspace):
        row = channel_row(session, channel_id, lock=True)
        if row.revision != revision:
            raise HTTPException(409, "Channel changed during the connectivity check")
        row.sync_status = "failed" if failure else "healthy"
        row.last_error, row.synced_at = failure, get_datetime_utc()
        session.add(row)
        view = channel_view(session, row)
        session.commit()
        return view


def _validate_route(session, body: RouteInput):
    if not any((body.external_chat_id, body.external_sender_id, body.external_guild_id, body.keyword_prefix)):
        raise AgentScopeValidationError("At least one route condition is required", code="CHANNEL_ROUTE_CONDITION_REQUIRED")
    shared_agent(session, body.agent_id)


@router.get("/{channel_id}/routes", response_model=RouteList)
def list_routes(channel_id: UUID, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    with domain_errors(request_id), channel_scope(session, workspace):
        channel_row(session, channel_id)
        rows = session.exec(route_rows(session, channel_id).order_by(col(RuntimeChannelRoute.priority), col(RuntimeChannelRoute.created_at), col(RuntimeChannelRoute.id)))
        return RouteList(items=[RoutePublic.model_validate(row, from_attributes=True) for row in rows])


@router.post("/{channel_id}/routes", status_code=201, response_model=RoutePublic)
def create_route(channel_id: UUID, body: RouteInput, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    configure(session, workspace, request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        channel = channel_row(session, channel_id, lock=True)
        _validate_route(session, body)
        count = session.exec(select(func.count()).select_from(route_rows(session, channel_id).subquery())).one()
        if count >= 100:
            raise AgentScopeValidationError("A channel can have up to 100 routing rules", code="CHANNEL_ROUTE_LIMIT")
        row = RuntimeChannelRoute(**body.model_dump(), tenant_id=workspace.tenant_id, workspace_id=workspace.workspace_id, channel_id=channel_id)
        changed(channel)
        session.add(row)
        view = RoutePublic.model_validate(row, from_attributes=True)
        session.commit()
        notify(workspace, channel_id)
        return view


def _route(session, channel_id, route_id):
    row = session.exec(route_rows(session, channel_id).where(RuntimeChannelRoute.id == route_id)).first()
    if row is None:
        raise ResourceNotFoundError("Routing rule not found")
    return row


@router.patch("/{channel_id}/routes/{route_id}", response_model=RoutePublic)
def patch_route(channel_id: UUID, route_id: UUID, body: RouteUpdate, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    configure(session, workspace, request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        channel = channel_row(session, channel_id, lock=True)
        row = _route(session, channel_id, route_id)
        updates = body.model_dump(exclude_unset=True)
        for key in ("agent_id", "session_strategy", "priority", "enabled"):
            if key in updates and updates[key] is None:
                raise AgentScopeValidationError("Required route fields cannot be null", code="CHANNEL_ROUTE_FIELD_REQUIRED")
        original = RouteInput.model_validate(row, from_attributes=True).model_dump()
        candidate = RouteInput.model_validate({**original, **updates})
        _validate_route(session, candidate)
        for key, value in candidate.model_dump().items():
            setattr(row, key, value)
        changed(channel)
        view = RoutePublic.model_validate(row, from_attributes=True)
        session.commit()
        notify(workspace, channel_id)
        return view


@router.delete("/{channel_id}/routes/{route_id}", status_code=204)
def delete_route(channel_id: UUID, route_id: UUID, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    configure(session, workspace, request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        channel = channel_row(session, channel_id, lock=True)
        session.delete(_route(session, channel_id, route_id))
        changed(channel)
        session.commit()
        notify(workspace, channel_id)
    return Response(status_code=204)


@router.get("/{channel_id}/events", response_model=EventList)
def events(channel_id: UUID, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep,
           page: Page = 1, page_size: PageSize = 20):
    with domain_errors(request_id), channel_scope(session, workspace):
        channel = channel_row(session, channel_id)
        query = select(RuntimeChannelEvent).where(RuntimeChannelEvent.channel_id == channel_id)
        total = session.exec(select(func.count()).select_from(query.subquery())).one()
        rows = session.exec(query.order_by(col(RuntimeChannelEvent.created_at).desc(), col(RuntimeChannelEvent.id).desc())
                            .offset((page - 1) * page_size).limit(page_size)).all()
        return EventList(items=[ChannelEventPublic.model_validate(row, from_attributes=True).model_copy(update={
            "can_open_session": row.session_id is not None and channel.created_by == workspace.user_id,
        }) for row in rows], total=total)


@router.post("/{channel_id}/simulate", response_model=SimulationResult)
def simulate(channel_id: UUID, body: SimulationInput, workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    execute(session, workspace, request_id)
    with domain_errors(request_id), channel_scope(session, workspace):
        channel = channel_row(session, channel_id)
        event = NormalizedEvent(message_id="simulation", **body.model_dump())
        if event.group and channel.mention_required and not event.mentioned:
            return SimulationResult(status="ignored")
        route = match_route(session, channel, event)
        agent_id = route.agent_id if route else channel.default_agent_id
        shared_agent(session, agent_id)
        return SimulationResult(status="matched", agent_id=agent_id, route_id=route.id if route else None,
                                session_strategy=route.session_strategy if route else channel.session_strategy)


@ingress.post("/{platform}/{channel_id}")
async def webhook(platform: Platform, channel_id: UUID, tenant: UUID, workspace: UUID, request: Request,
                  background: BackgroundTasks, session: SessionDep, runtime: RuntimePortDep,
                  gateway: GatewayModelClientDep, worker: Worker):
    request_id = uuid4().hex
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_WEBHOOK_BYTES:
            raise HTTPException(413, "Webhook body too large")
        raw.extend(chunk)
    # URL parameters are scope hints. They neither authenticate a caller nor
    # select the executing identity, which comes solely from the scoped row.
    hint = WorkspaceContext(tenant_id=tenant, workspace_id=workspace, user_id=UUID(int=0),
                            workspace_slug="", workspace_status="active", workspace_role="member")
    with domain_errors(request_id), channel_scope(session, hint):
        row = channel_row(session, channel_id)
        if row.platform != platform or row.transport_mode!="webhook":
            raise HTTPException(404, "IM channel not found")
        authority = WorkspaceContext(tenant_id=tenant, workspace_id=workspace, user_id=row.created_by,
                                     workspace_slug="", workspace_status="active", workspace_role="member")
        revision, enabled, secrets = row.revision, row.enabled, secrets_for_worker(row)
    bind = session.get_bind()
    session.close()
    try:
        result = await worker.verify(authority, request_id, channel_id, platform, secrets, request.headers, bytes(raw))
    except InvalidWebhook:
        raise HTTPException(401, "Invalid platform verification") from None
    except WorkerUnavailable:
        raise HTTPException(503, "Channel worker is unavailable") from None
    if result.kind == "challenge":
        return JSONResponse(result.acknowledgement)
    if not enabled:
        raise HTTPException(404, "IM channel is disabled")
    if result.kind=="card_action" and result.card_action:
        from app.modules.agentscope.application.channel_cards import click

        state = await click(
            session, authority, channel_id, revision, result.card_action, request_id
        )
        label = {
            "succeeded": "已执行",
            "failed": "执行失败",
            "unknown": "结果待核实",
            "cancelled": "已取消",
            "awaiting_confirmation": "下一步待确认",
        }.get(state["state"], "请在原会话查看状态")
        if platform == "feishu" and state["state"] in {
            "succeeded",
            "failed",
            "unknown",
            "cancelled",
        }:
            from app.modules.agentscope.domain.channel_contracts import NormalizedEvent

            action = result.card_action

            async def publish_terminal():
                event = NormalizedEvent(
                    message_id=action.message,
                    chat_id=action.chat,
                    sender_id=action.sender,
                    text=label,
                )
                try:
                    await worker.deliver(
                        authority,
                        request_id,
                        channel_id,
                        platform,
                        secrets,
                        event,
                        label,
                        revision=revision,
                        mode="terminal",
                    )
                except WorkerUnavailable:
                    import logging

                    logging.getLogger(__name__).warning(
                        "Card terminal delivery unconfirmed"
                    )

            background.add_task(publish_terminal)
        return JSONResponse({"toast":{"type":"info","content":label}})
    if result.kind == "message" and result.event is not None:
        try:
            with domain_errors(request_id):
                pending = claim(session, authority, channel_id, revision, result.event)
        except ChannelChanged:
            raise HTTPException(409, "Channel configuration changed") from None
        except ConversationBusy:
            if platform == "discord":
                return JSONResponse({"type": 4, "data": {"content": "A request is already processing. Try again shortly.", "flags": 64}})
            raise HTTPException(503, "Conversation is busy") from None
        finally:
            session.close()
        if pending:
            background.add_task(execute_delivery, bind, authority, pending, result.event, runtime, gateway, worker, request_id)
        elif platform == "discord":
            return JSONResponse({"type": 4, "data": {"content": "This request could not be started.", "flags": 64}})
    if platform == "discord" and result.kind == "ignored":
        return JSONResponse({"type": 4, "data": {"content": "Use /ask message to contact the Agent.", "flags": 64}})
    return JSONResponse(result.acknowledgement)

class PipelinePatch(BaseModel):
    model_config=ConfigDict(extra="forbid")
    batch_ms:int|None=Field(default=None,ge=0,le=5000)
    observe:bool|None=None
    attachment_refs:bool|None=None
    session_pointer:bool|None=None
    readonly_retention:bool|None=None
    ttl_turns:int|None=Field(default=None,ge=1,le=50)

    def settings(self):
        groups={}
        for name in ("session_pointer","attachment_refs","readonly_retention"):
            if getattr(self,name) is not None:
                groups[name]={"enabled":getattr(self,name)}
        if self.ttl_turns is not None:
            groups.setdefault("readonly_retention",{})["ttl_turns"]=self.ttl_turns
        if self.batch_ms is not None:
            groups["inbound_batch"]={"window_ms":self.batch_ms}
        if self.observe is not None:
            groups["group_observe"]={"enabled":self.observe}
        return groups

class GatewaySettings(PipelinePatch):
    expected_revision:int=Field(ge=1)
    allowed_groups:list[str]=Field(default_factory=list,max_length=200)
    group_ops:bool=False
    routes:dict[UUID,PipelinePatch]=Field(default_factory=dict,max_length=100)
    agents:dict[UUID,PipelinePatch]=Field(default_factory=dict,max_length=101)

@router.put("/{channel_id}/gateway-settings", include_in_schema=False)
def gateway_settings(channel_id:UUID,body:GatewaySettings,workspace:CurrentWorkspace,session:SessionDep,request_id:RequestIdDep):
    configure(session,workspace,request_id)
    execute(session,workspace,request_id)
    with domain_errors(request_id),channel_scope(session,workspace):
        channel=channel_row(session,channel_id,lock=True)
        if channel.created_by!=workspace.user_id or channel.transport_mode!="gateway":
            raise HTTPException(403,"仅渠道创建者可调整网关权限")
        if body.expected_revision!=channel.revision:
            raise HTTPException(409,"渠道已调整，请刷新后重试")
        if any(not item.strip() or len(item)>200 for item in body.allowed_groups):
            raise HTTPException(422,"请核对允许的群标识")
        routes = session.exec(route_rows(session,channel_id)).all()
        agent_ids = {channel.default_agent_id, *(route.agent_id for route in routes)}
        if set(body.routes)-{route.id for route in routes} or set(body.agents)-agent_ids:
            raise HTTPException(422,"路由或智能体不属于此渠道")
        channel.config_json={
            **channel.config_json,"group_ops":body.group_ops,
            "allowed_groups":body.allowed_groups,"pipeline":body.settings(),
            "agent_overrides":{str(key):patch.settings() for key,patch in body.agents.items()},
            "route_overrides":{str(key):patch.settings() for key,patch in body.routes.items()},
        }
        changed(channel)
        revision=channel.revision
        session.commit()
    notify(workspace,channel_id)
    return {"revision":revision}
