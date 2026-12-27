import asyncio
import json
import os
from datetime import UTC, datetime
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from pydantic import SecretStr
from redis.asyncio import Redis

from extensions import im_platforms
from plugins.channels import OutboundEnvelope, ScopedChannelRef
from plugins.gateway import GatewayLease, GatewayRunner
from plugins.webhook import WEBHOOKS


def test_webhook():
    plugin = WEBHOOKS["feishu"]
    credentials = {"verification_token": SecretStr("token")}
    raw = json.dumps(
        {"type": "url_verification", "challenge": "hello", "token": "token"}
    ).encode()
    result = plugin.verify_webhook(raw, {}, credentials, {})
    assert result.kind == "challenge" and result.acknowledgement == {
        "challenge": "hello"
    }
    with pytest.raises(im_platforms.Rejected):
        plugin.verify_webhook(raw, {}, {"verification_token": SecretStr("invalid")}, {})


@pytest.mark.asyncio
@pytest.mark.skipif(
    not os.getenv("SYNAPSE_TEST_REDIS"), reason="isolated Redis required"
)
async def test_redis_takeover():
    ref = ScopedChannelRef(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        channel_id=uuid4(),
        platform="fixture",
        plugin_id="fixture",
        plugin_version="1",
        revision=1,
        authority_user_id=uuid4(),
    )
    async with Redis.from_url(os.environ["SYNAPSE_TEST_REDIS"]) as r:
        a, b = [GatewayLease(r, ref, p) for p in ("a", "b")]
        assert await a.acquire(5) and a.epoch == 6
        assert not await b.acquire()
        event = OutboundEnvelope(
            envelope_id="abc",
            tenant_id=ref.tenant_id,
            workspace_id=ref.workspace_id,
            channel_id=ref.channel_id,
            revision=1,
            kind="text",
            created_at=datetime.now(UTC),
            reliable=True,
        )
        assert await a.enqueue(event) and not await b.enqueue(event)
        assert await a.pop() == event
        assert await a.ack(event, retry=True)
        await r.pexpire(a.key, 1)
        await asyncio.sleep(0.03)
        assert await b.acquire() and b.epoch == 7
        assert not await a.renew() and not await a.release()
        assert await b.pop() == event
        assert not await a.ack(event)
        assert await b.ack(event) and not await b.pop()
        op = AsyncMock(return_value={"group": "demo"})
        await asyncio.gather(*(b.group_operation("same", op) for _ in range(8)))
        assert op.await_count == 1
        runner = GatewayRunner(b, b"fixture-" * 8)
        raw = runner.signer.sign(
            {
                k: str(getattr(ref, k))
                for k in ("tenant_id", "workspace_id", "channel_id")
            }
        )
        runner.notify(raw)
        assert runner.refresh.is_set()
        runner.refresh.clear()
        runner.notify(raw)
        assert not runner.refresh.is_set()
        assert await b.release()


@pytest.mark.asyncio
@pytest.mark.skipif(
    not os.getenv("SYNAPSE_TEST_REDIS"), reason="isolated Redis required"
)
async def test_preprocessing():
    from plugins.channels import (
        AttachmentDescriptor,
        InboundPipelineConfig,
        NormalizedInboundEvent,
    )
    from plugins.pipeline import InboundPipeline

    ref = ScopedChannelRef(
        tenant_id=uuid4(),
        workspace_id=uuid4(),
        channel_id=uuid4(),
        platform="fixture",
        plugin_id="fixture",
        plugin_version="1",
        revision=1,
        authority_user_id=uuid4(),
    )
    config = InboundPipelineConfig(
        group_observe={"enabled": True, "inject_mode": "incremental"},
        session_pointer={"enabled": True},
        inbound_batch={"window_ms": 50},
        readonly_retention={"enabled": True},
    )
    async with Redis.from_url(os.environ["SYNAPSE_TEST_REDIS"]) as r:
        pipeline = InboundPipeline(r, ref, config)
        event = NormalizedInboundEvent(
            kind="message",
            message_id="a",
            chat_id="group",
            sender_id="alice",
            text="hello",
            is_group=True,
            mention_all=True,
            mentioned=True,
        )
        dispatch, card, unsupported = AsyncMock(), AsyncMock(), AsyncMock()
        await asyncio.gather(
            *(pipeline.ingress(event, dispatch, card, unsupported) for _ in range(10))
        )
        assert dispatch.await_count == 0
        contexts = await asyncio.gather(*(pipeline.context(event) for _ in range(4)))
        assert "".join(contexts).count("hello") == 1
        dm = event.model_copy(
            update={"is_group": False, "mention_all": False, "text": "/new"}
        )
        token = await pipeline.pointer(dm)
        dm.text = "next"
        assert token and await pipeline.pointer(dm) == token
        groups = await asyncio.gather(
            *(
                pipeline.batch(dm.model_copy(update={"text": str(i)}), token)
                for i in range(6)
            )
        )
        assert sorted(len(x.text.splitlines()) for group in groups for x in group) == [
            1,
            5,
        ]
        dm.attachments = [
            AttachmentDescriptor(
                file_name="note", bucket="private", object_key="hidden"
            )
        ]
        masked = await pipeline.alias(dm, token)
        assert "hidden" not in masked.model_dump_json() and "#1" in masked.text
        assert (await pipeline.translate(dm, token, "#1", {"bucket": "b", "key": "k"}))[
            "k"
        ] == "hidden"
        with pytest.raises(ValueError):
            await pipeline.translate(
                dm.model_copy(update={"sender_id": "bob"}),
                token,
                "#1",
                {"bucket": "b", "key": "k"},
            )
        await pipeline.retain(dm, token, "lookup", {"token": "hidden", "label": "ok"})
        key = pipeline.prefix + "readonly:" + pipeline.scope(dm) + ":" + token
        assert json.loads(await r.lindex(key, 0)) == {"label": "ok"}
        await pipeline.ingress(
            event.model_copy(update={"kind": "card_action"}),
            dispatch,
            card,
            unsupported,
        )
        assert card.await_count == 1 and not dispatch.await_count
