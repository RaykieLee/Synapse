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
from agentscope.credential import OpenAICredential
from agentscope.event import ModelCallEndEvent, ReplyStartEvent
from agentscope.middleware import ReMeMiddleware, ReplyBudgetControlMiddleware
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.trace import StatusCode

from extensions.agent_features import (
    GatewayModelOnly,
    ObservedBudget,
    ScopedReMe,
    SummarySpanProcessor,
    TeamPolicy,
    TurnObservability,
    _active_spans,
    _active_turn_meta,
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


def test_reme_vault_isolates_two_bots_for_the_same_owner(tmp_path):
    from fastapi import HTTPException

    from extensions.feature_routes import _delete_card

    actor_scope = {
        "tenant_id": str(uuid4()),
        "workspace_id": str(uuid4()),
        "actor_user_id": str(uuid4()),
    }
    bot_a = str(uuid4())
    bot_b = str(uuid4())
    vault_a = memory_vault(tmp_path, NS(**actor_scope, bot_id=bot_a))
    vault_b = memory_vault(tmp_path, NS(**actor_scope, bot_id=bot_b))
    ordinary = memory_vault(tmp_path, NS(**actor_scope, bot_id=""))
    assert len({vault_a, vault_b, ordinary}) == 3
    assert (
        ScopedReMe(vault_a, None, {"mode": "agent_control", "top_k": 2}, None).scope_key
        != ScopedReMe(
            vault_b, None, {"mode": "agent_control", "top_k": 2}, None
        ).scope_key
    )
    for vault, text in ((vault_a, "alpha secret"), (vault_b, "beta secret")):
        (vault / "daily").mkdir(parents=True)
        (vault / "daily" / "fact.md").write_text(text, encoding="utf-8")
    assert memory_cards(vault_a) == [
        {
            "id": "daily/fact.md",
            "text": "alpha secret",
            "updated_at": memory_cards(vault_a)[0]["updated_at"],
        }
    ]
    assert [card["text"] for card in memory_cards(vault_b)] == ["beta secret"]
    assert memory_cards(ordinary) == []
    assert _delete_card(vault_a, "daily/fact.md") is True
    assert memory_cards(vault_a) == []
    assert [card["text"] for card in memory_cards(vault_b)] == ["beta secret"]
    with pytest.raises(HTTPException):
        _delete_card(vault_b, "../other/daily/fact.md")


def test_reme_memory_write_delete_disable_and_path_guard():
    import atexit
    import hashlib
    import shutil
    import tempfile

    from fastapi import HTTPException

    from extensions import feature_routes
    from security.signature import SYNAPSE_CONTEXT, SynapseRequestContext

    root = Path(tempfile.mkdtemp(prefix="r-"))
    atexit.register(shutil.rmtree, root, ignore_errors=True)

    tenant = str(uuid4())
    workspace = str(uuid4())
    actor = str(uuid4())
    owner = hashlib.sha256(f"{tenant}:{workspace}:{actor}".encode()).hexdigest()
    bot_a = str(uuid4())
    bot_b = str(uuid4())

    def context(bot_id: str, enabled: bool = True) -> SynapseRequestContext:
        return SynapseRequestContext(
            runtime_owner_id=owner,
            tenant_id=tenant,
            workspace_id=workspace,
            workspace_owner_id="workspace-owner",
            actor_user_id=actor,
            request_id="req-memory",
            timestamp=0,
            bot_id=bot_id,
            bot_memory_enabled=enabled,
        )

    request = NS(
        app=NS(
            state=NS(synapse_reme_root=root)
        )
    )

    token = SYNAPSE_CONTEXT.set(context(bot_a))
    try:
        wrote = asyncio.run(
            feature_routes.write_memory(
                request,
                feature_routes.MemoryWriteRequest(
                    id="daily/bot-a.md", content="alpha private fact"
                ),
            )
        )
        assert wrote["available"] is True
        assert wrote["item"]["text"] == "alpha private fact"
        listed = asyncio.run(feature_routes.list_memory(request, q="alpha"))
        assert [item["text"] for item in listed["items"]] == ["alpha private fact"]
    finally:
        SYNAPSE_CONTEXT.reset(token)

    token = SYNAPSE_CONTEXT.set(context(bot_b))
    try:
        isolated = asyncio.run(feature_routes.list_memory(request, q="alpha"))
        assert isolated["items"] == []
        asyncio.run(
            feature_routes.write_memory(
                request,
                feature_routes.MemoryWriteRequest(
                    id="daily/bot-b.md", content="beta private fact"
                ),
            )
        )
    finally:
        SYNAPSE_CONTEXT.reset(token)

    token = SYNAPSE_CONTEXT.set(context(bot_a))
    try:
        asyncio.run(
            feature_routes.delete_memory(
                request, feature_routes.MemoryDeleteRequest(id="daily/bot-a.md")
            )
        )
        assert asyncio.run(feature_routes.list_memory(request, q=""))["items"] == []
        with pytest.raises(HTTPException) as deleted_again:
            asyncio.run(
                feature_routes.delete_memory(
                    request, feature_routes.MemoryDeleteRequest(id="daily/bot-a.md")
                )
            )
        assert deleted_again.value.status_code == 404
    finally:
        SYNAPSE_CONTEXT.reset(token)

    token = SYNAPSE_CONTEXT.set(context(bot_b))
    try:
        assert [
            item["text"]
            for item in asyncio.run(feature_routes.list_memory(request, q=""))["items"]
        ] == ["beta private fact"]
        ordinary = memory_vault(root, context(""))
        assert memory_cards(ordinary) == []
    finally:
        SYNAPSE_CONTEXT.reset(token)

    token = SYNAPSE_CONTEXT.set(context(bot_b, enabled=False))
    try:
        disabled = asyncio.run(feature_routes.list_memory(request, q=""))
        assert disabled == {"available": False, "items": [], "reason": "disabled"}
        with pytest.raises(HTTPException) as blocked:
            asyncio.run(
                feature_routes.write_memory(
                    request,
                    feature_routes.MemoryWriteRequest(
                        id="daily/new.md", content="must not be written"
                    ),
                )
            )
        assert blocked.value.status_code == 409
        asyncio.run(
            feature_routes.delete_memory(
                request, feature_routes.MemoryDeleteRequest(id="daily/bot-b.md")
            )
        )
        assert memory_cards(memory_vault(root, context(bot_b))) == []
    finally:
        SYNAPSE_CONTEXT.reset(token)

    token = SYNAPSE_CONTEXT.set(context(bot_a))
    try:
        for bad_id in (
            "../outside.md",
            "/absolute/x.md",
            "daily/../x.md",
            "daily/sub/nested.md",
            "other/fact.md",
            "daily/fact.txt",
            "daily\\..\\x.md",
        ):
            with pytest.raises(HTTPException) as invalid:
                asyncio.run(
                    feature_routes.write_memory(
                        request,
                        feature_routes.MemoryWriteRequest(id=bad_id, content="x"),
                    )
                )
            assert invalid.value.status_code == 400
    finally:
        SYNAPSE_CONTEXT.reset(token)

    token = SYNAPSE_CONTEXT.set(context(""))
    try:
        asyncio.run(
            feature_routes.write_memory(
                request,
                feature_routes.MemoryWriteRequest(
                    id="daily/ordinary.md", content="ordinary agent fact"
                ),
            )
        )
        ordinary_listed = asyncio.run(feature_routes.list_memory(request, q=""))
        assert [item["text"] for item in ordinary_listed["items"]] == [
            "ordinary agent fact"
        ]
        asyncio.run(
            feature_routes.delete_memory(
                request,
                feature_routes.MemoryDeleteRequest(id="daily/ordinary.md"),
            )
        )
        assert asyncio.run(feature_routes.list_memory(request, q=""))["items"] == []
    finally:
        SYNAPSE_CONTEXT.reset(token)

    token = SYNAPSE_CONTEXT.set(context(bot_a))
    try:
        bot_a_after = asyncio.run(feature_routes.list_memory(request, q=""))
        assert bot_a_after["items"] == []
    finally:
        SYNAPSE_CONTEXT.reset(token)


def test_gateway_model_only_injects_trace_headers_without_mutating_shared_client():
    from urllib.parse import unquote

    async def check():
        gateway_url = "http://gateway:8010/v1"
        exec_token = "syn_exec_v1.test-secret-token"
        credential = OpenAICredential(api_key=exec_token, base_url=gateway_url)

        captured_headers: list[dict[str, str]] = []
        sentinel_client = object()

        class _FakeClient:
            def with_options(self, *, default_headers):
                captured_headers.append(dict(default_headers))
                return NS(headers=dict(default_headers), parent=sentinel_client)

        shared_client = _FakeClient()
        shared_model = NS(credential=credential, client=shared_client)
        agent = NS(
            name="测试",
            state=NS(session_id="sess_abc_123", reply_id="reply-42"),
        )

        provider = TracerProvider()
        tracer = provider.get_tracer("test-gateway-headers")
        middleware = GatewayModelOnly(gateway_url, session_id="fallback-session")
        turn_meta = {
            "session_id": "meta-session",
            "agent_name": "",
            "reply_id": "",
            "trace_id": "a" * 32,
            "gateway_credential_token": "",
        }

        seen_models = []

        async def next_handler(**kwargs):
            seen_models.append(kwargs["current_model"])
            return "ok"

        meta_tok = _active_turn_meta.set(turn_meta)
        try:
            with tracer.start_as_current_span("chat gpt-4.1") as span:
                ctx = span.get_span_context()
                result = await middleware.on_model_call(
                    agent, {"current_model": shared_model}, next_handler
                )
            assert result == "ok"
            assert len(captured_headers) == 1
            headers = captured_headers[0]
            expected_trace = f"{ctx.trace_id:032x}"
            expected_span = f"{ctx.span_id:016x}"
            assert headers["X-Session-Id"] == "sess_abc_123"
            assert headers["X-Agent-Name"] == "%E6%B5%8B%E8%AF%95"
            headers["X-Agent-Name"].encode("ascii")
            assert unquote(headers["X-Agent-Name"]) == "测试"
            assert headers["X-Trace-Id"] == expected_trace
            assert headers["X-Span-Id"] == expected_span
            assert headers["X-Reply-Id"] == "reply-42"
            assert headers["traceparent"] == f"00-{expected_trace}-{expected_span}-01"
            assert shared_model.client is shared_client
            assert seen_models[0] is not shared_model
            assert seen_models[0].client is not shared_client
            assert turn_meta["gateway_credential_token"] == exec_token

            # Fallback trace_id when no OTel span is active
            result2 = await middleware.on_model_call(
                NS(name="ascii-agent", state=NS(reply_id="")),
                {"current_model": shared_model},
                next_handler,
            )
            assert result2 == "ok"
            fallback_headers = captured_headers[1]
            assert fallback_headers["X-Session-Id"] == "fallback-session"
            assert fallback_headers["X-Agent-Name"] == "ascii-agent"
            assert fallback_headers["X-Trace-Id"] == "a" * 32
            assert "X-Span-Id" not in fallback_headers
            assert "traceparent" not in fallback_headers

            # Mock model without .client.with_options still succeeds
            bare_model = NS(credential=credential)
            assert (
                await middleware.on_model_call(
                    agent, {"current_model": bare_model}, next_handler
                )
                == "ok"
            )
            assert seen_models[2] is bare_model

            # Credential enforcement remains intact
            with pytest.raises(RuntimeError, match="scoped Model Gateway"):
                await middleware.on_model_call(
                    agent,
                    {
                        "current_model": NS(
                            credential=OpenAICredential(
                                api_key="sk-not-exec", base_url=gateway_url
                            )
                        )
                    },
                    next_handler,
                )
        finally:
            _active_turn_meta.reset(meta_tok)

    asyncio.run(check())


def test_summary_span_processor_extracts_and_scrubs_genai_attributes():
    provider = TracerProvider()
    provider.add_span_processor(SummarySpanProcessor())
    tracer = provider.get_tracer("test-summary")
    spans: list[dict] = []
    secret_args = (
        '{"api_key":"sk-live1234567890abcd","auth":"Bearer eyJhbGciOiJIUzI1NiJ9.secret",'
        '"exec":"syn_exec_v1.payload.signature",'
        '"pem":"-----BEGIN RSA PRIVATE KEY-----\\nABC123\\n-----END RSA PRIVATE KEY-----",'
        '"pad":"' + ("x" * 900) + '"}'
    )
    tok = _active_spans.set(spans)
    try:
        with tracer.start_as_current_span(
            "execute_tool Read",
            attributes={
                "gen_ai.operation.name": "execute_tool",
                "gen_ai.tool.name": "Read",
                "gen_ai.tool.call.id": "call_123",
                "gen_ai.tool.call.arguments": secret_args,
                "gen_ai.tool.call.result": "Bearer topsecret123456 " + ("y" * 900),
            },
        ):
            pass

        with tracer.start_as_current_span(
            "chat gpt-4.1",
            attributes={
                "gen_ai.operation.name": "chat",
                "gen_ai.request.model": "gpt-4.1",
                "gen_ai.usage.input_tokens": 120,
                "gen_ai.usage.output_tokens": 45,
                "agentscope.usage.cache_input_tokens": 30,
                "gen_ai.response.finish_reasons": '["stop"]',
            },
        ):
            pass

        with tracer.start_as_current_span(
            "execute_tool Fail",
            attributes={
                "gen_ai.operation.name": "execute_tool",
                "gen_ai.tool.name": "Fail",
            },
        ) as err_span:
            err_span.set_status(
                StatusCode.ERROR,
                "Request failed with Bearer secret987654 " + ("e" * 500),
            )
    finally:
        _active_spans.reset(tok)

    assert len(spans) == 3
    tool_span, chat_span, err_data = spans
    assert tool_span["tool_name"] == "Read"
    assert tool_span["tool_call_id"] == "call_123"
    assert isinstance(tool_span["start_time_ms"], int)
    assert isinstance(tool_span["end_time_ms"], int)
    assert tool_span["end_time_ms"] >= tool_span["start_time_ms"]
    assert tool_span["duration_ms"] >= 0
    assert len(tool_span["arguments_preview"]) <= 800
    assert len(tool_span["result_preview"]) <= 800
    for leaked in (
        "sk-live1234567890abcd",
        "eyJhbGciOiJIUzI1NiJ9.secret",
        "syn_exec_v1.payload.signature",
        "ABC123",
        "topsecret123456",
    ):
        assert leaked not in tool_span["arguments_preview"]
        assert leaked not in tool_span["result_preview"]

    assert chat_span["operation"] == "chat"
    assert chat_span["model"] == "gpt-4.1"
    assert chat_span["input_tokens"] == 120
    assert chat_span["output_tokens"] == 45
    assert chat_span["cache_read_tokens"] == 30
    assert chat_span["finish_reason"] == "stop"

    assert err_data["status"] == "error"
    assert len(err_data["error_message"]) <= 400
    assert "secret987654" not in err_data["error_message"]


def test_turn_observability_posts_spans_to_gateway_and_swallows_errors(monkeypatch):
    import httpx

    from extensions import agent_features

    posted: list[dict] = []
    client_options: list[dict] = []
    should_fail = False

    class _FakeAsyncClient:
        def __init__(self, *, timeout, trust_env):
            client_options.append({"timeout": timeout, "trust_env": trust_env})

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, url, *, json, headers):
            if should_fail:
                raise httpx.ConnectError("gateway unreachable")
            posted.append({"url": url, "json": json, "headers": headers})
            return NS(status_code=200)

    monkeypatch.setattr(agent_features.httpx, "AsyncClient", _FakeAsyncClient)

    async def check():
        nonlocal should_fail
        gateway_url = "http://gateway:8010/v1"
        exec_token = "syn_exec_v1.ingest-token"
        observations = NS(session="sess-ingest", publish=AsyncMock())
        provider = TracerProvider()
        provider.add_span_processor(SummarySpanProcessor())
        tracer = provider.get_tracer("test-ingest")
        agent = NS(
            name="测试助手",
            state=NS(session_id="sess-ingest", reply_id="reply-1"),
        )
        gw_mw = GatewayModelOnly(gateway_url, session_id="sess-ingest")
        turn_mw = TurnObservability(
            observations, tracing=True, gateway_url=gateway_url
        )

        async def run_turn():
            with tracer.start_as_current_span(
                "invoke_agent 测试助手",
                attributes={
                    "gen_ai.operation.name": "invoke_agent",
                    "gen_ai.agent.name": "测试助手",
                },
            ):
                with tracer.start_as_current_span(
                    "chat gpt-4.1",
                    attributes={
                        "gen_ai.operation.name": "chat",
                        "gen_ai.request.model": "gpt-4.1",
                        "gen_ai.usage.input_tokens": 11,
                        "gen_ai.usage.output_tokens": 7,
                    },
                ):
                    await gw_mw.on_model_call(
                        agent,
                        {
                            "current_model": NS(
                                credential=OpenAICredential(
                                    api_key=exec_token, base_url=gateway_url
                                )
                            )
                        },
                        AsyncMock(return_value="done"),
                    )
            yield ReplyStartEvent(
                reply_id="reply-1", session_id="sess-ingest", name=agent.name
            )

        events = [e async for e in turn_mw.on_reply(agent, {}, run_turn)]
        assert len(events) == 1
        assert len(posted) == 1
        assert client_options == [{"timeout": 3.0, "trust_env": False}]
        req = posted[0]
        assert req["url"] == "http://gateway:8010/v1/traces/spans"
        assert req["headers"] == {"Authorization": f"Bearer {exec_token}"}
        body = req["json"]
        assert len(body["trace_id"]) == 32
        assert body["session_id"] == "sess-ingest"
        assert body["agent_name"] == "测试助手"
        assert body["reply_id"] == "reply-1"
        assert [s["operation"] for s in body["spans"]] == ["invoke_agent", "chat"]
        chat_span = body["spans"][1]
        assert chat_span["attributes"]["model"] == "gpt-4.1"
        assert chat_span["attributes"]["input_tokens"] == 11
        assert chat_span["attributes"]["output_tokens"] == 7
        assert chat_span["attributes"]["cache_read_tokens"] == 0
        assert chat_span["gateway_request_id"] is None

        # Network errors must never interrupt the reply
        should_fail = True
        events_after_fail = [e async for e in turn_mw.on_reply(agent, {}, run_turn)]
        assert len(events_after_fail) == 1
        observations.publish.assert_any_await(
            "turn", {"reply_id": "reply-1", "status": "completed"}
        )

    asyncio.run(check())


def test_ingest_spans_coerces_null_or_negative_times_and_caps_lengths(monkeypatch):
    from extensions import agent_features

    posted: list[dict] = []

    class _FakeAsyncClient:
        def __init__(self, *, timeout, trust_env):
            _ = (timeout, trust_env)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return False

        async def post(self, url, *, json, headers):
            posted.append({"url": url, "json": json, "headers": headers})
            return NS(status_code=200)

    monkeypatch.setattr(agent_features.httpx, "AsyncClient", _FakeAsyncClient)

    async def check():
        turn_mw = TurnObservability(
            NS(session="s", publish=AsyncMock()),
            tracing=True,
            gateway_url="http://gateway:8010/v1",
        )
        await turn_mw._ingest_spans(
            trace_id="b" * 32,
            session_id="s" * 200,
            agent_name="测" * 100,
            reply_id="r" * 120,
            spans=[
                {
                    "id": "1" * 16,
                    "parent_id": None,
                    "operation": "execute_tool",
                    "name": "n" * 240,
                    "status": "ok",
                    "start_time_ms": None,
                    "end_time_ms": -5,
                    "duration_ms": -10,
                }
            ],
            token="syn_exec_v1.test",
        )

    asyncio.run(check())
    assert len(posted) == 1
    body = posted[0]["json"]
    assert len(body["session_id"]) == 120
    assert len(body["agent_name"]) == 80
    assert len(body["reply_id"]) == 80
    span = body["spans"][0]
    assert len(span["name"]) == 160
    assert span["start_time_ms"] == 0
    assert span["end_time_ms"] == 0
    assert span["duration_ms"] == 0

    # Also verify SummarySpanProcessor caps gen_ai.agent.name at 80 and span.name at 160
    provider = TracerProvider()
    provider.add_span_processor(SummarySpanProcessor())
    tracer = provider.get_tracer("test-caps")
    spans: list[dict] = []
    meta: dict = {"agent_name": ""}
    s_tok = _active_spans.set(spans)
    m_tok = _active_turn_meta.set(meta)
    try:
        with tracer.start_as_current_span(
            "x" * 240,
            attributes={
                "gen_ai.operation.name": "invoke_agent",
                "gen_ai.agent.name": "测" * 120,
            },
        ):
            pass
    finally:
        _active_turn_meta.reset(m_tok)
        _active_spans.reset(s_tok)

    assert len(meta["agent_name"]) == 80
    assert len(spans[0]["name"]) == 160
