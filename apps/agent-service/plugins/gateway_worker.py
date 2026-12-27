"""One scoped gateway listener candidate per process. No database access."""

import asyncio
import hashlib
import logging
import os
import time
from datetime import UTC, datetime
from uuid import UUID, uuid4

from redis.asyncio import Redis

from plugins.channels import InboundPipelineConfig, OutboundEnvelope, ScopedChannelRef
from plugins.gateway import GatewayLease, GatewayRunner, heartbeat
from security.internal import call_synapse
from security.signature import SynapseRequestContext

log = logging.getLogger(__name__)


def context(ref):
    t, w, u = map(str, (ref.tenant_id, ref.workspace_id, ref.authority_user_id))
    return SynapseRequestContext(
        runtime_owner_id=hashlib.sha256(f"{t}:{w}:{u}".encode()).hexdigest(),
        tenant_id=t,
        workspace_id=w,
        actor_user_id=u,
        workspace_owner_id=hashlib.sha256(f"workspace:{t}:{w}".encode()).hexdigest(),
        request_id=uuid4().hex,
        timestamp=int(time.time()),
    )


class Host:
    def __init__(self, lease, data, plugin):
        self.lease = lease
        self.credentials = dict(
            plugin.credentials_schema.model_validate(data["credentials"])
        )
        self.flags = data["config"]
        self.pipeline_config = InboundPipelineConfig.model_validate(
            self.flags.get("pipeline", {})
        )

    async def callback(self, path, **body):
        ref = self.lease.ref
        result = await call_synapse(
            context(ref),
            path,
            {
                "channel_id": str(ref.channel_id),
                "epoch": self.lease.epoch,
                "revision": ref.revision,
                "pod": self.lease.pod,
                **body,
            },
            submodule="channel-gateway",
        )
        result.raise_for_status()
        return result.json()

    async def dispatch(self, event, token, history):
        data = event.model_dump(
            include={
                "sender_id",
                "message_id",
                "chat_id",
                "mentioned",
                "thread_id",
                "text",
            }
        )
        data["group"] = event.is_group
        if token:
            data["thread_id"] = token
        if history:
            data["background"] = history[:8000]
        data["turn_ref"] = event.metadata.get("turn_ref")
        members = event.metadata.get("batch_ids")
        return await self.callback(
            "inbound", event=data, **({"batch_ids": members} if members else {})
        )

    async def enqueue(self, uid, chat, kind, payload):
        ref = self.lease.ref
        await self.lease.enqueue(
            OutboundEnvelope(
                envelope_id=hashlib.sha256(uid.encode()).hexdigest(),
                tenant_id=ref.tenant_id,
                workspace_id=ref.workspace_id,
                channel_id=ref.channel_id,
                revision=ref.revision,
                kind=kind,
                chat_id=chat,
                payload=payload,
                reliable=True,
                created_at=datetime.now(UTC),
            )
        )

    async def unsupported(self, event):
        if not event.is_group:
            await self.enqueue(
                event.message_id,
                event.chat_id,
                "text",
                {"text": "暂不支持此媒体，请发送文字。"},
            )

    async def dispatch_card_action(self, action):
        if (
            action.action not in ("confirm", "cancel", "submit")
            or action.button_id != action.action
        ):
            return
        result = await self.callback(
            "action",
            action={
                "sender": action.sender_id,
                "chat": action.chat_id,
                "message": action.card_message_id,
                "event_id": action.event_message_id,
                "action": action.action,
                "inputs": action.inputs,
                "version": action.v,
            },
        )
        if action.action != "submit":
            return  # The API owns the durable fan-out for every plan binding.
        title = {
            "succeeded": "已执行",
            "failed": "执行失败",
            "unknown": "结果待核实，请勿重试",
            "cancelled": "已取消",
            "awaiting_confirmation": "下一步待确认",
        }.get(result["state"], "请在原会话查看状态")
        await self.enqueue(
            action.event_message_id,
            action.chat_id,
            "card_update",
            {
                "message_id": action.card_message_id,
                "view": {
                    "planId": action.card_message_id,
                    "state": "done",
                    "title": title,
                    "expireAt": 0,
                    "owner": {},
                },
            },
        )

    async def receipt(self, item, value):
        if not await self.lease.settle(item, value):
            raise RuntimeError("stale delivery receipt")
        if value and item.kind == "text":
            from .notice_receipts import remember

            await remember(item)

    async def report(self, item, receipt):
        await self.receipt(item, receipt.external_message_id or "")

    async def unknown(self, item):
        await self.receipt(item, "")


async def watch(runner):
    async with runner.lease.redis.pubsub() as bus:
        await bus.subscribe("synapse:cfg:broadcast")
        async for message in bus.listen():
            if message["type"] == "message":
                runner.notify(message["data"])


async def serve(redis, ref, pod, plugin):
    response = await call_synapse(
        context(ref),
        "snapshot",
        {"channel_id": str(ref.channel_id)},
        submodule="channel-gateway",
    )
    response.raise_for_status()
    data = response.json()
    if (
        data["platform"] != ref.platform
        or plugin.platform != ref.platform
        or plugin.plugin_id != ref.plugin_id
    ):
        raise ValueError("gateway plugin identity mismatch")
    lease = GatewayLease(
        redis, ref.model_copy(update={"revision": data["revision"]}), pod
    )
    runner = GatewayRunner(
        lease, os.environ["AGENTSCOPE_CHANNEL_INTERNAL_TOKEN"].encode()
    )
    listener = asyncio.create_task(watch(runner))
    try:
        return await runner.run(
            plugin,
            Host(lease, data, plugin),
            lambda current: heartbeat(context(current.ref), current),
            data["floor"],
        )
    finally:
        listener.cancel()
        await asyncio.gather(listener, return_exceptions=True)


async def main(factory):
    if os.environ.get("AGENTSCOPE_ROLE") != "channel-gateway":
        raise RuntimeError("dedicated channel-gateway role required")
    ref = ScopedChannelRef(
        **{
            key: UUID(os.environ["GATEWAY_" + key.upper()])
            for key in ("tenant_id", "workspace_id", "channel_id", "authority_user_id")
        },
        platform=factory.platform,
        plugin_id=factory.plugin_id,
        plugin_version="1",
        revision=1,
    )
    pod = uuid4().hex
    async with Redis(
        host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
        port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
        db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
        password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
        socket_connect_timeout=3,
    ) as redis:
        delay = 1
        while True:
            try:
                await serve(redis, ref, pod, factory())
                delay = 1
            except Exception as exc:
                log.warning("gateway unavailable: %s", type(exc).__name__)
                delay = min(delay * 2, 30)
            await asyncio.sleep(delay)
