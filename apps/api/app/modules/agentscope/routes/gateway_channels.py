"""Signed long-lived channel callbacks. Redis proves live ownership, PG fences stale owners."""

import hashlib
import json
import os
from hmac import compare_digest
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from redis import Redis, RedisError
from redis.asyncio import Redis as AsyncRedis

from app.core.clock import get_datetime_utc
from app.modules.agentscope.application.channel_cards import click, matches
from app.modules.agentscope.application.channel_delivery import (
    ChannelChanged,
    ConversationBusy,
    accepted_duplicate,
    claim,
    execute_delivery,
)
from app.modules.agentscope.application.channel_service import (
    channel_row,
    channel_scope,
    route_rows,
    secrets_for_worker,
    shared_agent,
)
from app.modules.agentscope.domain.channel_contracts import (
    CardClick,
    ExternalId,
    NormalizedEvent,
)
from app.modules.agentscope.infrastructure.runtime.channel_client import (
    WorkerUnavailable,
)
from app.modules.agentscope.routes.channels import (
    GatewayModelClientDep,
    RuntimePortDep,
    domain_errors,
    execute,
)
from app.modules.agentscope.routes.rag_runtime import SignedContext, _workspace
from app.platform.web_api import SessionDep

router = APIRouter(prefix="/ai/internal", tags=["agentscope"], include_in_schema=False)


class Owner(BaseModel):
    model_config = ConfigDict(extra="forbid")
    channel_id: UUID
    revision: int = Field(ge=1)
    pod: str = Field(pattern="^[a-zA-Z0-9._-]{1,128}$")
    epoch: int = Field(ge=1, lt=2**63)


def fence(row, ws, owner, *, takeover=False):
    if (
        not row.enabled
        or row.transport_mode != "gateway"
        or row.created_by != ws.user_id
        or row.revision != owner.revision
    ):
        raise HTTPException(409, "渠道配置已变更")
    if (
        owner.epoch < row.lease_epoch
        or (owner.epoch == row.lease_epoch and row.lease_owner != owner.pod)
        or (not takeover and owner.epoch != row.lease_epoch)
    ):
        raise HTTPException(409, "监听租约已失效")
    key = f"synapse:{{{ws.tenant_id}:{ws.workspace_id}}}:im:gateway-lease:{row.id}"
    try:
        with Redis(
            host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
            port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
            db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
            password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
            socket_connect_timeout=2,
            socket_timeout=2,
            decode_responses=True,
        ) as client:
            if client.get(key) != f"{owner.pod}:{owner.epoch}":
                raise HTTPException(409, "监听租约已被接管")
    except RedisError:
        raise HTTPException(503, "无法核实监听租约") from None


@router.post("/channel-gateway/heartbeat")
def heartbeat(
    owner: Owner,
    ctx: SignedContext,
    session: SessionDep,
    x_synapse_lease_epoch: int = Header(),
):
    ws = _workspace(ctx)
    if x_synapse_lease_epoch != owner.epoch:
        raise HTTPException(409, "签名与租约不匹配")
    execute(session, ws, ctx.request_id)
    with domain_errors(ctx.request_id), channel_scope(session, ws):
        row = channel_row(session, owner.channel_id, lock=True)
        fence(row, ws, owner, takeover=True)
        row.lease_epoch = owner.epoch
        row.lease_owner = owner.pod
        row.heartbeat_at = get_datetime_utc()
        session.flush()
    session.commit()
    return {"revision": owner.revision, "epoch": owner.epoch}


class Snapshot(BaseModel):
    channel_id: UUID


def dedicated(token):
    secret = os.getenv("AGENTSCOPE_CHANNEL_INTERNAL_TOKEN", "")
    if len(secret) < 32 or not compare_digest(secret.encode(), token.encode()):
        raise HTTPException(403, "需要渠道专用身份")


@router.post("/channel-gateway/snapshot")
def snapshot(
    body: Snapshot,
    ctx: SignedContext,
    session: SessionDep,
    x_channel_token: str = Header(),
):
    dedicated(x_channel_token)
    ws = _workspace(ctx)
    execute(session, ws, ctx.request_id)
    with domain_errors(ctx.request_id), channel_scope(session, ws):
        row = channel_row(session, body.channel_id)
        if (
            row.transport_mode != "gateway"
            or not row.enabled
            or row.created_by != ws.user_id
        ):
            raise HTTPException(403, "渠道不可用")
        routes = sorted(
            (r for r in session.exec(route_rows(session, row.id)) if r.enabled),
            key=lambda r: (r.priority, r.created_at, r.id),
        )
        config = {**row.config_json, "default_agent_id": str(row.default_agent_id)}
        config["rules"] = [
            r.model_dump(
                mode="json",
                include={
                    "id",
                    "agent_id",
                    "external_chat_id",
                    "external_sender_id",
                    "external_guild_id",
                    "keyword_prefix",
                },
            )
            for r in routes
        ]
        from ..application.pack_policy import inbound_defaults

        config["agents"] = {
            str(aid): inbound_defaults(session, ws, shared_agent(session, aid))
            for aid in {row.default_agent_id, *(r.agent_id for r in routes)}
        }
        return {
            "revision": row.revision,
            "floor": row.lease_epoch,
            "platform": row.platform,
            "config": config,
            "credentials": {
                k: v.get_secret_value() for k, v in secrets_for_worker(row).items()
            },
        }


class Incoming(Owner):
    event: NormalizedEvent
    batch_ids: list[ExternalId] | None = Field(
        default=None, min_length=1, max_length=20
    )


def verify_batch(body):
    ids = body.batch_ids
    if ids is None:
        if body.event.message_id.startswith("wf1-"):
            raise HTTPException(422, "Missing batch membership")
        return
    e = body.event
    fields = [
        str(body.channel_id),
        ids,
        e.chat_id,
        e.sender_id,
        e.thread_id or "",
        e.group,
        e.mentioned,
        e.text,
    ]
    key = (
        "wf1-"
        + hashlib.sha256(
            json.dumps(fields, ensure_ascii=False, separators=(",", ":")).encode()
        ).hexdigest()
    )
    if len(set(ids)) != len(ids) or key != e.message_id:
        raise HTTPException(422, "Invalid batch identity")


class Action(Owner):
    action: CardClick


def authorize(session, ctx, body, token, epoch):
    dedicated(token)
    ws = _workspace(ctx)
    execute(session, ws, ctx.request_id)
    with domain_errors(ctx.request_id), channel_scope(session, ws):
        row = channel_row(session, body.channel_id, lock=True)
        fence(row, ws, body)
        if epoch != body.epoch:
            raise HTTPException(409, "渠道租约不匹配")
        if isinstance(body, Incoming):
            e = body.event
            if e.group:
                if (
                    e.chat_id not in row.config_json.get("allowed_groups", [])
                    or not e.mentioned
                ):
                    raise HTTPException(403, "群会话不可用")
            elif e.chat_id != e.sender_id or not matches(
                secrets_for_worker(row), e.sender_id, row.platform
            ):
                raise HTTPException(403, "会话不可用")
    return ws


class GatewayOffline(WorkerUnavailable):
    """The lease check rejected the envelope before Redis accepted it."""


class Outbox:
    def __init__(self, owner):
        self.owner = owner

    async def send(self, ws, chat, kind, payload, *, delivery_id=None):

        prefix = f"synapse:{{{ws.tenant_id}:{ws.workspace_id}}}:im:"
        cid = str(self.owner.channel_id)
        eid = delivery_id or uuid4().hex
        raw = json.dumps(
            {
                "envelope_id": eid,
                "tenant_id": str(ws.tenant_id),
                "workspace_id": str(ws.workspace_id),
                "channel_id": cid,
                "revision": self.owner.revision,
                "kind": kind,
                "chat_id": chat,
                "payload": payload,
                "reliable": True,
                "created_at": get_datetime_utc().isoformat(),
            }
        )
        async with AsyncRedis(
            host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
            port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
            db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
            password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
            socket_timeout=24,
            socket_connect_timeout=2,
            decode_responses=True,
        ) as client:
            ok = await client.eval(
                """if redis.call('GET',KEYS[1])~=ARGV[1] then return -1 end
            if not redis.call('SET',KEYS[4],'1','NX','EX',604800) then return 0 end
            redis.call('HSET',KEYS[2],ARGV[2],ARGV[3])
            return redis.call('RPUSH',KEYS[3],ARGV[3])""",
                4,
                prefix + "gateway-lease:" + cid,
                prefix + "outbound-log:" + cid,
                prefix + "outbound:" + cid,
                prefix + "published:" + cid + ":" + eid,
                f"{self.owner.pod}:{self.owner.epoch}",
                eid,
                raw,
            )
            if ok == -1:
                raise GatewayOffline
            if not ok:
                raise WorkerUnavailable
            result = await client.blpop(
                prefix + "receipt:" + cid + ":" + eid, timeout=18
            )
            if not result or not result[1]:
                raise WorkerUnavailable
            return result[1]

    async def deliver(
        self,
        workspace,
        request_id,
        channel_id,
        platform,
        secrets,
        event,
        reply,
        *,
        revision,
        view,
    ):
        return await self.send(
            workspace,
            event.chat_id,
            "card" if view else "text",
            {"group": event.group, "view": view, "text": reply},
        )


@router.post("/channel-gateway/inbound")
def inbound(
    body: Incoming,
    ctx: SignedContext,
    session: SessionDep,
    background: BackgroundTasks,
    runtime: RuntimePortDep,
    gateway: GatewayModelClientDep,
    x_channel_token: str = Header(),
    x_synapse_lease_epoch: int = Header(),
):
    ws = authorize(session, ctx, body, x_channel_token, x_synapse_lease_epoch)
    verify_batch(body)
    bind = session.get_bind()
    try:
        pending = claim(session, ws, body.channel_id, body.revision, body.event)
    except ChannelChanged, ConversationBusy:
        raise HTTPException(409, "会话忙或配置已变化") from None
    if pending:
        background.add_task(
            execute_delivery,
            bind,
            ws,
            pending,
            body.event,
            runtime,
            gateway,
            Outbox(body),
            ctx.request_id,
        )
    result = {"accepted": bool(pending)}
    if body.batch_ids:
        event_id = (
            pending.event_id
            if pending
            else accepted_duplicate(session, ws, body.channel_id, body.event)
        )
        if event_id:
            result["receipt"] = {
                "event_id": str(event_id),
                "message_id": body.event.message_id,
                "state": "accepted" if pending else "duplicate",
            }
    return result


@router.post("/channel-gateway/action")
async def action(
    body: Action,
    background: BackgroundTasks,
    ctx: SignedContext,
    session: SessionDep,
    x_channel_token: str = Header(),
    x_synapse_lease_epoch: int = Header(),
):
    ws = authorize(session, ctx, body, x_channel_token, x_synapse_lease_epoch)
    state = await click(
        session, ws, body.channel_id, body.revision, body.action, ctx.request_id
    )
    if body.action.action != "submit":
        from ..application.card_outbox import drain

        background.add_task(drain, session.get_bind(), ws)
    return {"state": state["state"]}


class GroupRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    channel_id: UUID
    revision: int = Field(ge=1)
    group_key: str = Field(min_length=1, max_length=200)
    group_id: str = Field(default="", max_length=200)
    group_name: str = Field(default="", max_length=128)
    member_ids: list[ExternalId] = Field(default_factory=list, max_length=200)
    idempotency_key: str = Field(default="", max_length=128)


def group_key(prefix, cid, kind, key):
    return (
        prefix
        + "group-op:"
        + kind
        + ":"
        + hashlib.sha256(
            json.dumps([cid, key], separators=(",", ":")).encode()
        ).hexdigest()
    )


async def groups(body, ctx, session, token, kind):
    dedicated(token)
    ws = _workspace(ctx)
    execute(session, ws, ctx.request_id)
    with domain_errors(ctx.request_id), channel_scope(session, ws):
        row = channel_row(session, body.channel_id, lock=True)
        if (
            row.transport_mode != "gateway"
            or not row.config_json.get("group_ops")
            or not row.lease_epoch
        ):
            raise HTTPException(403, "渠道未授权群操作")
        owner = Owner(
            channel_id=row.id,
            revision=body.revision,
            pod=row.lease_owner,
            epoch=row.lease_epoch,
        )
        fence(row, ws, owner)
        allowed = row.config_json.get("allowed_groups", [])
    session.commit()
    prefix = f"synapse:{{{ws.tenant_id}:{ws.workspace_id}}}:im:"
    cid = str(body.channel_id)
    async with AsyncRedis(
        host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
        port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
        db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
        password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
        decode_responses=True,
        socket_timeout=3,
    ) as redis:
        mapped = await redis.get(group_key(prefix, cid, "map", body.group_key))
        gid = body.group_id or mapped or ""
        if gid and gid != mapped and gid not in allowed:
            raise HTTPException(403, "群不属于当前渠道")
        if kind == "group_dissolve":
            if not gid:
                raise HTTPException(422, "缺少群标识")
            key = "dissolve:" + (body.idempotency_key or gid)
        elif gid:
            key = "reuse:" + (body.idempotency_key or body.group_key)
        else:
            if not body.group_name:
                raise HTTPException(422, "缺少群名称")
            key = "create:" + body.group_key
        nonce = uuid4().hex
        result = await redis.eval(
            """if not redis.call('SET',KEYS[1],ARGV[1],'NX','EX',300) then return 0 end
        local cached=redis.call('GET',KEYS[2])
        if cached then redis.call('DEL',KEYS[1]) return cached end
        return 1""",
            2,
            group_key(prefix, cid, "lock", key),
            group_key(prefix, cid, "result", key),
            nonce,
        )
        if result == 0:
            raise HTTPException(409, "操作正在进行，请稍后查询")
        if result != 1:
            return json.loads(result)
    payload = {
        "nonce": nonce,
        "key": key,
        "group_key": body.group_key,
        "group_id": gid,
        "name": body.group_name,
        "members": list(dict.fromkeys(body.member_ids)),
    }
    try:
        return json.loads(await Outbox(owner).send(ws, gid, kind, payload))
    except WorkerUnavailable, RedisError:
        raise HTTPException(502, "群操作结果待核实，请勿重复执行") from None


@router.post("/im/groups/ensure")
async def ensure(
    body: GroupRequest,
    ctx: SignedContext,
    session: SessionDep,
    x_channel_token: str = Header(),
):
    return await groups(body, ctx, session, x_channel_token, "group_ensure")


@router.post("/im/groups/dissolve")
async def dissolve(
    body: GroupRequest,
    ctx: SignedContext,
    session: SessionDep,
    x_channel_token: str = Header(),
):
    return await groups(body, ctx, session, x_channel_token, "group_dissolve")
