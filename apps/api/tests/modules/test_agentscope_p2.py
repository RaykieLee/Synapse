"""P2 HTTP contracts with a fixture runtime. The browser test uses AgentScope."""

import hashlib
import socket
import time
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.modules.agentscope.application.workspace_assembly import MountOutcome
from app.modules.agentscope.domain.resource_scope import actor_owner_id
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.routes import hub, workspace_files
from app.platform.web_api import WorkspaceContext
from tests.modules.test_agentscope_m2 import (
    _build_m2_app,
    _FakeGateway,
    _FakeRuntime,
    _patch_permission_helpers,
    _seed_workspaces,
    _sqlite_m2_engine,
)


class _P2Runtime(_FakeRuntime):
    card = {
        "id": "observations",
        "name": "Observations",
        "version": "1.0.0",
        "markdown": "Read observations",
    }

    def __init__(self):
        super().__init__()
        self.files = {}
        self.mounts = []

    async def reconcile_workspace(self, ctx, agent, session, desired):
        assert self.spy_session.closed
        assert (agent, session) == ("native-agent", "native-session")
        self.mounts = desired.items
        return MountOutcome()

    async def hub_read(self, ctx, path, query=None):
        assert self.spy_session.closed
        if path == "skill/clawhub/cards":
            assert query == {"q": "observ", "limit": "20"}
            return {"cards": [self.card], "next_cursor": None}
        assert path == "skill/clawhub/cards/observations"
        return self.card

    async def hub_skill_package(self, ctx, payload):
        assert payload == {
            "hub_id": "clawhub",
            "card_id": "observations",
            "version": "1.0.0",
        }
        return {
            "instructions": "Read observations",
            "files": {"reference.txt": "UmVmZXJlbmNl"},
        }

    async def workspace_file_json(self, ctx, method, suffix, binding, path, payload):
        assert self.spy_session.closed
        assert binding == ("native-agent", "native-session")
        self.calls.append((method, suffix, path))
        if method == "GET" and suffix == "":
            assert path == "reports"
            return {
                "entries": [
                    {
                        "name": name.split("/")[-1],
                        "is_dir": False,
                        "size": len(content.encode()),
                    }
                    for name, content in self.files.items()
                ]
            }
        if method == "PUT":
            assert suffix == "/text"
            assert payload["revision"] == (
                self.revision(path) if path in self.files else None
            )
            self.files[path] = payload["text"]
        elif method == "DELETE":
            del self.files[path]
        elif suffix == "/text":
            return {"text": self.files[path], "revision": self.revision(path)}
        else:
            assert suffix == "/metadata" and path in self.files
        return None

    async def open_workspace_download(self, ctx, binding, path):
        assert self.spy_session.closed
        assert binding == ("native-agent", "native-session")
        content = self.files[path].encode()

        async def chunks():
            yield content

        return chunks(), str(len(content))

    def revision(self, path):
        return hashlib.sha256(self.files[path].encode()).hexdigest()


@pytest.fixture
def p2_client(monkeypatch):
    engine = _sqlite_m2_engine()
    tenant_id, workspace_id, user_id = uuid4(), uuid4(), uuid4()
    _seed_workspaces(engine, tenant_id, workspace_id)
    workspace = WorkspaceContext(
        tenant_id, workspace_id, "p2", "active", user_id, "member"
    )
    actor = {
        "workspace": workspace,
        "permissions": {"agent:read", "agent:configure", "agent:execute"},
    }
    with Session(engine) as db:
        entry = RuntimeResource(
            tenant_id=tenant_id,
            workspace_id=workspace_id,
            owner_user_id=user_id,
            resource_type="session",
            resource_scope="personal",
            name="Observatory session",
            runtime_owner_id=actor_owner_id(tenant_id, workspace_id, user_id),
            runtime_resource_id="native-session",
            config_json={"runtime_agent_id": "native-agent"},
        )
        db.add(entry)
        db.flush()
        session_id = entry.id
        db.commit()
    runtime = _P2Runtime()
    app = _build_m2_app(engine, actor, runtime, _FakeGateway())
    app.include_router(hub.router, prefix="/api/v1")
    app.include_router(workspace_files.router, prefix="/api/v1")
    monkeypatch.setattr(
        workspace_files,
        "workspace_actor_has_module_access",
        lambda _db, *, permission_code, **_kwargs: (
            permission_code in actor["permissions"]
        ),
    )
    with _patch_permission_helpers(monkeypatch, actor), TestClient(app) as client:
        yield client, runtime, actor, session_id
    engine.dispose()


def test_p2_hub_and_desired_resource_mounts(p2_client, monkeypatch):
    client, runtime, _, _ = p2_client
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda *_a, **_kw: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))
        ],
    )
    monkeypatch.delenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", raising=False)
    resources = "/api/v1/ai/resources"
    rejected = client.post(
        resources + "/mcp",
        json={"name": "Blocked", "transport": "stdio", "command": "fixture-tool"},
    )
    assert (
        rejected.status_code == 422
        and rejected.json()["code"] == "STDIO_COMMAND_NOT_ALLOWED"
    )
    assert runtime.mounts == []
    secret = "Bearer generated-fixture-header"
    mcp = client.post(
        resources + "/mcp",
        json={
            "name": "Inventory",
            "transport": "http",
            "url": "https://example.com/mcp",
            "auth_header": secret,
        },
    )
    assert mcp.status_code == 201 and mcp.json()["mount_state"] == "synced"
    assert mcp.json()["has_auth_header"] and secret not in mcp.text
    skill = client.post(
        resources + "/skill",
        json={"name": "Transit", "instructions": "Read the transit label"},
    )
    assert skill.status_code == 201 and skill.json()["mount_state"] == "synced"
    market = "/api/v1/ai/hub/skill"
    browse = client.get(market, params={"q": "observ"})
    assert browse.status_code == 200 and browse.json()["can_install"]
    assert browse.json()["items"][0]["id"] == "observations"
    detail = client.get(market + "/detail", params={"card_id": "observations"})
    assert detail.status_code == 200 and detail.json()["preview"] == "Read observations"
    installed = client.post(
        market + "/install", json={"card_id": "observations", "version": "1.0.0"}
    )
    assert installed.status_code == 201
    assert (
        installed.json()["source"],
        installed.json()["scope"],
        installed.json()["mount_state"],
    ) == ("hub", "workspace", "synced")
    mounts = {mount.name: mount for mount in runtime.mounts}
    assert set(mounts) == {"Inventory", "Transit", "Observations"}
    assert mounts["Inventory"].mcp_config["mcp_config"]["headers"] == {
        "Authorization": secret
    }
    assert mounts["Transit"].instructions == "Read the transit label"
    assert mounts["Observations"].files == {"reference.txt": "UmVmZXJlbmNl"}
    assert client.get(market, params={"q": "observ"}).json()["items"][0]["installed"]


def test_p2_file_crud_and_download_grants(p2_client):
    client, runtime, actor, session_id = p2_client
    files = f"/api/v1/ai/sessions/{session_id}/files"
    path = "reports/observation.txt"
    target = {"path": path}
    assert (
        client.put(files + "/text", params=target, json={"text": "Draft"}).status_code
        == 204
    )
    listing = client.get(files, params={"path": "reports"})
    assert listing.json() == {
        "can_write": True,
        "entries": [{"name": "observation.txt", "is_dir": False, "size": 5}],
    }
    snapshot = client.get(files + "/text", params=target).json()
    assert snapshot["text"] == "Draft"
    assert (
        client.put(
            files + "/text",
            params=target,
            json={"text": "Updated", "revision": snapshot["revision"]},
        ).status_code
        == 204
    )
    assert client.get(files + "/text", params=target).json()["text"] == "Updated"
    calls = len(runtime.calls)
    assert (
        client.get(files + "/text", params={"path": "../observation.txt"}).status_code
        == 422
    )
    assert len(runtime.calls) == calls
    grant = client.post(files + "/download-token", params=target)
    assert grant.status_code == 200
    download = client.get(grant.json()["url"])
    assert download.status_code == 200 and download.content == b"Updated"
    assert download.headers["content-disposition"].endswith("observation.txt")
    expired, _ = workspace_files.create_download_grant(
        actor["workspace"], session_id, path, now=int(time.time()) - 61
    )
    assert (
        client.get(files + "/download", params={**target, "token": expired}).status_code
        == 401
    )
    assert (
        client.get(
            files + "/download", params={**target, "token": "invalid"}
        ).status_code
        == 401
    )
    token = parse_qs(urlsplit(grant.json()["url"]).query)["token"][0]
    header, payload, signature = token.split(".")
    changed = ("B" if signature.startswith("A") else "A") + signature[1:]
    assert (
        client.get(
            files + "/download",
            params={**target, "token": f"{header}.{payload}.{changed}"},
        ).status_code
        == 401
    )
    actor["permissions"].remove("agent:read")
    assert client.get(grant.json()["url"]).status_code == 403
    actor["permissions"].add("agent:read")
    assert client.delete(files, params=target).status_code == 204
    assert client.get(files, params={"path": "reports"}).json()["entries"] == []
