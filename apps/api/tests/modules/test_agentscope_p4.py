"""P4 typed contract, Gateway route and isolation regressions."""

import base64
import uuid
from dataclasses import replace
from datetime import UTC, datetime

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import text

from app.core.config import settings
from app.core.db import engine as provisioned_engine
from app.core.media_validation import AUDIO_BYTES, IMAGE_BYTES
from app.modules.agentscope.application.runtime_port import RuntimeMessageRecord
from app.modules.agentscope.domain.resource_scope import AgentScopeValidationError
from app.modules.agentscope.domain.schedule_timing import next_schedule_run
from app.modules.agentscope.routes import audio
from app.modules.agentscope.routes.schemas import SessionMessageCreateRequest
from app.modules.gateway.application import audio_routing
from app.modules.gateway.application.routing_service import RouteCandidate
from app.modules.gateway.domain.execution_token import issue_execution_token
from app.modules.gateway.interfaces import openai_routes
from app.modules.gateway.public_api.chat import KEY_TENANT_HEADER, KEY_WORKSPACE_HEADER
from app.platform.web_api import WorkspaceContext
from tests.modules.test_agentscope_m2 import (
    _build_m2_app,
    _FakeGateway,
    _FakeRuntime,
    _patch_permission_helpers,
    _seed_workspaces,
    _sqlite_m2_engine,
)

PNG = b"\x89PNG\r\n\x1a\nfixture"
WAV = b"RIFF\x24\x00\x00\x00WAVEfmt "


def image(data=PNG, name="fixture.png", mime="image/png"):
    return {"name": name, "media_type": mime, "data": base64.b64encode(data).decode()}


@pytest.mark.parametrize(
    "images",
    [
        [image(name="fixture.jpg")],
        [image(b"GIF89a")],
        [image()] * 5,
        [image(PNG + b"0" * IMAGE_BYTES)],
        [{**image(), "url": "https://example.com/fixture.png"}],
    ],
)
def test_media_validation(images):
    with pytest.raises(ValidationError):
        SessionMessageCreateRequest(attachments=images)


def test_cron_timezone_and_calendar():
    base = datetime(2026, 12, 18, 10, 0, tzinfo=UTC)
    assert next_schedule_run(
        base,
        interval_minutes=60,
        cron_expr="15 9 * * MON-FRI",
        timezone="Asia/Shanghai",
    ) == datetime(2026, 12, 21, 1, 15, tzinfo=UTC)
    assert next_schedule_run(
        datetime(2026, 3, 7, 18, tzinfo=UTC),
        interval_minutes=10,
        cron_expr="0 9 * * *",
        timezone="America/New_York",
    ) == datetime(2026, 3, 8, 13, tzinfo=UTC)
    assert next_schedule_run(
        datetime(2026, 3, 7, 18, tzinfo=UTC),
        interval_minutes=10,
        cron_expr="30 2 * * *",
        timezone="America/New_York",
    ) == datetime(2026, 3, 9, 6, 30, tzinfo=UTC)
    assert next_schedule_run(
        datetime(2026, 11, 1, 5, 40, tzinfo=UTC),
        interval_minutes=10,
        cron_expr="30 1 * * *",
        timezone="America/New_York",
    ) == datetime(2026, 11, 1, 6, 30, tzinfo=UTC)
    for expr, zone, code in [
        ("0 9 * * *", "Mars/Olympus", "INVALID_SCHEDULE_TIMEZONE"),
        ("60 0 * * *", "UTC", "INVALID_SCHEDULE_CRON"),
        ("* * * * * *", "UTC", "INVALID_SCHEDULE_CRON"),
    ]:
        with pytest.raises(AgentScopeValidationError) as exc:
            next_schedule_run(base, interval_minutes=60, cron_expr=expr, timezone=zone)
        assert exc.value.code == code


class Runtime(_FakeRuntime):
    def __init__(self):
        super().__init__()
        self.history = {}

    async def send_chat_input(
        self,
        ctx,
        *,
        runtime_agent_id,
        runtime_session_id,
        input_payload,
        client_builtin_tools=None,
    ):
        self.history.setdefault(runtime_session_id, []).append(
            RuntimeMessageRecord(
                id="user-file",
                role="user",
                content=input_payload["content"],
                name=None,
                created_at=None,
                metadata={},
            )
        )
        return {"status": "accepted"}

    async def list_session_messages(self, ctx, runtime_session_id, *, runtime_agent_id):
        return self.history.get(runtime_session_id, [])


@pytest.fixture
def api_fixture(monkeypatch):
    db = _sqlite_m2_engine()
    tenant, workspace, actor = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    _seed_workspaces(db, tenant, workspace)
    state = {
        "workspace": WorkspaceContext(
            tenant_id=tenant,
            workspace_id=workspace,
            user_id=actor,
            workspace_slug="p4",
            workspace_status="active",
            workspace_role="member",
        ),
        "permissions": {"agent:read", "agent:configure", "agent:execute"},
    }
    runtime, gateway = Runtime(), _FakeGateway()
    app = _build_m2_app(db, state, runtime, gateway)
    app.include_router(audio.router, prefix="/api/v1")
    with _patch_permission_helpers(monkeypatch, state), TestClient(app) as client:
        credential = client.post(
            "/api/v1/ai/credentials",
            json={"name": "P4", "api_key": "fixture-synapse-key"},
        ).json()
        agent = client.post("/api/v1/ai/agents", json={"name": "P4"}).json()
        yield (
            client,
            state,
            runtime,
            gateway,
            {
                "agent_id": agent["id"],
                "credential_id": credential["id"],
                "model": "gpt-4o-mini",
            },
        )


def test_history_has_safe_image_summary_and_read_authorization(api_fixture):
    client, state, runtime, _, binding = api_fixture
    root = "/api/v1/ai/sessions"
    session = client.post(root, json={**binding, "name": "Private image"}).json()
    path = root + "/" + session["id"] + "/messages"
    assert (
        client.post(
            path, json={"content": "Describe this", "attachments": [image()]}
        ).status_code
        == 202
    )
    native = next(iter(runtime.history.values()))[0].content[-1]
    assert native == {
        "type": "data",
        "name": "fixture.png",
        "source": {
            "type": "base64",
            "media_type": "image/png",
            "data": image()["data"],
        },
    }
    public = client.get(path).json()["items"][0]
    assert public["content"] == [{"type": "text", "text": "Describe this"}]
    assert public["attachments"] == [
        {
            "index": 1,
            "name": "fixture.png",
            "media_type": "image/png",
            "size_bytes": len(PNG),
        }
    ]
    url = path + "/user-file/attachments/1"
    preview = client.get(url)
    assert preview.content == PNG and preview.headers["cache-control"] == "no-store"
    state["permissions"].discard("agent:execute")
    assert client.post(path, json={"attachments": [image()]}).status_code == 403
    state["workspace"] = replace(state["workspace"], user_id=uuid.uuid4())
    assert client.get(url).status_code == 404


@pytest.mark.parametrize("mode", ["stateful", "stateless"])
def test_schedule_runs_store_private_session_references(api_fixture, mode):
    client, state, runtime, _, binding = api_fixture
    path = "/api/v1/ai/schedules"
    body = {
        **binding,
        "name": "Cron fixture",
        "prompt": "Check again",
        "cron_expr": "15 9 * * 1-5",
        "timezone": "Asia/Shanghai",
        "session_mode": mode,
    }
    assert (
        client.post(path, json={**body, "cron_expr": "70 9 * * 1-5"}).status_code == 422
    )
    assert (
        client.post(path, json={**body, "timezone": "Mars/Olympus"}).status_code == 422
    )
    schedule = client.post(path, json=body).json()
    run_path = f"{path}/{schedule['id']}"
    pair = [client.post(run_path + "/run").json() for _ in range(2)]
    assert all(item["status"] == "succeeded" for item in pair)
    assert (pair[0]["session_id"] == pair[1]["session_id"]) is (mode == "stateful")
    assert (pair[0]["runtime_session_id"] == pair[1]["runtime_session_id"]) is (
        mode == "stateful"
    )
    assert all(
        client.get("/api/v1/ai/sessions/" + item["session_id"]).status_code == 200
        for item in pair
    )
    saved = client.get(path).json()["items"][0]
    assert saved["next_run_at"] == schedule["next_run_at"]
    assert saved["bound_session_id"] == (
        pair[0]["session_id"] if mode == "stateful" else None
    )
    state["permissions"].discard("agent:execute")
    assert len(client.get(run_path + "/runs").json()["items"]) == 2
    assert client.post(run_path + "/run").status_code == 403
    for changed in (
        replace(state["workspace"], workspace_id=uuid.uuid4()),
        replace(state["workspace"], tenant_id=uuid.uuid4()),
        replace(state["workspace"], user_id=uuid.uuid4()),
    ):
        state["workspace"] = changed
        assert client.get(run_path + "/runs").status_code == 404


def test_audio_api_uses_gateway_only_and_rejects_bad_uploads(api_fixture, monkeypatch):
    client, state, _, gateway, binding = api_fixture
    workspace = state["workspace"]
    seen = []

    async def egress(request):
        seen.append(request)
        assert request.url.host == "gateway.fixture"
        assert request.headers[KEY_TENANT_HEADER] == str(workspace.tenant_id)
        assert request.headers[KEY_WORKSPACE_HEADER] == str(workspace.workspace_id)
        assert request.headers["Authorization"] == "Bearer " + gateway.tokens_issued[-1]
        if request.url.path == "/v1/audio/speech":
            assert b'"response_format":"wav"' in await request.aread()
            return httpx.Response(
                200, content=WAV, headers={"content-type": "audio/wav"}
            )
        assert request.url.path == "/v1/audio/transcriptions"
        assert WAV in await request.aread()
        return httpx.Response(
            200, json={"text": "Recorded fixture", "language": "en", "duration": 0.25}
        )

    async_client = httpx.AsyncClient
    monkeypatch.setattr(
        audio.httpx,
        "AsyncClient",
        lambda **kw: async_client(transport=httpx.MockTransport(egress), **kw),
    )
    monkeypatch.setattr(
        audio, "openai_gateway_url", lambda: "http://gateway.fixture/v1"
    )
    path = "/api/v1/ai/audio"
    form = {"credential_id": binding["credential_id"], "model": "asr-fixture"}
    for filename, data, mime in [
        ("sample.wav", b"bad", "audio/wav"),
        ("sample.mp3", WAV, "audio/wav"),
        ("sample.wav", WAV + b"0" * AUDIO_BYTES, "audio/wav"),
        ("sample.wav", WAV, "text/plain"),
    ]:
        assert (
            client.post(
                path + "/transcriptions",
                files={"file": (filename, data, mime)},
                data=form,
            ).status_code
            == 422
        )
    assert not seen
    result = client.post(
        path + "/transcriptions",
        files={"file": ("sample.wav", WAV, "audio/wav")},
        data=form,
    )
    assert result.status_code == 200 and result.json()["duration_ms"] == 250
    speech_body = {
        "credential_id": binding["credential_id"],
        "text": "Read me",
        "model": "tts-fixture",
        "voice": "alloy",
        "format": "wav",
    }
    speech = client.post(path + "/speech", json=speech_body)
    assert speech.content == WAV and speech.headers["cache-control"] == "no-store"
    assert gateway.tokens_issued[-1] not in str(speech.headers)
    state["permissions"].discard("agent:execute")
    assert client.post(path + "/speech", json=speech_body).status_code == 403
    assert len(seen) == 2


def test_gateway_audio_scope_model_remapping_and_magic(monkeypatch):
    app = FastAPI()
    app.include_router(openai_routes.router)
    secret = "fixture-gateway-secret-" + uuid.uuid4().hex
    monkeypatch.setattr(settings, "GATEWAY_INTERNAL_SECRET", secret)
    tenant, workspace, key_id, actor = (uuid.uuid4() for _ in range(4))
    token, _ = issue_execution_token(
        secret=secret,
        tenant_id=tenant,
        workspace_id=workspace,
        key_id=key_id,
        key_hash="fixture-hash",
        actor_user_id=actor,
    )
    monkeypatch.setattr(
        openai_routes,
        "_enforce_rate_limit",
        lambda t, k, w: (
            (t, k, w) == (tenant, "fixture-hash", workspace)
            or pytest.fail("Incorrect scoped access")
        ),
    )
    candidate = RouteCandidate(
        provider_id=uuid.uuid4(),
        provider_slug="fixture",
        provider_name="Fixture",
        protocol="openai_compatible",
        base_url="http://openai.fixture/v1",
        api_key_encrypted="",
        timeout_seconds=10,
        extra_config={},
        model_id="native-asr",
    )
    monkeypatch.setattr(
        openai_routes,
        "_audio_candidates",
        lambda t, k, model: (
            [candidate]
            if (t, k, model) == (tenant, "fixture-hash", "asr-route")
            else pytest.fail("Incorrect route")
        ),
    )
    monkeypatch.setattr(
        audio_routing, "decrypt_secret", lambda _: "fixture-provider-key"
    )
    calls = []

    async def upstream(request):
        calls.append(request)
        assert request.url == "http://openai.fixture/v1/audio/transcriptions"
        assert request.headers["Authorization"] == "Bearer fixture-provider-key"
        assert b"native-asr" in await request.aread()
        return httpx.Response(200, json={"text": "Hello"})

    async_client = httpx.AsyncClient
    monkeypatch.setattr(
        audio_routing.httpx,
        "AsyncClient",
        lambda **kw: async_client(transport=httpx.MockTransport(upstream), **kw),
    )
    client = TestClient(app)
    headers = {
        "Authorization": "Bearer " + token,
        KEY_TENANT_HEADER: str(tenant),
        KEY_WORKSPACE_HEADER: str(workspace),
    }
    path = "/v1/audio/transcriptions"
    files = {"file": ("fixture.wav", WAV, "audio/wav")}
    assert (
        client.post(
            path,
            headers={**headers, KEY_WORKSPACE_HEADER: str(uuid.uuid4())},
            files=files,
            data={"model": "asr-route"},
        ).status_code
        == 403
    )
    assert (
        client.post(
            path,
            headers={**headers, KEY_TENANT_HEADER: str(uuid.uuid4())},
            files=files,
            data={"model": "asr-route"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            path,
            headers=headers,
            files={"file": ("fixture.wav", b"bogus", "audio/wav")},
            data={"model": "asr-route"},
        ).status_code
        == 422
    )
    assert (
        client.post(
            path, headers=headers, files=files, data={"model": "asr-route"}
        ).json()["text"]
        == "Hello"
    )
    assert len(calls) == 1


def test_postgres_schedule_and_session_tables_still_force_rls():
    expected = {
        ("public", "workspace"),
        ("agentscope", "runtime_schedule"),
        ("agentscope", "runtime_schedule_dispatch"),
        ("agentscope", "runtime_resource"),
    }
    with provisioned_engine.connect() as conn:
        rows = conn.execute(
            text("""
            SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
            FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname IN ('agentscope', 'public')
        """)
        )
        matches = {
            (schema, table)
            for schema, table, enabled, forced in rows
            if enabled and forced
        }
        assert expected <= matches
