import asyncio
import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from redis.asyncio import Redis

from plugins.channels import InboundPipelineConfig, NormalizedInboundEvent
from plugins.harness import engine
from plugins.pipeline import InboundPipeline


@pytest.mark.asyncio
async def test_pin_on_every_call(monkeypatch):
    sent = []

    async def call(ctx, route, body, **kwargs):
        sent.append(body)
        return SimpleNamespace(
            is_success=True, json=lambda: {"_lease": "proof"} if len(sent) == 1 else {}
        )

    monkeypatch.setattr(engine, "call_synapse", call)
    hook = engine.DispatchMiddleware(None, "session", "", None, "binding")
    hook.pin = {
        "binding_id": "binding",
        "revision": 1,
        "version_id": "v1",
        "sha256": "a" * 64,
    }
    result = await hook.invoke("discover")
    await hook.invoke("readonly", "lookup")
    assert "_lease" not in result
    assert sent[0]["pin"] == sent[1]["pin"] == hook.pin
    assert sent[1]["lease"] == "proof"


def test_skill_body_defaults_and_separation():
    domain = SimpleNamespace(
        disclosure={},
        recommended_agent_defaults={
            "retain_readonly_results": False,
            "prepare_action_domains": ["x"],
        },
    )
    plugin = SimpleNamespace(
        manifest=SimpleNamespace(domain_pack=domain),
        knowledge={
            "skills/a/SKILL.md": "first",
            "skills/a/composer_knowledge.md": "private",
        },
    )
    one = engine.decision_pack(plugin)
    plugin.knowledge["skills/a/SKILL.md"] = "second"
    two = engine.decision_pack(plugin)
    assert "first" in str(one) and "second" in str(two) and "private" not in str(one)
    assert one["defaults"] == domain.recommended_agent_defaults
    assert engine.composer_knowledge(plugin) == "private"
    plugin.knowledge.pop("skills/a/composer_knowledge.md")
    assert engine.composer_knowledge(plugin) == ""


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv("SYNAPSE_TEST_REDIS"), reason="isolated Redis")
async def test_first_receiver_exit():
    ref = SimpleNamespace(
        tenant_id=uuid4(), workspace_id=uuid4(), channel_id=uuid4(), revision=1
    )
    cfg = InboundPipelineConfig(inbound_batch={"window_ms": 200})
    async with Redis.from_url(os.environ["SYNAPSE_TEST_REDIS"]) as r:
        pipeline = InboundPipeline(r, ref, cfg, "partition")
        ev = NormalizedInboundEvent(
            kind="message", message_id="first", chat_id="dm", sender_id="a", text="one"
        )
        first = asyncio.create_task(pipeline.batch(ev, "t"))
        await asyncio.sleep(0.06)
        first.cancel()
        await asyncio.gather(first, return_exceptions=True)
        second = ev.model_copy(update={"message_id": "second", "text": "two"})
        rows = await asyncio.gather(
            pipeline.batch(second, "t"), pipeline.batch(second, "t")
        )
        assert [x.text.splitlines() for group in rows for x in group] == [
            ["one", "two"]
        ]
