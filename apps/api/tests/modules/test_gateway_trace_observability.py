from __future__ import annotations

import asyncio
import json
import urllib.parse
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.modules.gateway.application import admin_service, routing_service
from app.modules.gateway.application.schemas import (
    TraceSpanAttributesIn,
    TraceSpanIn,
    TraceSpanIngestRequest,
)
from app.modules.gateway.domain.context_analyzer import extract_turn_summary
from app.modules.gateway.domain.crypto import generate_api_key
from app.modules.gateway.infrastructure.models import (
    ApiKey,
    GatewayBase,
    GatewayRequest,
    Provider,
    RedactionConfig,
    RedactionRule,
    RequestAttempt,
    TraceSpan,
)
from app.modules.gateway.infrastructure.seed import BUILTIN_RULES
from app.modules.gateway.interfaces import internal_admin_routes, openai_routes
from app.modules.gateway.standalone_app import app as standalone_gateway_app


def _make_sqlite_engine():
    return create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
        execution_options={"schema_translate_map": {"gateway": None}},
    )


def _seed_tenant(
    engine,
    tenant_id: uuid.UUID,
    *,
    workspace_id: uuid.UUID | None = None,
    redaction_enabled: bool = True,
) -> tuple[str, ApiKey, Provider]:
    raw_key, key_prefix, key_hash = generate_api_key()
    with Session(engine, expire_on_commit=False) as db:
        db.add(
            RedactionConfig(
                tenant_id=tenant_id,
                enabled=redaction_enabled,
                fail_closed=True,
                ttl_seconds=600,
                hmac_salt=f"salt-{tenant_id}",
                semantic_pii_url="",
            )
        )
        for rule in BUILTIN_RULES:
            db.add(
                RedactionRule(
                    tenant_id=tenant_id,
                    name=rule["name"],
                    category=rule["category"],
                    pattern=rule["pattern"],
                    placeholder_prefix=rule["placeholder_prefix"],
                    validator=rule.get("validator", ""),
                    enabled=True,
                    is_builtin=True,
                    description=rule.get("description", ""),
                )
            )
        provider = Provider(
            tenant_id=tenant_id,
            name="Mock Primary",
            slug="mock-primary",
            vendor="openai",
            protocol="mock",
            base_url="mock://primary.local/v1",
            api_key_encrypted="",
            api_key_masked="",
            models=["mock-gpt"],
            enabled=True,
            extra_config={"latency_ms": 1},
        )
        api_key = ApiKey(
            tenant_id=tenant_id,
            workspace_id=workspace_id,
            name="Obs Key",
            key_prefix=key_prefix,
            key_hash=key_hash,
            enabled=True,
            allowed_groups=[],
            rate_limit_rpm=1000,
        )
        db.add(provider)
        db.add(api_key)
        db.commit()
        db.refresh(provider)
        db.refresh(api_key)
        return raw_key, api_key, provider


def test_header_parsing_agent_name_and_traceparent() -> None:
    assert openai_routes._resolve_session_id("  sess-123  ", {"user": "u1"}) == "sess-123"
    assert openai_routes._resolve_session_id(None, {"user": "  user-42  "}) == "user-42"
    assert openai_routes._resolve_session_id("", {}) == "default"
    assert len(openai_routes._resolve_session_id("s" * 200, {})) == 120

    encoded_zh = urllib.parse.quote("测试助手")
    assert openai_routes._decode_agent_name(encoded_zh) == "测试助手"
    assert openai_routes._decode_agent_name("plain-agent") == "plain-agent"
    assert len(openai_routes._decode_agent_name("a" * 120)) == 80

    # W3C traceparent fallback when X-Trace-Id / X-Span-Id absent
    tp = "00-4BF92F3577B34DA6A3CE929D0E0E4736-00F067AA0BA902B7-01"
    tid, sid, psid, rid = openai_routes._resolve_trace_context(
        None, None, "parent-01", "reply-9", tp
    )
    assert tid == "4bf92f3577b34da6a3ce929d0e0e4736"
    assert sid == "00f067aa0ba902b7"
    assert psid == "parent-01"
    assert rid == "reply-9"

    # Explicit X-Trace-Id / X-Span-Id override traceparent
    tid2, sid2, psid2, rid2 = openai_routes._resolve_trace_context(
        "custom-trace_1:a", "custom-span-2", "bad\nparent", "r" * 100, tp
    )
    assert tid2 == "custom-trace_1:a"
    assert sid2 == "custom-span-2"
    assert psid2 is None
    assert rid2 == "r" * 80

    # Invalid trace/span IDs rejected while falling back to traceparent
    tid3, sid3, _, _ = openai_routes._resolve_trace_context(
        "bad id with space", "x" * 65, None, None, tp
    )
    assert tid3 == "4bf92f3577b34da6a3ce929d0e0e4736"
    assert sid3 == "00f067aa0ba902b7"


def test_extract_turn_summary_delta_and_truncation() -> None:
    payload = {
        "model": "mock-gpt",
        "tools": [
            {"type": "function", "function": {"name": "Read"}},
            {"type": "function", "function": {"name": "Write"}},
        ],
        "messages": [
            {"role": "system", "content": "System instructions"},
            {"role": "user", "content": "Old user prompt"},
            {"role": "assistant", "content": "Old assistant reply"},
            *[
                {
                    "role": "tool",
                    "name": f"Tool{i}",
                    "tool_call_id": f"call_{i}",
                    "content": f"res-{i}-" + ("x" * 1200),
                }
                for i in range(10)
            ],
            {"role": "user", "content": "Latest user turn"},
        ],
    }
    summary = extract_turn_summary(
        payload,
        output_text="o" * 2500,
        reasoning_text="r" * 1500,
        tool_calls=[
            {
                "id": "call_out_1",
                "type": "function",
                "function": {"name": "Read", "arguments": "a" * 800},
            }
        ],
        finish_reason="tool_calls",
    )
    assert summary["message_count"] == 14
    assert summary["tool_definition_count"] == 2
    assert len(summary["input_delta"]) == 8
    assert summary["input_delta"][-1]["role"] == "user"
    assert summary["input_delta"][-1]["preview"] == "Latest user turn"
    assert len(summary["input_delta"][0]["preview"]) == 1000
    assert summary["input_delta"][0]["tool_call_id"] == "call_3"
    assert len(summary["output_preview"]) == 2000
    assert len(summary["reasoning_preview"]) == 1000
    assert len(summary["tool_calls"][0]["arguments_preview"]) == 500
    assert summary["tool_calls"][0]["name"] == "Read"
    assert summary["finish_reason"] == "tool_calls"

    # Without any assistant message, input_delta picks the last non-system message
    no_asst = extract_turn_summary(
        {
            "messages": [
                {"role": "system", "content": "sys"},
                {"role": "user", "content": "first"},
                {"role": "user", "content": "second"},
            ]
        }
    )
    assert len(no_asst["input_delta"]) == 1
    assert no_asst["input_delta"][0]["preview"] == "second"


def test_non_stream_and_stream_turn_summary_never_leak_unredacted_pii(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    eng = _make_sqlite_engine()
    GatewayBase.metadata.create_all(eng)
    tenant_id = uuid.uuid4()
    _, api_key, _ = _seed_tenant(eng, tenant_id, redaction_enabled=True)

    secret_email = "alice.secret@example.com"
    secret_token = "sk-proj-supersecret1234567890"
    trace_id = "a" * 32

    # 1. Non-stream chat: mock returns echoed placeholders in content, reasoning_content, and tool_calls
    async def _fake_non_stream(_cand, redacted_payload):
        user_content = redacted_payload["messages"][-1]["content"]
        assert secret_email not in user_content
        assert secret_token not in user_content
        return {
            "id": "chatcmpl-nonstream",
            "object": "chat.completion",
            "created": 1735200000,
            "model": "mock-gpt",
            "choices": [
                {
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "content": f"Echo: {user_content}",
                        "reasoning_content": f"Thinking about {user_content}",
                        "tool_calls": [
                            {
                                "id": "call_ns_1",
                                "type": "function",
                                "function": {
                                    "name": "Lookup",
                                    "arguments": json.dumps({"text": user_content}),
                                },
                            }
                        ],
                    },
                    "finish_reason": "tool_calls",
                }
            ],
            "usage": {"prompt_tokens": 20, "completion_tokens": 15, "total_tokens": 35},
        }

    monkeypatch.setattr(routing_service, "call_upstream_non_stream", _fake_non_stream)

    with Session(eng, expire_on_commit=False) as db:
        db.info["gateway_tenant_id"] = tenant_id
        res = asyncio.run(
            routing_service.execute_non_stream_chat(
                db,
                tenant_id,
                {
                    "model": "mock-primary/mock-gpt",
                    "messages": [
                        {
                            "role": "user",
                            "content": f"Reach {secret_email} with key {secret_token}",
                        }
                    ],
                },
                api_key,
                "sess-redaction",
                "测试Agent",
                trace_id=trace_id,
                span_id="1" * 16,
                parent_span_id="0" * 16,
                reply_id="reply-ns",
            )
        )
        req_id_ns = res["request_id"]
        # Caller receives unredacted text
        assert secret_email in res["response"]["choices"][0]["message"]["content"]
        assert secret_token in res["response"]["choices"][0]["message"]["content"]

    with Session(eng) as check_db:
        row_ns = check_db.query(GatewayRequest).filter_by(id=req_id_ns).one()
        assert row_ns.trace_id == trace_id
        assert row_ns.span_id == "1" * 16
        assert row_ns.parent_span_id == "0" * 16
        assert row_ns.reply_id == "reply-ns"
        assert row_ns.agent_name == "测试Agent"
        ts_json = json.dumps(row_ns.turn_summary, ensure_ascii=False)
        assert secret_email not in ts_json
        assert secret_token not in ts_json
        assert "__SYNAPSE_" in row_ns.turn_summary["output_preview"]
        assert "__SYNAPSE_" in row_ns.turn_summary["reasoning_preview"]
        assert row_ns.turn_summary["tool_calls"][0]["name"] == "Lookup"
        assert "__SYNAPSE_" in row_ns.turn_summary["tool_calls"][0]["arguments_preview"]
        assert row_ns.turn_summary["finish_reason"] == "tool_calls"

    # 2. Streaming chat: chunks carry redacted placeholders split across deltas
    stream_email = "bob.stream@example.com"

    async def _fake_stream(_cand, redacted_payload):
        user_content = redacted_payload["messages"][-1]["content"]
        assert stream_email not in user_content
        mid = len(user_content) // 2
        yield {
            "id": "chatcmpl-stream",
            "object": "chat.completion.chunk",
            "model": "mock-gpt",
            "choices": [
                {
                    "index": 0,
                    "delta": {
                        "content": user_content[:mid],
                        "reasoning_content": f"Check {user_content}",
                        "tool_calls": [
                            {
                                "index": 0,
                                "id": "call_st_1",
                                "function": {"name": "Read", "arguments": '{"target":"'},
                            }
                        ],
                    },
                    "finish_reason": None,
                }
            ],
        }
        yield {
            "id": "chatcmpl-stream",
            "object": "chat.completion.chunk",
            "model": "mock-gpt",
            "choices": [
                {
                    "index": 0,
                    "delta": {
                        "content": user_content[mid:],
                        "tool_calls": [
                            {
                                "index": 0,
                                "function": {"arguments": f'{user_content}"}}'},
                            }
                        ],
                    },
                    "finish_reason": "tool_calls",
                }
            ],
            "usage": {"prompt_tokens": 18, "completion_tokens": 12, "total_tokens": 30},
        }

    monkeypatch.setattr(routing_service, "call_upstream_stream", _fake_stream)

    async def _run_stream():
        with Session(eng, expire_on_commit=False) as db:
            db.info["gateway_tenant_id"] = tenant_id
            headers, gen = await routing_service.prepare_stream_chat(
                db,
                tenant_id,
                {
                    "model": "mock-primary/mock-gpt",
                    "stream": True,
                    "messages": [
                        {"role": "user", "content": f"Notify {stream_email}"}
                    ],
                },
                api_key,
                "sess-redaction",
                "测试Agent",
                trace_id=trace_id,
                span_id="2" * 16,
            )
            sse_chunks = [chunk async for chunk in gen]
            return headers["X-Gateway-Request-Id"], sse_chunks

    req_id_st, sse_chunks = asyncio.run(_run_stream())
    emitted_text = ""
    for line in sse_chunks:
        if line.startswith("data: ") and not line.strip().endswith("[DONE]"):
            evt = json.loads(line[6:])
            delta = (evt.get("choices") or [{}])[0].get("delta") or {}
            if delta.get("content"):
                emitted_text += delta["content"]
    # Caller DOES get unredacted email in SSE stream
    assert stream_email in emitted_text

    with Session(eng) as check_db:
        row_st = check_db.query(GatewayRequest).filter_by(id=req_id_st).one()
        ts_st_json = json.dumps(row_st.turn_summary, ensure_ascii=False)
        assert stream_email not in ts_st_json
        assert "__SYNAPSE_" in row_st.turn_summary["output_preview"]
        assert "__SYNAPSE_" in row_st.turn_summary["reasoning_preview"]
        assert row_st.turn_summary["finish_reason"] == "tool_calls"
        assert len(row_st.turn_summary["tool_calls"]) == 1
        assert row_st.turn_summary["tool_calls"][0]["id"] == "call_st_1"
        assert row_st.turn_summary["tool_calls"][0]["name"] == "Read"
        assert "__SYNAPSE_" in row_st.turn_summary["tool_calls"][0]["arguments_preview"]


def test_span_ingest_upsert_redaction_linking_traces_and_context(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    eng = _make_sqlite_engine()
    GatewayBase.metadata.create_all(eng)
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    ws_id = uuid.uuid4()
    raw_key_a, api_key_a, _ = _seed_tenant(
        eng, tenant_a, workspace_id=ws_id, redaction_enabled=True
    )
    _seed_tenant(eng, tenant_b, redaction_enabled=True)

    @contextmanager
    def _fake_session(tid: uuid.UUID):
        with Session(eng, expire_on_commit=False) as db:
            db.info["gateway_tenant_id"] = tid
            try:
                yield db
            except Exception:
                db.rollback()
                raise

    def _fake_resolve_tenant(key_hash: str):
        with Session(eng) as db:
            row = (
                db.query(ApiKey.tenant_id)
                .filter(ApiKey.key_hash == key_hash, ApiKey.enabled.is_(True))
                .first()
            )
            return row[0] if row else None

    monkeypatch.setattr(openai_routes, "gateway_tenant_session", _fake_session)
    monkeypatch.setattr(openai_routes, "resolve_api_key_tenant_id", _fake_resolve_tenant)
    monkeypatch.setattr(internal_admin_routes, "gateway_tenant_session", _fake_session)

    now = datetime.now(UTC)
    base_ms = int(now.timestamp() * 1000)
    otel_trace_id = "f" * 32
    root_span_id = "a0" * 8
    chat_span_id = "b0" * 8
    tool_span_id = "c0" * 8

    # Seed linked request, unmatched request on same trace_id, and legacy request with attempts
    with Session(eng) as db:
        req_linked = GatewayRequest(
            id="req_linked_1",
            tenant_id=tenant_a,
            workspace_id=ws_id,
            api_key_id=api_key_a.id,
            api_key_name=api_key_a.name,
            session_id="sess-otel",
            agent_name="测试助手",
            trace_id=otel_trace_id,
            span_id=chat_span_id,
            parent_span_id=root_span_id,
            reply_id="reply-otel-1",
            requested_model="mock-gpt",
            final_provider_slug="mock-primary",
            final_model="mock-gpt",
            status="succeeded",
            http_status=200,
            redaction_count=2,
            prompt_tokens=120,
            completion_tokens=45,
            total_tokens=165,
            cache_read_tokens=40,
            latency_ms=320,
            ttft_ms=110,
            tps=42.5,
            turn_summary={
                "input_delta": [{"role": "user", "name": None, "tool_call_id": None, "preview": "Inspect file", "tokens": 5}],
                "output_preview": "Calling Read tool",
                "reasoning_preview": None,
                "tool_calls": [{"id": "call_1", "name": "Read", "arguments_preview": "{}"}],
                "finish_reason": "tool_calls",
                "message_count": 2,
                "tool_definition_count": 1,
            },
            created_at=now - timedelta(seconds=10),
        )
        req_unmatched = GatewayRequest(
            id="req_unmatched_2",
            tenant_id=tenant_a,
            workspace_id=ws_id,
            api_key_id=api_key_a.id,
            api_key_name=api_key_a.name,
            session_id="sess-otel",
            agent_name="测试助手",
            trace_id=otel_trace_id,
            span_id="d0" * 8,
            parent_span_id=root_span_id,
            reply_id="reply-otel-1",
            requested_model="mock-gpt",
            final_provider_slug="mock-primary",
            final_model="mock-gpt",
            status="succeeded",
            http_status=200,
            prompt_tokens=80,
            completion_tokens=20,
            total_tokens=100,
            latency_ms=200,
            turn_summary={
                "input_delta": [{"role": "tool", "name": "Read", "tool_call_id": "call_1", "preview": "file content", "tokens": 4}],
                "output_preview": "Done reading file",
                "reasoning_preview": None,
                "tool_calls": [],
                "finish_reason": "stop",
                "message_count": 4,
                "tool_definition_count": 1,
            },
            created_at=now - timedelta(seconds=8),
        )
        req_legacy = GatewayRequest(
            id="req_legacy_3",
            tenant_id=tenant_a,
            workspace_id=ws_id,
            api_key_id=api_key_a.id,
            api_key_name=api_key_a.name,
            session_id="sess-legacy",
            agent_name="legacy-bot",
            requested_model="group-fast",
            final_provider_slug="backup",
            final_model="gpt-4o-mini",
            status="succeeded",
            http_status=200,
            redaction_count=1,
            prompt_tokens=50,
            completion_tokens=25,
            total_tokens=75,
            latency_ms=540,
            ttft_ms=150,
            tps=30.0,
            error_message=None,
            turn_summary={
                "input_delta": [{"role": "user", "name": None, "tool_call_id": None, "preview": "Legacy hello", "tokens": 3}],
                "output_preview": "Legacy reply",
                "reasoning_preview": None,
                "tool_calls": [],
                "finish_reason": "stop",
                "message_count": 1,
                "tool_definition_count": 0,
            },
            created_at=now - timedelta(seconds=2),
        )
        db.add_all([req_linked, req_unmatched, req_legacy])
        db.flush()
        db.add_all(
            [
                RequestAttempt(
                    tenant_id=tenant_a,
                    request_id=req_legacy.id,
                    attempt_index=1,
                    provider_slug="primary",
                    provider_name="Primary",
                    model_id="gpt-4o",
                    status="failed",
                    http_status=429,
                    latency_ms=120,
                    error_type="rate_limit_error",
                    error_message="429 too many requests",
                    created_at=now - timedelta(seconds=2),
                ),
                RequestAttempt(
                    tenant_id=tenant_a,
                    request_id=req_legacy.id,
                    attempt_index=2,
                    provider_slug="backup",
                    provider_name="Backup",
                    model_id="gpt-4o-mini",
                    status="succeeded",
                    http_status=200,
                    latency_ms=420,
                    created_at=now - timedelta(seconds=1),
                ),
            ]
        )
        db.commit()

    client = TestClient(standalone_gateway_app)

    # Unauthenticated ingest fails with 401
    resp_401 = client.post(
        "/v1/traces/spans",
        json={"trace_id": otel_trace_id, "spans": []},
    )
    assert resp_401.status_code == 401

    # Workspace mismatch fails with 403
    resp_403 = client.post(
        "/v1/traces/spans",
        headers={
            "Authorization": f"Bearer {raw_key_a}",
            "X-Synapse-Key-Workspace": str(uuid.uuid4()),
        },
        json={"trace_id": otel_trace_id, "spans": []},
    )
    assert resp_403.status_code == 403

    # Ingest spans via POST /v1/traces/spans (chat omits gateway_request_id -> auto-link)
    ingest_payload = {
        "trace_id": otel_trace_id,
        "session_id": "sess-otel",
        "agent_name": "测试助手",
        "reply_id": "reply-otel-1",
        "spans": [
            {
                "span_id": root_span_id,
                "parent_span_id": None,
                "operation": "invoke_agent",
                "name": "测试助手",
                "status": "ok",
                "start_time_ms": base_ms - 10_000,
                "end_time_ms": base_ms - 7_000,
                "duration_ms": 3000,
                "attributes": {},
            },
            {
                "span_id": chat_span_id,
                "parent_span_id": root_span_id,
                "operation": "chat",
                "name": "chat mock-gpt",
                "status": "unset",
                "start_time_ms": base_ms - 9_900,
                "end_time_ms": base_ms - 9_580,
                "duration_ms": 320,
                "attributes": {"model": "mock-gpt"},
            },
            {
                "span_id": tool_span_id,
                "parent_span_id": root_span_id,
                "operation": "execute_tool",
                "name": "Read",
                "status": "ok",
                "start_time_ms": base_ms - 9_500,
                "end_time_ms": base_ms - 9_400,
                "duration_ms": 100,
                "attributes": {
                    "tool_name": "Read",
                    "tool_call_id": "call_1",
                    "arguments_preview": "path=secret@corp.local",
                    "result_preview": "token=sk-proj-toolsecret1234567890",
                    "error_message": "contact ops@corp.local",
                },
            },
        ],
    }
    resp_ing = client.post(
        "/v1/traces/spans",
        headers={"Authorization": f"Bearer {raw_key_a}"},
        json=ingest_payload,
    )
    assert resp_ing.status_code == 200, resp_ing.text
    assert resp_ing.json() == {"ingested": 3}

    # Re-ingest (upsert) updated tool span; chat span omits gateway_request_id again and preserves link
    ingest_payload["spans"][2]["duration_ms"] = 180
    resp_upsert = client.post(
        "/v1/traces/spans",
        headers={"Authorization": f"Bearer {raw_key_a}"},
        json=ingest_payload,
    )
    assert resp_upsert.status_code == 200

    with Session(eng) as db:
        rows = db.query(TraceSpan).filter_by(tenant_id=tenant_a, trace_id=otel_trace_id).all()
        assert len(rows) == 3
        by_sid = {r.span_id: r for r in rows}
        assert by_sid[chat_span_id].gateway_request_id == "req_linked_1"
        tool_row = by_sid[tool_span_id]
        assert tool_row.duration_ms == 180
        assert "secret@corp.local" not in tool_row.attributes["arguments_preview"]
        assert "sk-proj-toolsecret1234567890" not in tool_row.attributes["result_preview"]
        assert "ops@corp.local" not in tool_row.attributes["error_message"]
        assert "__SYNAPSE_" in tool_row.attributes["arguments_preview"]

    # Query GET /internal/admin/usage/traces
    headers_a = {
        "X-Gateway-Internal-Secret": settings.GATEWAY_INTERNAL_SECRET,
        "X-Tenant-ID": str(tenant_a),
    }
    headers_b = {
        "X-Gateway-Internal-Secret": settings.GATEWAY_INTERNAL_SECRET,
        "X-Tenant-ID": str(tenant_b),
    }
    traces_resp = client.get("/internal/admin/usage/traces", headers=headers_a)
    assert traces_resp.status_code == 200, traces_resp.text
    data = traces_resp.json()
    assert data["total_traces"] == 2
    assert data["total_llm_calls"] == 3
    assert data["total_tool_calls"] == 1
    assert data["error_traces"] == 0

    # Newest first: legacy request (now-2s) comes before OTel trace (now-10s)
    assert data["traces"][0]["trace_id"] == "req_legacy_3"
    assert data["traces"][0]["synthetic"] is True
    assert data["traces"][0]["span_count"] == 3  # gateway_request + 2 attempts
    assert {s["operation"] for s in data["traces"][0]["spans"]} == {
        "gateway_request",
        "attempt",
    }

    otel_trace = data["traces"][1]
    assert otel_trace["trace_id"] == otel_trace_id
    assert otel_trace["synthetic"] is False
    assert otel_trace["agent_name"] == "测试助手"
    assert otel_trace["llm_calls"] == 2  # chat span + attached unmatched req
    assert otel_trace["tool_calls"] == 1
    assert otel_trace["prompt_tokens"] == 200
    assert otel_trace["completion_tokens"] == 65
    assert otel_trace["total_tokens"] == 265
    assert otel_trace["tool_names"] == ["Read"]
    assert otel_trace["user_preview"] == "Inspect file"
    assert otel_trace["output_preview"] == "Done reading file"
    assert otel_trace["latest_request_id"] == "req_unmatched_2"

    chat_span_out = next(s for s in otel_trace["spans"] if s["span_id"] == chat_span_id)
    assert chat_span_out["gateway_request_id"] == "req_linked_1"
    assert chat_span_out["ttft_ms"] == 110
    assert chat_span_out["tps"] == 42.5
    assert chat_span_out["redaction_count"] == 2
    assert chat_span_out["status"] == "ok"
    assert chat_span_out["turn_summary"]["output_preview"] == "Calling Read tool"

    # Tenant B isolation
    traces_b = client.get("/internal/admin/usage/traces", headers=headers_b)
    assert traces_b.status_code == 200
    assert traces_b.json()["total_traces"] == 0

    # Filters
    filtered_agent = client.get(
        "/internal/admin/usage/traces",
        headers=headers_a,
        params={"agent": "测试助手"},
    ).json()
    assert filtered_agent["total_traces"] == 1
    assert filtered_agent["traces"][0]["trace_id"] == otel_trace_id

    # ContextTurnPointOut extended fields
    with Session(eng) as db:
        ctx_out = admin_service.get_usage_context(db, tenant_a, period="7d")
        legacy_sess = next(s for s in ctx_out.sessions if s.session_id == "sess-legacy")
        pt = legacy_sess.series[0]
        assert pt.attempt_count == 2
        assert pt.ttft_ms == 150
        assert pt.tps == 30.0
        assert pt.redaction_count == 1
        assert pt.turn_summary is not None
        assert pt.turn_summary["output_preview"] == "Legacy reply"

        otel_sess = next(s for s in ctx_out.sessions if s.session_id == "sess-otel")
        pt0 = otel_sess.series[0]
        assert pt0.trace_id == otel_trace_id
        assert pt0.span_id == chat_span_id
        assert pt0.parent_span_id == root_span_id
        assert pt0.reply_id == "reply-otel-1"

    # Internal admin ingest endpoint works too
    ing_internal = client.post(
        "/internal/admin/traces/spans",
        headers=headers_a,
        json=TraceSpanIngestRequest(
            trace_id="e" * 32,
            session_id="s-int",
            agent_name="internal-bot",
            spans=[
                TraceSpanIn(
                    span_id="9" * 16,
                    operation="invoke_agent",
                    name="internal-bot",
                    status="ok",
                    start_time_ms=base_ms,
                    end_time_ms=base_ms + 50,
                    attributes=TraceSpanAttributesIn(),
                )
            ],
        ).model_dump(),
    )
    assert ing_internal.status_code == 200
    assert ing_internal.json() == {"ingested": 1}


def test_ingest_trace_spans_workspace_isolation_autolink_and_redaction_failsafe(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    eng = _make_sqlite_engine()
    GatewayBase.metadata.create_all(eng)
    tenant_id = uuid.uuid4()
    ws_a = uuid.uuid4()
    ws_b = uuid.uuid4()
    raw_key_a, api_key_a, _ = _seed_tenant(
        eng, tenant_id, workspace_id=ws_a, redaction_enabled=True
    )
    raw_key_b, key_b_prefix, key_b_hash = generate_api_key()
    with Session(eng, expire_on_commit=False) as db:
        api_key_b = ApiKey(
            tenant_id=tenant_id,
            workspace_id=ws_b,
            name="WS B Key",
            key_prefix=key_b_prefix,
            key_hash=key_b_hash,
            enabled=True,
            allowed_groups=[],
            rate_limit_rpm=1000,
        )
        db.add(api_key_b)
        db.commit()
        db.refresh(api_key_b)

    @contextmanager
    def _fake_session(tid: uuid.UUID):
        with Session(eng, expire_on_commit=False) as db:
            db.info["gateway_tenant_id"] = tid
            try:
                yield db
            except Exception:
                db.rollback()
                raise

    def _fake_resolve_tenant(key_hash: str):
        with Session(eng) as db:
            row = (
                db.query(ApiKey.tenant_id)
                .filter(ApiKey.key_hash == key_hash, ApiKey.enabled.is_(True))
                .first()
            )
            return row[0] if row else None

    monkeypatch.setattr(openai_routes, "gateway_tenant_session", _fake_session)
    monkeypatch.setattr(openai_routes, "resolve_api_key_tenant_id", _fake_resolve_tenant)

    trace_id = "1" * 32
    span_id = "2" * 16
    now = datetime.now(UTC)
    base_ms = int(now.timestamp() * 1000)

    # Seed duplicate (tenant_id, trace_id, span_id) requests in ws_a (old + new) and ws_b (newest)
    with Session(eng) as db:
        db.add_all(
            [
                GatewayRequest(
                    id="req_wsa_old",
                    tenant_id=tenant_id,
                    workspace_id=ws_a,
                    api_key_id=api_key_a.id,
                    api_key_name=api_key_a.name,
                    trace_id=trace_id,
                    span_id=span_id,
                    requested_model="mock-gpt",
                    status="succeeded",
                    created_at=now - timedelta(seconds=30),
                ),
                GatewayRequest(
                    id="req_wsa_new",
                    tenant_id=tenant_id,
                    workspace_id=ws_a,
                    api_key_id=api_key_a.id,
                    api_key_name=api_key_a.name,
                    trace_id=trace_id,
                    span_id=span_id,
                    requested_model="mock-gpt",
                    status="succeeded",
                    created_at=now - timedelta(seconds=10),
                ),
                GatewayRequest(
                    id="req_wsb_newest",
                    tenant_id=tenant_id,
                    workspace_id=ws_b,
                    api_key_id=api_key_b.id,
                    api_key_name=api_key_b.name,
                    trace_id=trace_id,
                    span_id=span_id,
                    requested_model="mock-gpt",
                    status="succeeded",
                    created_at=now - timedelta(seconds=1),
                ),
            ]
        )
        db.commit()

    client = TestClient(standalone_gateway_app)

    # 1. Workspace A ingests chat span without gateway_request_id -> picks newest ws_a request (no MultipleResultsFound, no cross-ws link)
    payload = {
        "trace_id": trace_id,
        "session_id": "sess-ws-iso",
        "agent_name": "ws-a-bot",
        "spans": [
            {
                "span_id": span_id,
                "operation": "chat",
                "name": "chat mock-gpt",
                "status": "ok",
                "start_time_ms": base_ms - 10_000,
                "end_time_ms": base_ms - 9_500,
                "duration_ms": 500,
                "attributes": {"model": "mock-gpt"},
            }
        ],
    }
    resp_a = client.post(
        "/v1/traces/spans",
        headers={"Authorization": f"Bearer {raw_key_a}"},
        json=payload,
    )
    assert resp_a.status_code == 200, resp_a.text
    with Session(eng) as db:
        row = db.query(TraceSpan).filter_by(tenant_id=tenant_id, trace_id=trace_id, span_id=span_id).one()
        assert row.workspace_id == ws_a
        assert row.gateway_request_id == "req_wsa_new"
        assert row.name == "chat mock-gpt"

    # 2. Workspace B tries to overwrite workspace A's span -> 403 and ws_a row untouched
    evil_payload = {
        **payload,
        "agent_name": "ws-b-bot",
        "spans": [{**payload["spans"][0], "name": "overwritten", "duration_ms": 9999}],
    }
    resp_b = client.post(
        "/v1/traces/spans",
        headers={"Authorization": f"Bearer {raw_key_b}"},
        json=evil_payload,
    )
    assert resp_b.status_code == 403, resp_b.text
    with Session(eng) as db:
        row = db.query(TraceSpan).filter_by(tenant_id=tenant_id, trace_id=trace_id, span_id=span_id).one()
        assert row.workspace_id == ws_a
        assert row.agent_name == "ws-a-bot"
        assert row.name == "chat mock-gpt"
        assert row.duration_ms == 500

    # 3. Redaction failure replaces preview fields with "[redaction unavailable]" instead of persisting raw PII
    class _BrokenEngine:
        def redact_text(self, _text: str, _scope: str):
            raise RuntimeError("boom")

    monkeypatch.setattr(
        admin_service, "build_redaction_engine", lambda _db, _tid: (True, _BrokenEngine())
    )
    tool_span_id = "3" * 16
    with Session(eng, expire_on_commit=False) as db:
        db.info["gateway_tenant_id"] = tenant_id
        ingested = admin_service.ingest_trace_spans(
            db,
            tenant_id,
            TraceSpanIngestRequest(
                trace_id=trace_id,
                session_id="sess-ws-iso",
                agent_name="ws-a-bot",
                spans=[
                    TraceSpanIn(
                        span_id=tool_span_id,
                        operation="execute_tool",
                        name="Read",
                        status="error",
                        start_time_ms=base_ms,
                        end_time_ms=base_ms + 20,
                        attributes=TraceSpanAttributesIn(
                            tool_name="Read",
                            arguments_preview="raw-secret@corp.local",
                            result_preview="sk-proj-rawsecret9876543210",
                            error_message="token=Bearer abcdef123456",
                        ),
                    )
                ],
            ),
            workspace_id=ws_a,
        )
        assert ingested == 1
    with Session(eng) as db:
        tool_row = (
            db.query(TraceSpan)
            .filter_by(tenant_id=tenant_id, trace_id=trace_id, span_id=tool_span_id)
            .one()
        )
        assert tool_row.attributes["arguments_preview"] == "[redaction unavailable]"
        assert tool_row.attributes["result_preview"] == "[redaction unavailable]"
        assert tool_row.attributes["error_message"] == "[redaction unavailable]"
