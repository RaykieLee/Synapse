"""Propagate verified scope to native queue workers and bind resumptions to parked calls."""

from __future__ import annotations

import json
from dataclasses import asdict
from typing import Any

from agentscope.event import ExternalExecutionResultEvent, UserConfirmResultEvent
from agentscope.middleware import MiddlewareBase
from agentscope.permission import PermissionBehavior
from security.signature import SYNAPSE_CONTEXT, SynapseRequestContext

_SCOPE_FIELD = "context"
_SCOPE_TTL = 60 * 60 * 24


class RunScope:
    """Only the signed HTTP middleware writes this private bus namespace."""

    def __init__(self, bus: Any) -> None:
        self._bus = bus

    @staticmethod
    def _key(owner: str, session_id: str = "") -> str:
        return f"synapse:run-scope:{owner}:{session_id}"

    async def remember(self, ctx: SynapseRequestContext, session_id: str) -> None:
        scope = json.dumps(asdict(ctx), separators=(",", ":"))
        for sid in (session_id, ""):
            await self._bus.registry_set(
                self._key(ctx.runtime_owner_id, sid),
                _SCOPE_FIELD,
                scope,
                ttl_secs=_SCOPE_TTL,
            )

    async def get(
        self, owner: str, session_id: str = ""
    ) -> SynapseRequestContext | None:
        raw = await self._bus.registry_get(self._key(owner, session_id), _SCOPE_FIELD)
        if raw is None:
            return None
        ctx = SynapseRequestContext(**json.loads(raw))
        return ctx if ctx.runtime_owner_id == owner else None


class SynapseRunScopeMiddleware(MiddlewareBase):
    def __init__(
        self, context: SynapseRequestContext | None, *, external_channel: bool = False
    ) -> None:
        self._context = context
        self._external_channel = external_channel

    async def on_reply(self, agent, input_kwargs, next_handler):
        token = SYNAPSE_CONTEXT.set(self._context)
        try:
            inputs = input_kwargs.get("inputs")
            if isinstance(
                inputs, (UserConfirmResultEvent, ExternalExecutionResultEvent)
            ):
                if self._external_channel:
                    raise ValueError("IM sessions cannot resume tool approvals")
                if self._context is None:
                    raise ValueError("Missing verified context for chat continuation")
                previous = agent.state.get_reply_message(agent.name)
                if previous is None or previous.id != inputs.reply_id:
                    raise ValueError("The pending reply has changed")
                calls = {
                    call.id: call for call in previous.get_content_blocks("tool_call")
                }
                if isinstance(inputs, UserConfirmResultEvent):
                    for decision in inputs.confirm_results:
                        call = calls.get(decision.tool_call.id)
                        if call is None or call.state != "asking":
                            raise ValueError(
                                "The requested tool is no longer awaiting approval"
                            )
                        # Native AgentScope permits edited tool parameters. Synapse approves
                        # only the original call and the original suggested rules.
                        decision.tool_call = call.model_copy(deep=True)
                        if decision.rules:
                            decision.rules = [
                                rule
                                for rule in call.suggested_rules
                                if rule.behavior == PermissionBehavior.ALLOW
                                and rule in decision.rules
                            ]
                else:
                    for result in inputs.execution_results:
                        call = calls.get(result.id)
                        if (
                            call is None
                            or call.state != "submitted"
                            or call.name != "AskUser"
                            or result.name != call.name
                        ):
                            raise ValueError(
                                "The requested tool is no longer awaiting AskUser results"
                            )
            async for event in next_handler(**input_kwargs):
                yield event
        finally:
            SYNAPSE_CONTEXT.reset(token)
