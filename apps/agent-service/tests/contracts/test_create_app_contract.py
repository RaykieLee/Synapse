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
