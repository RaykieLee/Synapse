"""Signed long-lived channel callbacks. Redis proves live ownership, PG fences stale owners."""

import os
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from redis import Redis, RedisError

from app.core.clock import get_datetime_utc
from app.modules.agentscope.application.channel_service import (
    channel_row,
    channel_scope,
)
from app.modules.agentscope.routes.channels import domain_errors, execute
from app.modules.agentscope.routes.rag_runtime import SignedContext, _workspace
from app.platform.web_api import SessionDep

router = APIRouter(
    prefix="/ai/internal/channel-gateway", tags=["agentscope"], include_in_schema=False
)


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


@router.post("/heartbeat")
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
