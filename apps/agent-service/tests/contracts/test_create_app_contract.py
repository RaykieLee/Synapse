"""Upstream AgentScope 2.0.13 compatibility contract tests."""

from __future__ import annotations

import asyncio
import inspect
import sys
from pathlib import Path

import pytest

agentscope = pytest.importorskip("agentscope")

AGENT_SERVICE_DIR = Path(__file__).resolve().parents[2]
if str(AGENT_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_SERVICE_DIR))


def test_create_app_accepts_synapse_extension_parameters() -> None:
    from agentscope.app import create_app
    from agentscope.app.access import (
        ResourceAccessPolicyBase,
        ResourceKind,
        ResourceRef,
    )
    from agentscope.middleware import MiddlewareBase
    from agentscope.tool import ToolBase

    from extensions.access_policy import SynapseWorkspaceReadOnlyPolicy
    from extensions.knowledge_tool import SynapseKnowledgeSearchTool
    from extensions.tool_guard import SynapseToolGuardMiddleware

    sig = inspect.signature(create_app)
    for param_name in (
        "storage",
        "message_bus",
        "workspace_manager",
        "resource_access_policy",
        "enable_scheduler",
        "enable_index_worker",
        "enable_channel_worker",
        "allowed_stdio_commands",
    ):
        assert param_name in sig.parameters

    assert "extra_agent_middlewares" in sig.parameters
    assert "extra_agent_tools" in sig.parameters
    assert issubclass(SynapseWorkspaceReadOnlyPolicy, ResourceAccessPolicyBase)
    assert issubclass(SynapseToolGuardMiddleware, MiddlewareBase)
    assert issubclass(SynapseKnowledgeSearchTool, ToolBase)
    assert ResourceKind.AGENT
    assert ResourceKind.CREDENTIAL
    assert ResourceKind.KNOWLEDGE_BASE
    assert ResourceRef


def test_build_app_wires_agent_middleware_and_tools_factories(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import main
    from extensions.agent_features import TeamPolicy, TurnObservability
    from extensions.knowledge_tool import SynapseKnowledgeSearchTool
    from extensions.run_scope import SynapseRunScopeMiddleware
    from extensions.tool_guard import SynapseToolGuardMiddleware

    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", "t" * 40)
    monkeypatch.setenv("AGENTSCOPE_WORKSPACE_BACKEND", "k8s")
    monkeypatch.setenv("AGENTSCOPE_SYNAPSE_API_URL", "http://api:8000")
    monkeypatch.setenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", "uvx,npx")
    monkeypatch.setenv("AGENTSCOPE_MODEL_BASE_URL", "")

    captured: dict[str, object] = {}

    class _FakeApp:
        def get(self, *_args, **_kwargs):
            return lambda fn: fn

        def middleware(self, *_args, **_kwargs):
            return lambda fn: fn

        def include_router(self, _router):
            pass

    class _FakeBus:
        async def registry_get(self, *_args):
            return None

    def _fake_create_app(
        *,
        storage,
        message_bus,
        workspace_manager,
        resource_access_policy,
        enable_scheduler,
        enable_index_worker,
        enable_channel_worker,
        extra_agent_middlewares,
        extra_agent_tools,
        allowed_stdio_commands,
        **_kwargs,
    ):
        captured.update(
            {
                "storage": storage,
                "message_bus": message_bus,
                "workspace_manager": workspace_manager,
                "resource_access_policy": resource_access_policy,
                "enable_scheduler": enable_scheduler,
                "enable_index_worker": enable_index_worker,
                "enable_channel_worker": enable_channel_worker,
                "extra_agent_middlewares": extra_agent_middlewares,
                "extra_agent_tools": extra_agent_tools,
                "allowed_stdio_commands": allowed_stdio_commands,
            }
        )
        return _FakeApp()

    monkeypatch.setattr(main, "create_app", _fake_create_app)
    monkeypatch.setattr(main, "storage", lambda: object())
    monkeypatch.setattr(main, "RedisMessageBus", lambda **_kwargs: _FakeBus())
    monkeypatch.setattr(main, "workspace_manager", lambda: object())

    main.build_app()

    middleware_factory = captured["extra_agent_middlewares"]
    tool_factory = captured["extra_agent_tools"]
    assert callable(middleware_factory)
    assert callable(tool_factory)

    async def _resolve() -> tuple[list[object], list[object]]:
        middlewares = await middleware_factory("user-1", "agent-1", "session-1")
        tools = await tool_factory("user-1", "agent-1", "session-1")
        return middlewares, tools

    middlewares, tools = asyncio.run(_resolve())
    assert [type(middleware) for middleware in middlewares] == [
        SynapseRunScopeMiddleware,
        TurnObservability,
        TeamPolicy,
        SynapseToolGuardMiddleware,
    ]
    assert middlewares[2].denied("TeamCreate")
    assert middlewares[1].tracing is False
    assert len(tools) == 1
    assert isinstance(tools[0], SynapseKnowledgeSearchTool)
    assert captured["enable_scheduler"] is False
    assert captured["enable_index_worker"] is False
    assert captured["enable_channel_worker"] is False
    assert captured["allowed_stdio_commands"] == ["uvx", "npx"]


def test_build_app_exposes_signed_hub_skill_package_route(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import hashlib
    import hmac
    import io
    import json
    import time
    import zipfile
    from types import SimpleNamespace

    from agentscope.app.deps import get_current_user_id
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    import main
    from security.signature import body_sha256_hex, canonical_request_string

    secret = "t" * 40
    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", secret)
    monkeypatch.setenv("AGENTSCOPE_WORKSPACE_BACKEND", "k8s")
    monkeypatch.setenv("AGENTSCOPE_SYNAPSE_API_URL", "http://api:8000")
    monkeypatch.setenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", "uvx,npx")
    monkeypatch.setenv("AGENTSCOPE_MODEL_BASE_URL", "")

    archive_buf = io.BytesIO()
    with zipfile.ZipFile(archive_buf, "w") as zf:
        zf.writestr(
            "demo-skill/SKILL.md",
            "---\nname: demo-skill\ndescription: Demo\n---\nUse demo instructions.",
        )
        zf.writestr("demo-skill/reference.txt", "hello")
    archive_bytes = archive_buf.getvalue()

    class _FakeSkillHub:
        async def download(self, user_id: str, card_id: str, version: str | None = None):
            assert user_id
            assert card_id == "owner/demo-skill"
            assert version == "1.0.0"

            async def _stream():
                yield archive_bytes

            return SimpleNamespace(format="zip", stream=_stream())

    class _FakeBus:
        async def registry_get(self, *_args):
            return None

    def _fake_create_app(
        *,
        extra_agent_middlewares,
        extra_agent_tools,
        allowed_stdio_commands,
        **_kwargs,
    ):
        _ = (extra_agent_middlewares, extra_agent_tools, allowed_stdio_commands)
        app = FastAPI()
        app.state.skill_hubs = {"clawhub": _FakeSkillHub()}
        app.dependency_overrides[get_current_user_id] = lambda: "user-1"
        return app

    monkeypatch.setattr(main, "create_app", _fake_create_app)
    monkeypatch.setattr(main, "storage", lambda: object())
    monkeypatch.setattr(main, "RedisMessageBus", lambda **_kwargs: _FakeBus())
    monkeypatch.setattr(main, "workspace_manager", lambda: object())

    app = main.build_app()
    path = "/synapse/workspace/hub/skill-package"
    body = json.dumps(
        {"hub_id": "clawhub", "card_id": "owner/demo-skill", "version": "1.0.0"},
        separators=(",", ":"),
    ).encode("utf-8")
    owner = hashlib.sha256(b"actor-1").hexdigest()
    ws_owner = hashlib.sha256(b"workspace-1").hexdigest()
    ts = str(int(time.time()))
    headers = {
        "authorization": f"Bearer {secret}",
        "content-type": "application/json",
        "x-user-id": owner,
        "x-synapse-workspace-owner-id": ws_owner,
        "x-synapse-tenant-id": "11111111-1111-1111-1111-111111111111",
        "x-synapse-workspace-id": "22222222-2222-2222-2222-222222222222",
        "x-synapse-actor-id": "33333333-3333-3333-3333-333333333333",
        "x-synapse-request-id": "req-hub-skill-package-1",
        "x-synapse-timestamp": ts,
        "x-synapse-tool-policy": "",
    }
    canonical = canonical_request_string(
        "POST", path, "", body_sha256_hex(body), headers
    )
    headers["x-synapse-signature"] = hmac.new(
        secret.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    with TestClient(app) as client:
        response = client.post(path, content=body, headers=headers)

    assert response.status_code == 200
    assert response.json() == {
        "instructions": "Use demo instructions.",
        "files": {"reference.txt": "aGVsbG8="},
    }
