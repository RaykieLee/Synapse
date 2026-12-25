"""P3 application HTTP contracts with an isolated fixture runtime."""

from dataclasses import replace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.modules.agentscope.domain.resource_scope import ResourceNotFoundError, actor_owner_id
from app.modules.agentscope.infrastructure.persistence.runtime_models import RuntimeResource
from app.modules.agentscope.routes.agent_observations import router
from app.platform.web_api import WorkspaceContext
from tests.modules.test_agentscope_m2 import (
    _build_m2_app, _FakeGateway, _FakeRuntime, _patch_permission_helpers, _seed_workspaces, _sqlite_m2_engine,
)

AI = "/api/v1/ai"
STAMP = "2026-12-19T00:00:00Z"


class P3Runtime(_FakeRuntime):
    async def read_agent_features(self, ctx, binding, resource, query=None):
        assert self.spy_session.closed
        self.calls.append((resource, ctx.runtime_owner_id))
        if resource == "memory":
            assert binding is None and query == {"q": "telescope"}
            return {"available": True, "items": [
                {"id": "fact", "text": "Blue telescope", "updated_at": STAMP},
            ] if ctx.runtime_owner_id == self.owner else []}
        assert binding == ("native-agent", "native-session")
        if resource == "team":
            return {"root_session_id": "native-session", "name": "Observatory", "members": [
                {"session_id": "private-child", "name": "researcher", "role": "created", "running": False},
            ]}
        if resource == "messages":
            if query["member_id"] != "private-child":
                raise ResourceNotFoundError("Team session not found")
            assert query["before"] == "cursor"
            return {"before": None, "items": [
                {"id": "m1", "role": "assistant", "name": "researcher", "text": "Result", "thinking": "private"},
            ]}
        assert resource == "observations"
        return {"items": [
            {"session_id": "native-session", "reply_id": "r1", "at": STAMP, "kind": "trace",
             "trace_id": "a" * 32, "spans": [{"id": "b" * 16, "duration_ms": 2, "operation": "chat", "status": "ok"}]},
            {"session_id": "native-session", "reply_id": "r1", "at": STAMP, "kind": "budget",
             "weighted_tokens": 12, "limit": 10, "status": "wrapping_up"},
        ]}


@pytest.fixture
def p3_client(monkeypatch):
    engine = _sqlite_m2_engine()
    tenant, workspace, user = uuid4(), uuid4(), uuid4()
    _seed_workspaces(engine, tenant, workspace)
    actor = {"workspace": WorkspaceContext(tenant, workspace, "p3", "active", user, "member"),
             "permissions": {"agent:read", "agent:configure"}}
    runtime = P3Runtime()
    runtime.owner = actor_owner_id(tenant, workspace, user)
    with Session(engine) as db:
        row = RuntimeResource(tenant_id=tenant, workspace_id=workspace, owner_user_id=user,
                              resource_type="session", resource_scope="personal", name="Private root",
                              runtime_owner_id=runtime.owner, runtime_resource_id="native-session",
                              config_json={"runtime_agent_id": "native-agent"})
        db.add(row)
        db.flush()
        session = row.id
        db.commit()
    app = _build_m2_app(engine, actor, runtime, _FakeGateway())
    app.include_router(router, prefix="/api/v1")
    with _patch_permission_helpers(monkeypatch, actor), TestClient(app) as client:
        yield client, actor, runtime, f"{AI}/sessions/{session}"
    engine.dispose()


def test_agent_v2_configuration_and_permission_modes(p3_client):
    client, _, runtime, _ = p3_client
    agents = AI + "/agents"
    config = {"name": "P3", "chat_config": {"react_config": {"max_iters": 8}}, "team": {"enabled": True},
              "reme": {"enabled": True, "top_k": 3}, "tracing_enabled": True,
              "reply_budget": {"enabled": True, "token_budget": 400}}
    created = client.post(agents, json=config)
    assert created.status_code == 201, created.text
    path = f"{agents}/{created.json()['id']}"
    assert runtime.calls[-1][1].chat_config.react_config.max_iters == 8
    for mode in ("default", "accept_edits", "explore", "bypass", "dont_ask"):
        response = client.patch(path, json={"permission_mode": mode})
        assert response.status_code == 200, response.text
        assert response.json()["permission_mode"] == mode
    persisted = client.get(path).json()
    assert persisted["permission_mode"] == "dont_ask" and persisted["tracing_enabled"]
    assert persisted["team"]["enabled"] and persisted["reme"]["top_k"] == 3
    assert persisted["reply_budget"]["token_budget"] == 400
    assert persisted["chat_config"]["react_config"]["max_iters"] == 8
    assert client.patch(path, json={"permission_mode": "unknown"}).status_code == 422
    assert client.post(agents, json={"name": "Invalid", "chat_config": {"invite_config": {"invitable": True}}}).status_code == 422


def test_private_team_sub_session_observations_and_memory(p3_client):
    client, actor, runtime, root = p3_client
    memory = AI + "/memory?q=telescope"
    transcript = root + "/team/private-child/messages?before=cursor"
    team, messages, observations, cards = [
        client.get(path) for path in (root + "/team", transcript, root + "/observations", memory)
    ]
    assert all(r.status_code == 200 and r.headers["Cache-Control"] == "no-store" for r in (team, messages, observations, cards))
    assert team.json()["members"][0]["session_id"] == "private-child"
    assert messages.json()["items"][0] == {"id": "m1", "role": "assistant", "name": "researcher", "text": "Result"}
    assert [item["kind"] for item in observations.json()["items"]] == ["trace", "budget"]
    assert cards.json()["items"][0]["text"] == "Blue telescope"
    assert client.get(root + "/team/foreign-child/messages").status_code == 404
    original = actor["workspace"]
    for field in ("workspace_id", "user_id", "tenant_id"):
        actor["workspace"] = replace(original, **{field: uuid4()})
        calls = len(runtime.calls)
        for path in (root + "/team", transcript, root + "/observations"):
            assert client.get(path).status_code == 404
        assert len(runtime.calls) == calls
        assert client.get(memory).json() == {"available": True, "items": []}
        assert runtime.calls[-1][1] != runtime.owner
    actor["workspace"] = original
    actor["permissions"].remove("agent:read")
    assert client.get(root + "/observations").status_code == 403
    assert client.get(memory).status_code == 403
