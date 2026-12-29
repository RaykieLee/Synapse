"""Private AgentScope team, memory, and reply observation adapters."""

import asyncio
import copy
import hashlib
import json
import logging
import re
import secrets
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote
from uuid import UUID

import httpx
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
_active_turn_meta: ContextVar[dict | None] = ContextVar(
    "synapse_active_turn_meta", default=None
)

PREVIEW_MAX = 800
ERROR_PREVIEW_MAX = 400
_NON_SESSION_CHARS = re.compile(r"[^A-Za-z0-9._:-]+")
_PRIVATE_KEY_RE = re.compile(
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)"
)
_EXEC_TOKEN_RE = re.compile(r"syn_exec_v1\.[A-Za-z0-9._~+/=-]+")
_BEARER_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{6,}")
_SK_KEY_RE = re.compile(r"\bsk-[A-Za-z0-9_-]{8,}")


def sanitize_session_id(raw: object) -> str:
    """Return a header-safe ASCII session ID capped at 120 characters."""
    text = str(raw or "").strip()
    if not text:
        return "default"
    ascii_text = text.encode("ascii", "ignore").decode("ascii")
    cleaned = _NON_SESSION_CHARS.sub("_", ascii_text).strip("_")[:120]
    return cleaned or "default"


def _scrub_secrets(text: str) -> str:
    text = _PRIVATE_KEY_RE.sub("[REDACTED_PRIVATE_KEY]", text)
    text = _BEARER_RE.sub("Bearer [REDACTED]", text)
    text = _EXEC_TOKEN_RE.sub("[REDACTED_TOKEN]", text)
    text = _SK_KEY_RE.sub("[REDACTED_KEY]", text)
    return text


def _preview_text(value: object, max_chars: int = PREVIEW_MAX) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        text = value
    else:
        try:
            text = json.dumps(value, ensure_ascii=False, default=str)
        except Exception:
            text = str(value)
    if not text:
        return None
    scrubbed = _scrub_secrets(text)
    return scrubbed[:max_chars] if scrubbed else None


def _optional_str(value: object, max_chars: int) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    return text[:max_chars] if text else None


def _optional_int(value: object) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _extract_finish_reason(raw: object) -> str | None:
    if raw is None:
        return None
    if isinstance(raw, str):
        stripped = raw.strip()
        if not stripped:
            return None
        if stripped.startswith("["):
            try:
                parsed = json.loads(stripped)
            except ValueError:
                parsed = None
            if isinstance(parsed, (list, tuple)) and parsed:
                first = parsed[0]
                return str(first)[:64] if first is not None else None
        return stripped[:64]
    if isinstance(raw, (list, tuple)) and raw:
        first = raw[0]
        return str(first)[:64] if first is not None else None
    text = str(raw).strip()
    return text[:64] if text else None


def _extract_error_message(span, status_code: str) -> str | None:
    status_obj = getattr(span, "status", None)
    if status_obj is not None:
        description = getattr(status_obj, "description", None)
        if description and (status_code == "error" or str(description).strip()):
            return _preview_text(str(description), ERROR_PREVIEW_MAX)
    for event in getattr(span, "events", None) or ():
        if getattr(event, "name", None) == "exception":
            event_attrs = getattr(event, "attributes", None) or {}
            raw_error = event_attrs.get("exception.message") or event_attrs.get(
                "exception.type"
            )
            if raw_error:
                return _preview_text(str(raw_error), ERROR_PREVIEW_MAX)
    return None


class SummarySpanProcessor(SpanProcessor):
    """Export bounded, secret-scrubbed GenAI span summaries."""

    def on_end(self, span):
        spans = _active_spans.get()
        attrs = span.attributes or {}
        operation = attrs.get("gen_ai.operation.name")
        if spans is None or operation not in {"invoke_agent", "chat", "execute_tool"}:
            return
        meta = _active_turn_meta.get()
        if isinstance(meta, dict) and not meta.get("agent_name"):
            span_agent = _optional_str(attrs.get("gen_ai.agent.name"), 80)
            if span_agent:
                meta["agent_name"] = span_agent
        status_code = span.status.status_code.name.lower()
        start_time = getattr(span, "start_time", None)
        end_time = getattr(span, "end_time", None)
        start_time_ms = (
            max(0, int(start_time // 1_000_000)) if start_time is not None else None
        )
        end_time_ms = (
            max(0, int(end_time // 1_000_000)) if end_time is not None else None
        )
        duration_ms = (
            max(0, int((end_time - start_time) // 1_000_000))
            if start_time is not None and end_time is not None
            else 0
        )
        data = {
            "trace_id": f"{span.context.trace_id:032x}",
            "id": f"{span.context.span_id:016x}",
            "parent_id": f"{span.parent.span_id:016x}" if span.parent else None,
            "operation": operation,
            "status": status_code,
            "duration_ms": duration_ms,
            "name": _optional_str(getattr(span, "name", None), 160) or operation,
            "start_time_ms": start_time_ms,
            "end_time_ms": end_time_ms,
            "tool_name": _optional_str(attrs.get("gen_ai.tool.name"), 160),
            "tool_call_id": _optional_str(attrs.get("gen_ai.tool.call.id"), 160),
            "arguments_preview": _preview_text(
                attrs.get("gen_ai.tool.call.arguments"), PREVIEW_MAX
            ),
            "result_preview": _preview_text(
                attrs.get("gen_ai.tool.call.result"), PREVIEW_MAX
            ),
            "model": _optional_str(attrs.get("gen_ai.request.model"), 160),
            "input_tokens": _optional_int(attrs.get("gen_ai.usage.input_tokens")),
            "output_tokens": _optional_int(attrs.get("gen_ai.usage.output_tokens")),
            "cache_read_tokens": _optional_int(
                attrs.get("agentscope.usage.cache_input_tokens")
            ),
            "finish_reason": _extract_finish_reason(
                attrs.get("gen_ai.response.finish_reasons")
            ),
            "error_message": _extract_error_message(span, status_code),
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
    def __init__(self, observations, *, tracing=False, budget=None, gateway_url=""):
        self.observations = observations
        self.tracing = tracing
        self.budget = budget
        self.gateway_url = (gateway_url or "").rstrip("/")

    async def _ingest_spans(
        self,
        *,
        trace_id: str,
        session_id: str,
        agent_name: str,
        reply_id: str | None,
        spans: list[dict],
        token: str,
    ) -> None:
        if not self.gateway_url or not token or not spans:
            return
        url = f"{self.gateway_url.rstrip('/')}/traces/spans"
        payload = {
            "trace_id": trace_id,
            "session_id": sanitize_session_id(session_id),
            "agent_name": str(agent_name or "")[:80],
            "reply_id": str(reply_id)[:80] if reply_id else None,
            "spans": [
                {
                    "span_id": span["id"],
                    "parent_span_id": span.get("parent_id"),
                    "operation": span["operation"],
                    "name": str(span.get("name") or span["operation"])[:160],
                    "status": span["status"],
                    "start_time_ms": max(0, int(span["start_time_ms"]))
                    if span.get("start_time_ms") is not None
                    else 0,
                    "end_time_ms": max(0, int(span["end_time_ms"]))
                    if span.get("end_time_ms") is not None
                    else 0,
                    "duration_ms": max(0, int(span["duration_ms"]))
                    if span.get("duration_ms") is not None
                    else 0,
                    "gateway_request_id": None,
                    "attributes": {
                        "tool_name": span.get("tool_name"),
                        "tool_call_id": span.get("tool_call_id"),
                        "arguments_preview": span.get("arguments_preview"),
                        "result_preview": span.get("result_preview"),
                        "model": span.get("model"),
                        "input_tokens": span["input_tokens"]
                        if span.get("input_tokens") is not None
                        else 0,
                        "output_tokens": span["output_tokens"]
                        if span.get("output_tokens") is not None
                        else 0,
                        "cache_read_tokens": span["cache_read_tokens"]
                        if span.get("cache_read_tokens") is not None
                        else 0,
                        "finish_reason": span.get("finish_reason"),
                        "error_message": span.get("error_message"),
                    },
                }
                for span in spans
            ],
        }
        try:
            async with httpx.AsyncClient(timeout=3.0, trust_env=False) as client:
                response = await client.post(
                    url,
                    json=payload,
                    headers={"Authorization": f"Bearer {token}"},
                )
                if response.status_code >= 400:
                    logger.warning(
                        "Trace span ingest returned status %s for trace %s",
                        response.status_code,
                        trace_id,
                    )
        except Exception:
            logger.warning(
                "Could not ingest trace spans to gateway for trace %s",
                trace_id,
                exc_info=True,
            )

    async def on_reply(self, agent, input_kwargs, next_handler):
        spans = []
        agent_state = getattr(agent, "state", None)
        reply_id = getattr(agent_state, "reply_id", None)
        current_span = trace.get_current_span()
        span_ctx = (
            current_span.get_span_context() if current_span is not None else None
        )
        fallback_trace_id = (
            f"{span_ctx.trace_id:032x}"
            if span_ctx is not None and span_ctx.is_valid
            else secrets.token_hex(16)
        )
        turn_meta = {
            "session_id": sanitize_session_id(
                getattr(agent_state, "session_id", None)
                or getattr(self.observations, "session", None)
                or "default"
            ),
            "agent_name": str(getattr(agent, "name", "") or ""),
            "reply_id": reply_id or None,
            "trace_id": fallback_trace_id,
            "gateway_credential_token": "",
        }
        state = "completed"
        iterator = next_handler(**input_kwargs)
        try:
            while True:
                token = _active_spans.set(spans if self.tracing else None)
                meta_token = _active_turn_meta.set(turn_meta)
                try:
                    event = await anext(iterator)
                except StopAsyncIteration:
                    break
                finally:
                    _active_turn_meta.reset(meta_token)
                    _active_spans.reset(token)
                if isinstance(event, ReplyStartEvent):
                    reply_id = event.reply_id
                    turn_meta["reply_id"] = event.reply_id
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
            effective_reply_id = reply_id or getattr(agent_state, "reply_id", None)
            exec_token = str(turn_meta.get("gateway_credential_token") or "")
            for trace_id in dict.fromkeys(span["trace_id"] for span in spans):
                trace_spans = [
                    span for span in spans if span["trace_id"] == trace_id
                ]
                await self.observations.publish(
                    "trace",
                    {
                        "reply_id": effective_reply_id,
                        "trace_id": trace_id,
                        "spans": trace_spans,
                    },
                )
                await self._ingest_spans(
                    trace_id=trace_id,
                    session_id=str(turn_meta.get("session_id") or "default"),
                    agent_name=str(turn_meta.get("agent_name") or ""),
                    reply_id=effective_reply_id,
                    spans=trace_spans,
                    token=exec_token,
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
    def __init__(self, gateway_url, *, session_id="", agent_name=""):
        self.gateway_url = gateway_url
        self.session_id = session_id
        self.agent_name = agent_name

    async def on_model_call(self, agent, input_kwargs, next_handler):
        current_model = input_kwargs.get("current_model")
        credential = require_gateway_credential(
            getattr(current_model, "credential", None),
            self.gateway_url,
        )
        active_meta = _active_turn_meta.get()
        meta = active_meta if isinstance(active_meta, dict) else {}
        if isinstance(active_meta, dict):
            active_meta["gateway_credential_token"] = (
                credential.api_key.get_secret_value()
            )

        agent_state = getattr(agent, "state", None)
        session_id = sanitize_session_id(
            getattr(agent_state, "session_id", None)
            or self.session_id
            or meta.get("session_id")
            or "default"
        )
        headers = {"X-Session-Id": session_id}

        raw_agent_name = str(
            getattr(agent, "name", "") or self.agent_name or ""
        )
        if raw_agent_name:
            headers["X-Agent-Name"] = quote(raw_agent_name, safe="")

        current_span = trace.get_current_span()
        span_ctx = (
            current_span.get_span_context() if current_span is not None else None
        )
        if span_ctx is not None and span_ctx.is_valid:
            trace_id = f"{span_ctx.trace_id:032x}"
            span_id = f"{span_ctx.span_id:016x}"
        else:
            fallback_trace_id = meta.get("trace_id")
            trace_id = (
                str(fallback_trace_id).lower()
                if isinstance(fallback_trace_id, str) and len(fallback_trace_id) == 32
                else ""
            )
            span_id = ""
        if trace_id:
            headers["X-Trace-Id"] = trace_id
        if span_id:
            headers["X-Span-Id"] = span_id
        if trace_id and span_id:
            headers["traceparent"] = f"00-{trace_id}-{span_id}-01"

        raw_reply_id = str(
            getattr(agent_state, "reply_id", "") or meta.get("reply_id") or ""
        )
        reply_id = raw_reply_id.encode("ascii", "ignore").decode("ascii").strip()[:80]
        if reply_id:
            headers["X-Reply-Id"] = reply_id

        client = getattr(current_model, "client", None)
        with_options = getattr(client, "with_options", None)
        if callable(with_options):
            scoped_model = copy.copy(current_model)
            scoped_model.client = with_options(default_headers=headers)
            return await next_handler(
                **{**input_kwargs, "current_model": scoped_model}
            )
        return await next_handler(**input_kwargs)


def memory_vault(root: Path, context) -> Path:
    result = root
    for part in (context.tenant_id, context.workspace_id, context.actor_user_id):
        result = result / str(UUID(part))
    bot_id = getattr(context, "bot_id", "") or ""
    if bot_id:
        result = result / "bots" / str(UUID(str(bot_id)))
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
        self.scope_key = hashlib.sha256(str(vault).encode("utf-8")).hexdigest()[:24]

    async def on_reply(self, agent, input_kwargs, next_handler):
        async with self.observations.bus.acquire_lock(
            f"synapse:reme:{self.observations.owner}:{self.scope_key}"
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
