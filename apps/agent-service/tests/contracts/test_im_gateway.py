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


def test_channel_worker_imports_with_python_312_annotations():
    import channel_worker

    assert channel_worker.Deliver.model_fields["mode"].default == "reply"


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
        assert await b.group_operation("same", op) == {"group": "demo"}
        assert await b.reserve_group("race", "worker") == 1
        await r.set(
            b.group_key("result", "race"), json.dumps({"group": "winner"}), ex=600
        )
        assert await b.group_operation("race", op, nonce="worker") == {
            "group": "winner"
        }
        assert not await r.exists(b.group_key("lock", "race"))
        assert await b.reserve_group("cas", "old") == 1
        await r.set(b.group_key("lock", "cas"), "new", ex=300)
        with pytest.raises(RuntimeError):
            await b.group_operation("cas", op, nonce="old")
        assert await r.get(b.group_key("lock", "cas")) == b"new"
        assert op.await_count == 1
        create = AsyncMock(return_value={"groupId": "g"})
        await b.group_operation("new", create, map_key="stable")
        assert await r.get(b.group_key("map", "stable")) == b"g"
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
        retry = event.model_copy(update={"envelope_id": "before"})
        unknown = event.model_copy(update={"envelope_id": "after"})
        assert await b.enqueue(retry) and await b.pop() == retry
        assert await b.enqueue(unknown) and await b.pop() == unknown
        assert await b.begin_send(unknown)
        assert not await b.ack(unknown, retry=True)
        assert await b.release() and await a.acquire()
        await a.recover()
        await a.recover()
        assert await a.pop() == retry and not await a.pop()
        assert await r.exists(a.log + ":unknown:after")
        assert not await b.settle(unknown, "late")
        assert await a.begin_send(retry) and await a.settle(retry, "message")
        assert not await a.settle(retry, "duplicate")
        assert not await r.hlen(a.log)
        assert await a.release()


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
        assert json.loads(json.loads(await r.lindex(key, 0))[2]) == {"label": "ok"}
        for _ in range(pipeline.config.readonly_retention.ttl_turns):
            assert await pipeline.recall(dm, token) == [{"label": "ok"}]
        assert not await pipeline.recall(dm, token)
        await pipeline.retain(dm, token, "lookup", {"label": "older"})
        for _ in range(pipeline.config.readonly_retention.ttl_turns - 1):
            await pipeline.recall(dm, token)
        await pipeline.retain(dm, token, "lookup", {"label": "newer"})
        assert len(await pipeline.recall(dm, token)) == 2
        assert await pipeline.recall(dm, token) == [{"label": "newer"}]
        assert not await pipeline.recall(
            dm.model_copy(update={"sender_id": "other"}), token
        )
        assert not await pipeline.recall(dm, "other")
        from plugins.pipeline import effective_pipeline

        flags = {
            "default_agent_id": "a",
            "agents": {
                "a": {
                    "inbound_batch": {"window_ms": 10},
                    "readonly_retention": {"enabled": True, "ttl_turns": 3},
                }
            },
            "pipeline": {
                "inbound_batch": {"window_ms": 20},
                "readonly_retention": {"ttl_turns": 5},
            },
            "rules": [{"id": "r", "external_sender_id": dm.sender_id, "agent_id": "a"}],
            "route_overrides": {
                "r": {
                    "inbound_batch": {"window_ms": 30},
                    "readonly_retention": {"enabled": False},
                }
            },
        }
        cfg, part = effective_pipeline(flags, dm)
        assert (
            cfg.inbound_batch.window_ms == 30
            and part == "r"
            and not cfg.readonly_retention.enabled
        )
        cfg, part = effective_pipeline(
            flags, dm.model_copy(update={"sender_id": "different"})
        )
        assert (
            cfg.inbound_batch.window_ms == 20
            and part == "a"
            and cfg.readonly_retention.ttl_turns == 3
        )
        del flags["pipeline"]
        assert (
            effective_pipeline(flags, dm.model_copy(update={"sender_id": "different"}))[
                0
            ].inbound_batch.window_ms
            == 10
        )
        await pipeline.ingress(
            event.model_copy(update={"kind": "card_action"}),
            dispatch,
            card,
            unsupported,
        )
        assert card.await_count == 1 and not dispatch.await_count


def test_batch_acceptance_requires_matching_admission():
    from plugins.pipeline import confirmed

    key = "wf1-" + ("a" * 64)
    receipt = {"message_id": key, "event_id": str(uuid4()), "state": "duplicate"}
    assert confirmed({"accepted": False, "receipt": receipt}, key)
    assert confirmed(
        {"accepted": True, "receipt": {**receipt, "state": "accepted"}}, key
    )
    for bad in (
        None,
        False,
        True,
        {},
        {"accepted": False},
        {"accepted": True, "receipt": receipt},
        {"accepted": False, "receipt": {**receipt, "message_id": "other"}},
        {"accepted": False, "receipt": {**receipt, "event_id": None}},
        {"accepted": False, "receipt": {**receipt, "state": "ignored"}},
    ):
        assert not confirmed(bad, key)
