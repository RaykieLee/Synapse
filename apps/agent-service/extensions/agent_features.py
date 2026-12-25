"""Private AgentScope team, memory, and reply observation adapters."""

import asyncio
import json
import logging
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

from agentscope.credential import OpenAICredential
from agentscope.event import CustomEvent, ModelCallEndEvent, ReplyStartEvent
from agentscope.message import TextBlock, ToolResultState
from agentscope.middleware import (
    MiddlewareBase,
    ReMeMiddleware,
    ReplyBudgetControlMiddleware,
)
from agentscope.permission import PermissionBehavior, PermissionDecision, PermissionMode
from agentscope.tool import ToolResponse
from opentelemetry import trace
from opentelemetry.sdk.trace import SpanProcessor, TracerProvider

logger = logging.getLogger(__name__)
TEAM_TOOLS = frozenset(
    {"TeamCreate", "TeamSay", "TeamDelete", "AgentCreate", "AgentInvite"}
)
ADD_MEMBER = frozenset({"AgentCreate", "AgentInvite"})
OBS_TTL = 7 * 86400
OBS_MAX = 128
EXECUTION_TOKEN_PREFIX = "syn_exec_v1."


def observation_key(owner, root):
    return f"synapse:p3:observations:{owner}:{root}"


class Observations:
    def __init__(self, bus, owner, root, session):
        self.bus, self.owner, self.root, self.session = bus, owner, root, session

    async def publish(self, kind, value):
        try:
            data = {
                "kind": kind,
                "session_id": self.session,
                "at": datetime.now(UTC).isoformat(),
                **value,
            }
            await self.bus.log_append(
                observation_key(self.owner, self.root),
                data,
                ttl_secs=OBS_TTL,
                max_len=OBS_MAX,
            )
            event = CustomEvent(name="synapse_agent_observation", value={"kind": kind})
            await self.bus.session_publish_event(
                self.root, event.model_dump(mode="json")
            )
        except Exception:
            logger.warning("Could not publish AgentScope observation", exc_info=True)


_active_spans: ContextVar[list | None] = ContextVar(
    "synapse_trace_summary", default=None
)


class SummarySpanProcessor(SpanProcessor):
    """Export only stable IDs, operation, status, and timing."""

    def on_end(self, span):
        spans = _active_spans.get()
        operation = (span.attributes or {}).get("gen_ai.operation.name")
        if spans is None or operation not in {"invoke_agent", "chat", "execute_tool"}:
            return
        data = {
            "trace_id": f"{span.context.trace_id:032x}",
            "id": f"{span.context.span_id:016x}",
            "parent_id": f"{span.parent.span_id:016x}" if span.parent else None,
            "operation": operation,
            "status": span.status.status_code.name.lower(),
            "duration_ms": max(0, (span.end_time - span.start_time) // 1_000_000),
        }
        if operation == "invoke_agent":
            spans.insert(0, data)
            del spans[64:]
        elif len(spans) < 63:
            spans.append(data)


def enable_trace_summaries():
    provider = trace.get_tracer_provider()
    if not isinstance(provider, TracerProvider):
        provider = TracerProvider()
        trace.set_tracer_provider(provider)
    if trace.get_tracer_provider() is not provider:
        raise RuntimeError("AgentScope tracing requires an OpenTelemetry SDK provider")
    if not getattr(provider, "synapse_summary_processor", False):
        provider.add_span_processor(SummarySpanProcessor())
        provider.synapse_summary_processor = True


class TurnObservability(MiddlewareBase):
    def __init__(self, observations, *, tracing=False, budget=None):
        self.observations, self.tracing, self.budget = observations, tracing, budget

    async def on_reply(self, agent, input_kwargs, next_handler):
        spans = []
        reply_id = agent.state.reply_id
        state = "completed"
        iterator = next_handler(**input_kwargs)
        try:
            while True:
                token = _active_spans.set(spans if self.tracing else None)
                try:
                    event = await anext(iterator)
                except StopAsyncIteration:
                    break
                finally:
                    _active_spans.reset(token)
                if isinstance(event, ReplyStartEvent):
                    reply_id = event.reply_id
                if isinstance(event, ModelCallEndEvent) and self.budget:
                    await self.budget.emit(agent, event.reply_id)
                yield event
        except BaseException as exc:
            state = (
                "interrupted"
                if isinstance(exc, (GeneratorExit, asyncio.CancelledError))
                else "error"
            )
            raise
        finally:
            for trace_id in dict.fromkeys(span["trace_id"] for span in spans):
                await self.observations.publish(
                    "trace",
                    {
                        "reply_id": reply_id or agent.state.reply_id,
                        "trace_id": trace_id,
                        "spans": [
                            span for span in spans if span["trace_id"] == trace_id
                        ],
                    },
                )
            await self.observations.publish(
                "turn", {"reply_id": reply_id, "status": state}
            )


class ObservedBudget(ReplyBudgetControlMiddleware):
    def __init__(self, observations, **kwargs):
        super().__init__(**kwargs)
        self.observations = observations
        self.wrapping_up = False

    async def get_middleware_key(self):
        return "synapse_reply_budget"

    async def usage(self, agent, reply_id):
        return agent.state.middle_context.get(await self.get_middleware_key(), {}).get(
            reply_id, 0
        )

    async def emit(self, agent, reply_id):
        used = await self.usage(agent, reply_id)
        await self.observations.publish(
            "budget",
            {
                "reply_id": reply_id,
                "weighted_tokens": used,
                "limit": self.token_budget,
                "status": "wrapping_up"
                if self.wrapping_up
                else "threshold"
                if used >= self.token_budget
                else "running",
            },
        )

    async def on_reasoning(self, agent, input_kwargs, next_handler):
        if (
            await self.usage(agent, agent.state.reply_id) >= self.token_budget
            and not self.wrapping_up
        ):
            self.wrapping_up = True
            await self.emit(agent, agent.state.reply_id)
        async for event in super().on_reasoning(agent, input_kwargs, next_handler):
            yield event


class TeamPolicy(MiddlewareBase):
    def __init__(
        self,
        storage,
        owner,
        root,
        *,
        worker,
        enabled,
        max_members,
        mode,
        sandboxed,
        observations,
    ):
        self.storage, self.owner, self.root = storage, owner, root
        self.worker, self.enabled, self.max_members = worker, enabled, max_members
        self.mode = PermissionMode(mode)
        if self.mode == PermissionMode.BYPASS and (worker or not sandboxed):
            self.mode = PermissionMode.DONT_ASK
        self.observations = observations
        self.creation_lock = asyncio.Lock()

    def denied(self, name):
        return name in TEAM_TOOLS and (
            not self.enabled or self.worker and name != "TeamSay"
        )

    async def on_reply(self, agent, input_kwargs, next_handler):
        agent.state.permission_context.mode = self.mode
        for name in TEAM_TOOLS:
            if self.denied(name):
                await agent.toolkit.remove_tool(name)
        async for event in next_handler(**input_kwargs):
            yield event

    async def on_check_permission(self, agent, input_kwargs, next_handler):
        if self.denied(input_kwargs["tool_call"].name):
            return PermissionDecision(
                behavior=PermissionBehavior.DENY, message="Team tool is disabled"
            )
        return await next_handler(**input_kwargs)

    async def on_acting(self, agent, input_kwargs, next_handler):
        call = input_kwargs["tool_call"]
        if self.denied(call.name):
            yield ToolResponse(
                state=ToolResultState.DENIED,
                content=[TextBlock(text="Team tool is disabled")],
            )
            return
        if call.name in ADD_MEMBER:
            async with self.creation_lock:
                root = await self.storage.get_session(self.owner, "", self.root)
                team = (
                    await self.storage.get_team(self.owner, root.team_id)
                    if root and root.team_id
                    else None
                )
                if team and len(team.data.members) >= self.max_members:
                    yield ToolResponse(
                        state=ToolResultState.DENIED,
                        content=[TextBlock(text="Team member limit reached")],
                    )
                    return
                async for result in next_handler(**input_kwargs):
                    yield result
            return
        result = None
        async for result in next_handler(**input_kwargs):
            yield result
        if call.name == "TeamSay" and isinstance(result, ToolResponse):
            args = json.loads(call.input)
            await self.observations.publish(
                "team_message",
                {
                    "reply_id": agent.state.reply_id,
                    "sender": agent.name[:120],
                    "target": str(args.get("to") or "")[:120] or None,
                    "text": str(args.get("content") or "")[:4000],
                    "status": result.state.value,
                },
            )


def require_gateway_credential(credential, gateway_url):
    if (
        not gateway_url
        or not isinstance(credential, OpenAICredential)
        or (credential.base_url or "").rstrip("/") != gateway_url
        or not credential.api_key.get_secret_value().startswith(EXECUTION_TOKEN_PREFIX)
    ):
        raise RuntimeError(
            "AgentScope requires a scoped Model Gateway execution credential"
        )
    return credential


class GatewayModelOnly(MiddlewareBase):
    def __init__(self, gateway_url):
        self.gateway_url = gateway_url

    async def on_model_call(self, agent, input_kwargs, next_handler):
        require_gateway_credential(
            getattr(input_kwargs.get("current_model"), "credential", None),
            self.gateway_url,
        )
        return await next_handler(**input_kwargs)


def memory_vault(root: Path, context) -> Path:
    result = root
    for part in (context.tenant_id, context.workspace_id, context.actor_user_id):
        result = result / str(UUID(part))
    if result.resolve() != result:
        raise RuntimeError("Invalid ReMe vault path")
    return result


def memory_cards(vault: Path, query: str = "", limit: int = 50):
    cards = []
    for folder in ("daily", "digest"):
        for path in (vault / folder).rglob("*.md"):
            if path.name.startswith(("_", ".")) or path.resolve() != path:
                continue
            try:
                with path.open(encoding="utf-8") as stream:
                    content = stream.read(8192)
                modified = datetime.fromtimestamp(path.stat().st_mtime, UTC).isoformat()
            except (OSError, UnicodeError):
                continue
            if content.startswith("---\n"):
                content = content.partition("\n---\n")[2]
            if content.strip() and query.casefold() in content.casefold():
                cards.append(
                    {
                        "id": path.relative_to(vault).as_posix(),
                        "text": content.strip(),
                        "updated_at": modified,
                    }
                )
    return sorted(
        cards, key=lambda card: (card["updated_at"], card["id"]), reverse=True
    )[:limit]


class ScopedReMe(ReMeMiddleware):
    def __init__(self, vault, model, options, observations):
        super().__init__(
            workspace_dir=str(vault),
            parameters=ReMeMiddleware.Parameters(
                chat_model=model,
                mode=options["mode"],
                top_k=options["top_k"],
            ),
        )
        self.vault, self.observations = vault, observations

    async def on_reply(self, agent, input_kwargs, next_handler):
        async with self.observations.bus.acquire_lock(
            f"synapse:reme:{self.observations.owner}"
        ):
            before = await asyncio.to_thread(memory_cards, self.vault)
            try:
                async for event in super().on_reply(agent, input_kwargs, next_handler):
                    yield event
                if await asyncio.to_thread(memory_cards, self.vault) != before:
                    await self.observations.publish(
                        "memory", {"reply_id": agent.state.reply_id, "status": "saved"}
                    )
            finally:
                await self.close()
