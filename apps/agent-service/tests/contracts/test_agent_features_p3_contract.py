"""P3 contracts against the installed AgentScope SDK."""

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from agentscope.app.storage._model._agent import AgentData
from agentscope.event import ModelCallEndEvent, ReplyStartEvent
from agentscope.middleware import ReMeMiddleware, ReplyBudgetControlMiddleware
from extensions.agent_features import (
    ObservedBudget,
    ScopedReMe,
    TeamPolicy,
    TurnObservability,
    memory_cards,
    memory_vault,
)


def test_agent_data_v2_and_legacy_react_config():
    chat = {
        "react_config": {"max_iters": 7},
        "invite_config": {"invitable": True, "invite_description": "Research"},
    }
    agent = AgentData.model_validate({"name": "P3", "chat_config": chat})
    assert agent.model_dump()["chat_config"]["invite_config"] == chat["invite_config"]
    assert agent.chat_config.react_config.max_iters == 7
    legacy = AgentData.model_validate({"name": "P3", **chat}).model_dump()
    assert legacy["chat_config"] == agent.model_dump()["chat_config"]
    assert "react_config" not in legacy
    with pytest.raises(ValidationError):
        AgentData(name="P3", chat_config={"invite_config": {"invitable": True}})


def test_team_policy_permissions_and_member_cap():
    async def check():
        storage = NS(
            get_session=AsyncMock(return_value=NS(team_id="team")),
            get_team=AsyncMock(return_value=NS(data=NS(members=["one"]))),
        )
        options = {
            "worker": False,
            "enabled": True,
            "max_members": 1,
            "mode": "bypass",
            "sandboxed": False,
            "observations": None,
        }
        root = TeamPolicy(storage, "owner", "root", **options)
        worker = TeamPolicy(
            storage, "owner", "root", **{**options, "worker": True, "sandboxed": True}
        )
        disabled = TeamPolicy(storage, "owner", "root", **{**options, "enabled": False})
        assert root.mode.value == worker.mode.value == "dont_ask"
        assert worker.denied("AgentCreate") and not worker.denied("TeamSay")
        assert disabled.denied("TeamSay")

        async def unexpected(**_kwargs):
            pytest.fail("An over-limit team operation reached the native tool")
            yield

        result = [
            item
            async for item in root.on_acting(
                None, {"tool_call": NS(name="AgentCreate")}, unexpected
            )
        ]
        assert len(result) == 1 and "limit reached" in result[0].content[0].text
        storage.get_session.assert_awaited_once_with("owner", "", "root")

    asyncio.run(check())


def test_reply_observability_reports_weighted_budget_and_native_wrap_up():
    async def check():
        observations = NS(publish=AsyncMock())
        budget = ObservedBudget(observations, token_budget=10, output_token_weight=2)
        assert isinstance(budget, ReplyBudgetControlMiddleware)
        agent = NS(
            name="agent",
            state=NS(
                reply_id="reply",
                middle_context={},
                context=[],
                reply_context=NS(structured_schema=None),
            ),
        )
        start = ReplyStartEvent(reply_id="reply", session_id="root", name=agent.name)
        usage = ModelCallEndEvent(reply_id="reply", input_tokens=4, output_tokens=4)

        async def model_events():
            yield start
            yield usage

        outer = TurnObservability(observations, budget=budget)
        assert [
            event
            async for event in outer.on_reply(
                agent, {}, lambda: budget.on_reply(agent, {}, model_events)
            )
        ] == [start, usage]
        observations.publish.assert_any_await(
            "budget",
            {
                "reply_id": "reply",
                "weighted_tokens": 12,
                "limit": 10,
                "status": "threshold",
            },
        )
        observations.publish.assert_any_await(
            "turn", {"reply_id": "reply", "status": "completed"}
        )

        async def reasoning(tool_choice):
            assert tool_choice.mode == "none"
            yield "final"

        assert [item async for item in budget.on_reasoning(agent, {}, reasoning)] == [
            "final"
        ]
        observations.publish.assert_any_await(
            "budget",
            {
                "reply_id": "reply",
                "weighted_tokens": 12,
                "limit": 10,
                "status": "wrapping_up",
            },
        )

    asyncio.run(check())


def test_reme_vault_scopes_and_searches_private_cards(tmp_path):
    scope = {
        "tenant_id": str(uuid4()),
        "workspace_id": str(uuid4()),
        "actor_user_id": str(uuid4()),
    }
    vault = memory_vault(tmp_path, NS(**scope))
    middleware = ScopedReMe(vault, None, {"mode": "agent_control", "top_k": 2}, None)
    assert isinstance(middleware, ReMeMiddleware)
    (vault / "daily").mkdir(parents=True)
    (vault / "daily" / "fact.md").write_text(
        "---\nname: fixture\n---\nBlue telescope\n", encoding="utf-8"
    )
    assert [card["text"] for card in memory_cards(vault, "TELESCOPE")] == [
        "Blue telescope"
    ]
    for field in scope:
        other = memory_vault(tmp_path, NS(**{**scope, field: str(uuid4())}))
        assert memory_cards(other) == []
