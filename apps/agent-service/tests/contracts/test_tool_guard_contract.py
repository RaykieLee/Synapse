"""Contract tests for SynapseToolGuardMiddleware and stdio allowlist."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import sys
from pathlib import Path
from types import SimpleNamespace

AGENT_SERVICE_DIR = Path(__file__).resolve().parents[2]
if str(AGENT_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(AGENT_SERVICE_DIR))

from config import AgentServiceConfig  # noqa: E402
from extensions.tool_guard import (  # noqa: E402
    MiddlewareBase,
    PermissionBehavior,
    PermissionDecision,
    SynapseToolGuardMiddleware,
    is_stdio_command_allowed,
)
from security.signature import SYNAPSE_CONTEXT, SynapseRequestContext  # noqa: E402

OWNER_HEX = hashlib.sha256(b"actor-1").hexdigest()
WS_HEX = hashlib.sha256(b"ws-1").hexdigest()


def _behavior(decision: PermissionDecision) -> str:
    raw = getattr(decision.behavior, "value", decision.behavior)
    return str(raw).strip().lower()


def _call_guard(
    guard: SynapseToolGuardMiddleware,
    tool_name: str,
    tool_input: dict[str, object] | None = None,
    *,
    state: str = "pending",
    next_behavior: str = "ask",
) -> PermissionDecision:
    async def _run() -> PermissionDecision:
        async def _next(**_kwargs):
            return PermissionDecision(
                behavior={
                    "allow": PermissionBehavior.ALLOW,
                    "ask": PermissionBehavior.ASK,
                    "deny": PermissionBehavior.DENY,
                }[next_behavior],
                message="core permission decision",
            )

        tool_call = SimpleNamespace(name=tool_name, state=state)
        tool = SimpleNamespace(name=tool_name)
        return await guard.on_check_permission(
            agent=None,
            input_kwargs={
                "tool_call": tool_call,
                "tool": tool,
                "tool_input": tool_input or {},
            },
            next_handler=_next,
        )

    return asyncio.run(_run())


def test_tool_guard_fail_closed_without_context() -> None:
    guard = SynapseToolGuardMiddleware()
    assert isinstance(guard, MiddlewareBase)
    assert guard.is_implemented("on_check_permission")
    decision = _call_guard(guard, "bash", {"cmd": "ls"})
    assert _behavior(decision) == "deny"
    assert decision.decision_reason == "missing_context"


def test_tool_guard_policy_precedence_and_audit_log(caplog) -> None:
    caplog.set_level(logging.INFO)
    guard = SynapseToolGuardMiddleware()
    ctx = SynapseRequestContext(
        runtime_owner_id=OWNER_HEX,
        tenant_id="tenant-1",
        workspace_id="ws-1",
        workspace_owner_id=WS_HEX,
        actor_user_id="actor-1",
        request_id="req-guard-1",
        timestamp=1_700_000_000,
        tool_policy={
            "*": "deny",
            "mcp:*": "ask",
            "mcp:weather": "allow",
        },
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        assert _behavior(_call_guard(guard, "mcp:weather")) == "allow"
        github = _call_guard(guard, "mcp:github")
        assert _behavior(github) == "ask"
        assert github.bypass_immune is True
        assert _behavior(_call_guard(guard, "calculator")) == "deny"
    finally:
        SYNAPSE_CONTEXT.reset(token)

    assert any(
        "req-guard-1" in rec.message and "tenant-1" in rec.message
        for rec in caplog.records
    )


def test_tool_guard_builtin_high_risk_defaults_to_ask() -> None:
    guard = SynapseToolGuardMiddleware()
    ctx = SynapseRequestContext(
        runtime_owner_id=OWNER_HEX,
        tenant_id="tenant-1",
        workspace_id="ws-1",
        workspace_owner_id=WS_HEX,
        actor_user_id="actor-1",
        request_id="req-guard-2",
        timestamp=1_700_000_000,
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        assert _behavior(_call_guard(guard, "bash")) == "ask"
        assert _behavior(_call_guard(guard, "write_file")) == "ask"
        assert _behavior(_call_guard(guard, "search_docs")) == "allow"
    finally:
        SYNAPSE_CONTEXT.reset(token)


def test_stdio_allowlist_default_empty_denies_all(monkeypatch) -> None:
    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", "x" * 36)
    monkeypatch.delenv("AGENTSCOPE_ALLOWED_STDIO_COMMANDS", raising=False)
    cfg = AgentServiceConfig.from_env()
    assert cfg.allowed_stdio_commands == ()

    guard = SynapseToolGuardMiddleware(
        allowed_stdio_commands=cfg.allowed_stdio_commands
    )
    ctx = SynapseRequestContext(
        runtime_owner_id=OWNER_HEX,
        tenant_id="tenant-1",
        workspace_id="ws-1",
        workspace_owner_id=WS_HEX,
        actor_user_id="actor-1",
        request_id="req-guard-3",
        timestamp=1_700_000_000,
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        assert (
            _behavior(
                _call_guard(
                    guard,
                    "mcp:local",
                    {"transport": "stdio", "command": "npx"},
                )
            )
            == "deny"
        )
    finally:
        SYNAPSE_CONTEXT.reset(token)

    assert not is_stdio_command_allowed("npx", cfg.allowed_stdio_commands)
    assert is_stdio_command_allowed("uvx", ("uvx", "mcp-server"))
    assert not is_stdio_command_allowed("uvx; rm -rf /", ("uvx",))


def test_no_sandbox_mode_disables_local_dangerous_tools_even_with_allow_policy(
    monkeypatch,
) -> None:
    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", "x" * 36)
    monkeypatch.setenv("AGENTSCOPE_WORKSPACE_BACKEND", "local")
    monkeypatch.delenv("AGENTSCOPE_DISABLE_LOCAL_DANGEROUS_TOOLS", raising=False)
    cfg = AgentServiceConfig.from_env()
    assert cfg.workspace_backend == "local"
    assert cfg.disable_local_dangerous_tools is True

    guard = SynapseToolGuardMiddleware(
        allowed_stdio_commands=("uvx",),
        disable_local_dangerous_tools=cfg.disable_local_dangerous_tools,
    )
    ctx = SynapseRequestContext(
        runtime_owner_id=OWNER_HEX,
        tenant_id="tenant-1",
        workspace_id="ws-1",
        workspace_owner_id=WS_HEX,
        actor_user_id="actor-1",
        request_id="req-guard-4",
        timestamp=1_700_000_000,
        tool_policy={"bash": "allow", "execute_python": "allow"},
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        assert _behavior(_call_guard(guard, "bash")) == "deny"
        assert _behavior(_call_guard(guard, "execute_python")) == "deny"
        assert (
            _behavior(
                _call_guard(
                    guard,
                    "mcp:local",
                    {"transport": "stdio", "command": "uvx"},
                )
            )
            == "deny"
        )
        # Knowledge search and normal non-dangerous tools remain allowed
        assert _behavior(_call_guard(guard, "synapse_knowledge_search")) == "allow"
    finally:
        SYNAPSE_CONTEXT.reset(token)


def test_tool_guard_respects_confirmed_calls_and_hard_denies() -> None:
    guard = SynapseToolGuardMiddleware()
    ctx = SynapseRequestContext(
        runtime_owner_id=OWNER_HEX,
        tenant_id="tenant-1",
        workspace_id="ws-1",
        workspace_owner_id=WS_HEX,
        actor_user_id="actor-1",
        request_id="req-guard-5",
        timestamp=1_700_000_000,
        tool_policy={"bash": "ask", "mcp:weather": "allow"},
    )
    token = SYNAPSE_CONTEXT.set(ctx)
    try:
        # A call already confirmed by the user via native HITL must not re-ask.
        confirmed = _call_guard(guard, "bash", state="allowed")
        assert _behavior(confirmed) == "allow"
        assert confirmed.decision_reason == "user_confirmed"

        # Workspace auto-allow does not override a hard built-in denial.
        hard_denied = _call_guard(
            guard,
            "mcp:weather",
            next_behavior="deny",
        )
        assert _behavior(hard_denied) == "deny"
    finally:
        SYNAPSE_CONTEXT.reset(token)
