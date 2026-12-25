from __future__ import annotations

import json
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.config import settings
from app.modules.gateway.domain.balance import parse_vendor_balance
from app.modules.gateway.domain.context_analyzer import (
    analyze_prompt_context,
    compute_health,
    estimate_headroom_turns,
)
from app.modules.gateway.domain.redaction import (
    RedactionEngine,
    StreamUnredactor,
)
from app.modules.gateway.infrastructure.database import (
    commit_and_rebind,
    gateway_tenant_session,
    get_gateway_engine,
)
from app.modules.gateway.infrastructure.redis_store import GatewayRedisRuntimeState
from app.modules.gateway.infrastructure.seed import (
    BUILTIN_RULES,
    ensure_tenant_gateway_defaults,
)
from app.modules.gateway.standalone_app import app as standalone_gateway_app


def test_tenant_rls_rebinds_only_when_next_transaction_starts() -> None:
    engine = get_gateway_engine()
    if engine.dialect.name != "postgresql":
        pytest.skip("PostgreSQL RLS transaction test")

    tenant_id = uuid.uuid4()
    baseline = engine.pool.checkedout()
    with gateway_tenant_session(tenant_id) as db:
        assert not db.in_transaction()
        assert engine.pool.checkedout() == baseline
        first = db.execute(text("SELECT current_setting('app.tenant_id')")).scalar_one()
        assert first == str(tenant_id)
        commit_and_rebind(db, tenant_id)
        assert not db.in_transaction()
        assert engine.pool.checkedout() == baseline
        second = db.execute(
            text("SELECT current_setting('app.tenant_id')")
        ).scalar_one()
        assert second == str(tenant_id)


def test_redaction_engine_and_stream_unredactor_split_chunks() -> None:
    vault = GatewayRedisRuntimeState(redis_url="")
    engine = RedactionEngine(
        rules=BUILTIN_RULES,
        hmac_salt="unit-test-salt",
        vault=vault,
        ttl_seconds=600,
        fail_closed=True,
    )
    scope = "t:tenant-a:key:k1:sess:s1"
    raw = "Contact alice@example.com with token sk-proj-abcdef1234567890xyz and ip 192.168.1.42"
    redacted, matches = engine.redact_text(raw, scope)

    assert len(matches) == 3
    assert "alice@example.com" not in redacted
    assert "sk-proj-abcdef1234567890xyz" not in redacted
    assert "192.168.1.42" not in redacted
    assert engine.unredact_text(redacted, scope) == raw

    # StreamUnredactor restores placeholders split across arbitrary 5-char SSE chunks
    unredactor = StreamUnredactor(engine, scope)
    emitted = []
    for i in range(0, len(redacted), 5):
        emitted.append(unredactor.feed(redacted[i : i + 5]))
    emitted.append(unredactor.flush())
    assert "".join(emitted) == raw


def test_context_analyzer_and_balance_parser() -> None:
    payload = {
        "model": "gpt-4o",
        "messages": [
            {"role": "system", "content": "You are a helpful coding agent."},
            {"role": "user", "content": "Explain PostgreSQL RLS isolation."},
        ],
    }
    bd = analyze_prompt_context(payload, "gpt-4o", actual_prompt_tokens=120)
    assert bd["window"] == 128_000
    assert bd["tokens"] >= 100
    assert {p["kind"] for p in bd["parts"]} >= {"system", "chat"}
    assert compute_health(0.4) == "healthy"
    assert compute_health(0.8) == "filling"
    assert compute_health(0.95) == "near_full"
    assert estimate_headroom_turns([1000, 2000, 3000], 5000) == 5

    ds = parse_vendor_balance(
        "deepseek",
        {
            "balance_infos": [
                {
                    "currency": "CNY",
                    "total_balance": "42.50",
                    "granted_balance": "10.00",
                    "topped_up_balance": "32.50",
                }
            ]
        },
        "",
    )
    assert ds.ok and ds.balance == "¥42.50" and ds.numeric == pytest.approx(42.5)


def test_standalone_internal_auth_and_multi_tenant_isolation_e2e() -> None:
    tenant_a = uuid.uuid4()
    tenant_b = uuid.uuid4()
    ws_id = uuid.uuid4()

    gw_client = TestClient(standalone_gateway_app)

    # 1. Internal admin rejects missing/bad secret
    unauth = gw_client.get(
        "/internal/admin/providers",
        headers={"X-Tenant-ID": str(tenant_a)},
    )
    assert unauth.status_code == 401

    headers_a = {
        "X-Gateway-Internal-Secret": settings.GATEWAY_INTERNAL_SECRET,
        "X-Tenant-ID": str(tenant_a),
    }
    headers_b = {
        "X-Gateway-Internal-Secret": settings.GATEWAY_INTERNAL_SECRET,
        "X-Tenant-ID": str(tenant_b),
    }

    # 2. Create two mock providers (429 flaky primary + healthy backup) in Tenant A
    p_flaky = gw_client.post(
        "/internal/admin/providers",
        headers=headers_a,
        json={
            "name": "Tenant A Flaky 429",
            "slug": "ta-flaky",
            "vendor": "deepseek",
            "protocol": "mock",
            "base_url": "mock://flaky.local/v1",
            "api_key": "sk-mock-flaky-key-1234",
            "models": ["deepseek-chat"],
            "extra_config": {"simulate_error": 429, "latency_ms": 5},
        },
    )
    assert p_flaky.status_code == 201, p_flaky.text
    p_ok = gw_client.post(
        "/internal/admin/providers",
        headers=headers_a,
        json={
            "name": "Tenant A Healthy Backup",
            "slug": "ta-backup",
            "vendor": "openai",
            "protocol": "mock",
            "base_url": "mock://backup.local/v1",
            "api_key": "sk-mock-backup-key-5678",
            "models": ["gpt-4o-mini"],
            "extra_config": {"latency_ms": 5},
        },
    )
    assert p_ok.status_code == 201, p_ok.text

    # 3. Create failover route group in Tenant A
    grp = gw_client.post(
        "/internal/admin/groups",
        headers=headers_a,
        json={
            "name": "Failover Group",
            "slug": "ta-failover",
            "strategy": "priority",
            "members": [
                {
                    "provider_id": p_flaky.json()["id"],
                    "model_id": "deepseek-chat",
                    "position": 0,
                },
                {
                    "provider_id": p_ok.json()["id"],
                    "model_id": "gpt-4o-mini",
                    "position": 1,
                },
            ],
        },
    )
    assert grp.status_code == 201, grp.text

    # 4. Create workspace-scoped API key in Tenant A
    created_key = gw_client.post(
        "/internal/admin/keys",
        headers=headers_a,
        json={
            "name": "Workspace A Key",
            "workspace_id": str(ws_id),
            "allowed_groups": ["ta-failover"],
            "rate_limit_rpm": 60,
        },
    )
    assert created_key.status_code == 201, created_key.text
    raw_api_key = created_key.json()["raw_key"]
    assert created_key.json()["workspace_id"] == str(ws_id)

    # 5. Tenant B must NOT see Tenant A's providers, groups, or keys (RLS isolation!)
    with gateway_tenant_session(tenant_b) as db_b:
        ensure_tenant_gateway_defaults(db_b, tenant_b, seed_local_demo=False)
    provs_b = gw_client.get("/internal/admin/providers", headers=headers_b)
    assert provs_b.status_code == 200
    assert all(p["slug"] not in {"ta-flaky", "ta-backup"} for p in provs_b.json())
    keys_b = gw_client.get("/internal/admin/keys", headers=headers_b)
    assert keys_b.status_code == 200
    assert all(k["name"] != "Workspace A Key" for k in keys_b.json())

    # 6. OpenAI /v1/models and /v1/chat/completions (non-stream + stream) with failover & redaction
    models_resp = gw_client.get(
        "/v1/models",
        headers={"Authorization": f"Bearer {raw_api_key}"},
    )
    assert models_resp.status_code == 200
    assert [m["id"] for m in models_resp.json()["data"]] == ["ta-failover"]

    chat_resp = gw_client.post(
        "/v1/chat/completions",
        headers={
            "Authorization": f"Bearer {raw_api_key}",
            "X-Session-Id": "sess-failover-1",
            "X-Agent-Name": "test-agent",
        },
        json={
            "model": "ta-failover",
            "messages": [
                {"role": "user", "content": "Email bob@synapse.local about the outage."}
            ],
        },
    )
    assert chat_resp.status_code == 200, chat_resp.text
    assert chat_resp.headers["X-Gateway-Provider"] == "ta-backup"
    assert int(chat_resp.headers["X-Gateway-Redactions"]) >= 1
    reply_text = chat_resp.json()["choices"][0]["message"]["content"]
    assert "bob@synapse.local" in reply_text

    # Streaming SSE failover + StreamUnredactor
    stream_resp = gw_client.post(
        "/v1/chat/completions",
        headers={
            "Authorization": f"Bearer {raw_api_key}",
            "X-Session-Id": "sess-failover-1",
        },
        json={
            "model": "ta-failover",
            "stream": True,
            "messages": [
                {
                    "role": "user",
                    "content": "Stream reply to carol@synapse.local please.",
                }
            ],
        },
    )
    assert stream_resp.status_code == 200
    chunks_text = []
    for line in stream_resp.text.splitlines():
        if line.startswith("data: ") and line != "data: [DONE]":
            evt = json.loads(line[6:])
            delta = (evt.get("choices") or [{}])[0].get("delta") or {}
            if delta.get("content"):
                chunks_text.append(delta["content"])
    assert "carol@synapse.local" in "".join(chunks_text)

    # 7. Verify usage recorded under Tenant A + workspace_id, and invisible to Tenant B
    usage_a = gw_client.get(
        "/internal/admin/usage/requests",
        headers=headers_a,
        params={"workspace_id": str(ws_id)},
    )
    assert usage_a.status_code == 200
    assert usage_a.json()["total"] == 2
    assert usage_a.json()["summary"]["retried"] >= 1

    usage_b = gw_client.get("/internal/admin/usage/requests", headers=headers_b)
    assert usage_b.status_code == 200
    assert usage_b.json()["total"] == 0

    # Clean up ephemeral test tenant rows
    from app.modules.gateway.infrastructure.models import (
        AlertConfig,
        AlertLog,
        ApiKey,
        GatewayRequest,
        Provider,
        ProviderKey,
        RedactionConfig,
        RedactionRule,
        RequestAttempt,
        RouteGroup,
        RouteGroupMember,
    )

    for tid in (tenant_a, tenant_b):
        with gateway_tenant_session(tid) as cleanup_db:
            for model_cls in (
                RequestAttempt,
                GatewayRequest,
                RouteGroupMember,
                RouteGroup,
                ProviderKey,
                Provider,
                ApiKey,
                RedactionRule,
                RedactionConfig,
                AlertLog,
                AlertConfig,
            ):
                cleanup_db.query(model_cls).filter(model_cls.tenant_id == tid).delete()
            cleanup_db.commit()


def test_resolve_request_id_validates_and_falls_back() -> None:
    from app.modules.gateway.interfaces.openai_routes import _resolve_request_id

    assert _resolve_request_id("  trace_abc-123:45.6  ") == "trace_abc-123:45.6"
    for invalid in (None, "", "   ", "bad\r\nid", "bad id", "x" * 129):
        generated = _resolve_request_id(invalid)
        assert generated.startswith("req_")
        assert len(generated) == 20


def test_openai_routes_propagate_and_log_x_request_id(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    from contextlib import contextmanager
    from types import SimpleNamespace

    from app.modules.gateway.domain.errors import GatewayHttpError
    from app.modules.gateway.interfaces import openai_routes

    tenant_id = uuid.uuid4()
    workspace_id = uuid.uuid4()

    class _FakeQuery:
        def __init__(self, result):
            self._result = result

        def filter(self, *_args, **_kwargs):
            return self

        def first(self):
            return self._result[0] if self._result else None

        def all(self):
            return self._result

    fake_api_key = SimpleNamespace(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        allowed_groups=[],
    )

    class _FakeDb:
        def query(self, model):
            if model is openai_routes.ApiKey:
                return _FakeQuery([fake_api_key])
            if model is openai_routes.RouteGroup:
                return _FakeQuery([SimpleNamespace(slug="fast-group", strategy="order")])
            if model is openai_routes.Provider:
                return _FakeQuery([SimpleNamespace(slug="openai", models=["gpt-4o"])])
            return _FakeQuery([])

    @contextmanager
    def _fake_tenant_session(_tenant_id):
        yield _FakeDb()

    monkeypatch.setattr(
        openai_routes,
        "_resolve_tenant_and_key_hash",
        lambda *_args, **_kwargs: (tenant_id, "keyhash"),
    )
    monkeypatch.setattr(
        openai_routes, "gateway_tenant_session", _fake_tenant_session
    )
    monkeypatch.setattr(
        openai_routes,
        "_enforce_rate_limit",
        lambda *_args, **_kwargs: None,
    )
    monkeypatch.setattr(
        openai_routes,
        "_load_api_key",
        lambda *_args, **_kwargs: SimpleNamespace(
            id=uuid.uuid4(),
            tenant_id=tenant_id,
            workspace_id=workspace_id,
            allowed_groups=[],
        ),
    )

    caplog.set_level("INFO", logger=openai_routes.logger.name)
    client = TestClient(standalone_gateway_app)

    # 1. /v1/models echoes upstream X-Request-ID and generates one when missing
    resp_models = client.get(
        "/v1/models",
        headers={
            "Authorization": "Bearer sk-test",
            "X-Synapse-Key-Tenant": str(tenant_id),
            "X-Synapse-Key-Workspace": str(workspace_id),
            "X-Request-ID": "trace-models-001",
        },
    )
    assert resp_models.status_code == 200
    assert resp_models.headers["X-Request-ID"] == "trace-models-001"
    assert any("request_id=trace-models-001" in rec.message for rec in caplog.records)

    resp_models_gen = client.get(
        "/v1/models",
        headers={"Authorization": "Bearer sk-test"},
    )
    assert resp_models_gen.status_code == 200
    assert resp_models_gen.headers["X-Request-ID"].startswith("req_")

    # 2. Non-stream /v1/chat/completions preserves both X-Request-ID and distinct X-Gateway-Request-Id
    monkeypatch.setattr(
        openai_routes,
        "_run_non_stream_chat",
        lambda *_args, **_kwargs: {
            "request_id": "req_gw_call_1",
            "provider_slug": "openai",
            "model_id": "gpt-4o",
            "redaction_count": 0,
            "response": {"id": "chatcmpl-1", "choices": []},
        },
    )
    resp_chat = client.post(
        "/v1/chat/completions",
        headers={
            "Authorization": "Bearer sk-test",
            "X-Synapse-Key-Tenant": str(tenant_id),
            "X-Synapse-Key-Workspace": str(workspace_id),
            "X-Request-ID": "trace-turn-42",
        },
        json={"model": "fast-group", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert resp_chat.status_code == 200
    assert resp_chat.headers["X-Request-ID"] == "trace-turn-42"
    assert resp_chat.headers["X-Gateway-Request-Id"] == "req_gw_call_1"
    assert any(
        "request_id=trace-turn-42" in rec.message and "gateway_request_id=req_gw_call_1" in rec.message
        for rec in caplog.records
    )

    # 3. Streaming /v1/chat/completions preserves X-Request-ID
    async def _fake_prepare_stream(*_args, **_kwargs):
        async def _gen():
            yield 'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'
            yield "data: [DONE]\n\n"

        return (
            {
                "X-Gateway-Request-Id": "req_gw_stream_2",
                "X-Gateway-Provider": "openai",
                "X-Gateway-Model": "gpt-4o",
                "X-Gateway-Redactions": "0",
            },
            _gen(),
        )

    monkeypatch.setattr(openai_routes, "prepare_stream_chat", _fake_prepare_stream)
    resp_stream = client.post(
        "/v1/chat/completions",
        headers={
            "Authorization": "Bearer sk-test",
            "X-Request-ID": "trace-stream-99",
        },
        json={
            "model": "fast-group",
            "stream": True,
            "messages": [{"role": "user", "content": "hi"}],
        },
    )
    assert resp_stream.status_code == 200
    assert resp_stream.headers["X-Request-ID"] == "trace-stream-99"
    assert resp_stream.headers["X-Gateway-Request-Id"] == "req_gw_stream_2"

    # 4. GatewayHttpError still echoes X-Request-ID and logs warning
    def _raise_gw_error(*_args, **_kwargs):
        raise GatewayHttpError(503, "No healthy providers")

    monkeypatch.setattr(openai_routes, "_run_non_stream_chat", _raise_gw_error)
    resp_err = client.post(
        "/v1/chat/completions",
        headers={
            "Authorization": "Bearer sk-test",
            "X-Request-ID": "trace-err-77",
        },
        json={"model": "fast-group", "messages": [{"role": "user", "content": "hi"}]},
    )
    assert resp_err.status_code == 503
    assert resp_err.headers["X-Request-ID"] == "trace-err-77"
    assert any("request_id=trace-err-77" in rec.message for rec in caplog.records)
