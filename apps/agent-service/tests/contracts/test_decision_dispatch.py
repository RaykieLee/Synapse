"""Real AgentScope event loop with simulated structured model and scoped tools."""

from unittest.mock import AsyncMock

import pytest
from agentscope.credential import OpenAICredential
from agentscope.message import UserMsg
from agentscope.model import OpenAIChatModel, StructuredResponse

from extensions.agent_features import EXECUTION_TOKEN_PREFIX, GatewayModelOnly
from plugins.harness.engine import DispatchMiddleware, SynapseDispatchAgent


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("decision", "expected"),
    [
        ({"kind": "reply", "text": "ok", "status_query": False}, "ok"),
        ({"kind": "confirm"}, "计划卡"),
        (
            {
                "kind": "prepare",
                "prepare_action_type": "add",
                "prepare_params": {"title": "draft"},
            },
            "尚未执行",
        ),
    ],
)
async def test_real_native_reply_with_simulated_model(decision, expected):
    url = "http://127.0.0.1:59999/v1"
    model = OpenAIChatModel(
        credential=OpenAICredential(
            api_key=EXECUTION_TOKEN_PREFIX + "fixture", base_url=url
        ),
        model="fixture",
        stream=False,
    )
    model.generate_structured_output = AsyncMock(
        return_value=StructuredResponse(content={"decision": decision})
    )
    hook = DispatchMiddleware(None, "s", url, None)
    hook.invoke = AsyncMock(
        side_effect=[
            {
                "prepare_actions": [
                    {
                        "action_type": "add",
                        "input_schema": {"type": "object"},
                        "wrapper_schema": {"type": "object"},
                    }
                ]
            },
            {},
        ]
    )
    agent = SynapseDispatchAgent(
        name="demo",
        system_prompt="fixture",
        model=model,
        middlewares=[GatewayModelOnly(url), hook],
    )
    events = [
        e
        async for e in agent.reply_stream(UserMsg("user", "test"), yield_final_msg=True)
    ]
    assert events[0].type == "REPLY_START"
    assert events[-2].type == "REPLY_END"
    assert expected in events[-1].get_text_content()
    assert hook.invoke.await_count == (2 if decision["kind"] == "prepare" else 1)
    assert all(call.args[0] != "execute" for call in hook.invoke.await_args_list)


@pytest.mark.asyncio
async def test_budget_and_fanout():
    from plugins.harness.decision import DecisionCapabilities, WorkflowDecision
    from plugins.harness.engine import DecisionEngine, workflow

    model = AsyncMock()
    model.generate_structured_output.side_effect = [
        StructuredResponse(
            content={
                "decision": {
                    "kind": "direct",
                    "direct_tool_name": "mark",
                    "direct_arguments": {"n": i},
                }
            }
        )
        for i in range(3)
    ]
    invoke = AsyncMock(
        side_effect=[
            {
                "direct_actions": [
                    {"tool_name": "mark", "input_schema": {"type": "object"}}
                ]
            },
            {"action_result": "success"},
            {"action_result": "success"},
        ]
    )
    reply, _ = await DecisionEngine().decide(model, [], invoke, {})
    assert "超限" in reply and invoke.await_count == 3
    caps = DecisionCapabilities(
        composition_rules=[
            {
                "rule_id": "batch",
                "composition": "dependent",
                "fan_out": True,
                "query_step": {"output": "rows"},
            }
        ]
    )
    decision = WorkflowDecision(
        rule_id="batch",
        composition="dependent",
        steps=[
            {"kind": "readonly", "id": "q", "tool_name": "list"},
            {
                "id": "p",
                "kind": "prepare",
                "action_type": "edit",
                "bindings": {"codes": {"from_step": "q", "output": "rows"}},
            },
        ],
    )
    invoke = AsyncMock(
        side_effect=[
            {
                "payload": {
                    "rows": [{"code": 1, "label": "A"}, {"code": 2, "label": "B"}]
                }
            },
            {},
        ]
    )
    await workflow(
        decision,
        caps,
        invoke,
        {"id_field": "code", "title_field": "label", "batch_id_field": "codes"},
    )
    assert invoke.await_args.args[2]["actions"] == [
        {"name": "edit", "arguments": {"codes": [i]}, "targets": [name]}
        for i, name in [(1, "A"), (2, "B")]
    ]


@pytest.mark.asyncio
async def test_notification_arrives_in_active_native_turn():
    from plugins.silent import SilentContextMiddleware

    url = "http://127.0.0.1:59999/v1"
    model = OpenAIChatModel(
        credential=OpenAICredential(
            api_key=EXECUTION_TOKEN_PREFIX + "fixture", base_url=url
        ),
        model="fixture",
        stream=False,
    )
    queue = []
    observed = []

    async def generate(**kwargs):
        observed.append(
            any("quiet-item" in m.get_text_content() for m in kwargs["messages"])
        )
        if len(observed) == 1:
            queue.append("quiet-item")
        return StructuredResponse(
            content={
                "decision": {"kind": "reply", "text": "done", "status_query": False}
            }
        )

    async def drain():
        data = list(queue)
        queue.clear()
        return data

    model.generate_structured_output = generate
    silent = SilentContextMiddleware(None, "s")
    silent.drain = drain
    hook = DispatchMiddleware(None, "s", url, None)
    hook.invoke = AsyncMock(return_value={})
    agent = SynapseDispatchAgent(
        name="demo",
        system_prompt="fixture",
        model=model,
        middlewares=[GatewayModelOnly(url), silent, hook],
    )
    for i in range(3):
        events = [
            e
            async for e in agent.reply_stream(
                UserMsg("user", "hello"), yield_final_msg=True
            )
        ]
        assert len(observed) == i + 1 and events[-1].get_text_content() == "done"
    assert observed == [False, True, False]
