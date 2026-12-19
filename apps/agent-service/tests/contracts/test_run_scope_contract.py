"""Native continuation binding uses only the parked call and its saved rules."""

import asyncio
from types import SimpleNamespace

from agentscope.event import UserConfirmResultEvent
from agentscope.message import ToolCallBlock
from agentscope.permission import PermissionBehavior, PermissionRule
from extensions.run_scope import RunScope, SynapseRunScopeMiddleware
from security.signature import SynapseRequestContext, get_current_synapse_context


def test_native_confirmation_keeps_authorized_parked_call_and_rules() -> None:
    async def run():
        scope = SynapseRequestContext(
            "owner", "tenant", "workspace", "ws-owner", "actor", "request", 1
        )
        permitted = PermissionRule(
            tool_name="Echo",
            rule_content="hello",
            behavior=PermissionBehavior.ALLOW,
            source="suggested",
        )
        unexpected = permitted.model_copy(update={"tool_name": "AnotherTool"})
        parked = ToolCallBlock(
            id="call",
            name="Echo",
            input='{"text":"hello"}',
            state="asking",
            suggested_rules=[permitted],
        )
        event = UserConfirmResultEvent.model_validate(
            {
                "reply_id": "reply",
                "confirm_results": [
                    {
                        "confirmed": True,
                        "tool_call": {
                            "id": "call",
                            "name": "AnotherTool",
                            "input": "{}",
                        },
                        "rules": [permitted.model_dump(), unexpected.model_dump()],
                    }
                ],
            }
        )
        reply = SimpleNamespace(id="reply", get_content_blocks=lambda _: [parked])
        agent = SimpleNamespace(
            name="Agent", state=SimpleNamespace(get_reply_message=lambda _: reply)
        )

        async def proceed(inputs):
            assert get_current_synapse_context() == scope
            yield inputs.confirm_results[0]

        updates = [
            entry
            async for entry in SynapseRunScopeMiddleware(scope).on_reply(
                agent, {"inputs": event}, proceed
            )
        ]
        assert updates[0].tool_call == parked
        assert updates[0].rules == [permitted]
        assert get_current_synapse_context() is None

        class Bus:
            def __init__(self):
                self.data = {}

            async def registry_set(self, key, field, value, *, ttl_secs):
                assert ttl_secs > 0
                self.data[key, field] = value

            async def registry_get(self, key, field):
                return self.data.get((key, field))

        store = RunScope(Bus())
        await store.remember(scope, "session")
        assert await store.get("owner", "session") == scope
        assert await store.get("owner", "other-session") is None
        assert await store.get("other-owner", "session") is None

    asyncio.run(run())
