"""Fail-closed AgentScope middleware for workspace tool policies and stdio guards."""

from __future__ import annotations

import logging
import re
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from enum import Enum
from typing import Any

from security.signature import get_current_synapse_context

try:  # pragma: no cover - verified when agentscope is installed
    from agentscope.middleware import MiddlewareBase
    from agentscope.permission import PermissionBehavior, PermissionDecision

    HAS_AGENTSCOPE_MIDDLEWARE = True
except ImportError:  # pragma: no cover - offline contract testing fallback
    HAS_AGENTSCOPE_MIDDLEWARE = False

    class PermissionBehavior(str, Enum):  # type: ignore[no-redef]
        ALLOW = "allow"
        ASK = "ask"
        DENY = "deny"
        PASSTHROUGH = "passthrough"

    @dataclass(frozen=True, slots=True)
    class PermissionDecision:  # type: ignore[no-redef]
        behavior: PermissionBehavior
        message: str = ""
        decision_reason: str | None = None
        updated_input: dict[str, Any] | None = None
        suggested_rules: list[Any] | None = None
        bypass_immune: bool = False

    class MiddlewareBase:  # type: ignore[no-redef]
        """Minimal offline compatible base class matching AgentScope MiddlewareBase."""

        def is_implemented(self, hook_name: str) -> bool:
            base_method = getattr(MiddlewareBase, hook_name, None)
            sub_method = getattr(type(self), hook_name, None)
            return base_method is not sub_method

        async def on_check_permission(
            self,
            agent: Any,
            input_kwargs: dict[str, Any],
            next_handler: Callable[..., Awaitable[PermissionDecision]],
        ) -> PermissionDecision:
            _ = (agent, input_kwargs, next_handler)
            raise RuntimeError(
                f"{type(self).__name__} does not implement on_check_permission"
            )


logger = logging.getLogger(__name__)

VALID_TOOL_ACTIONS: frozenset[str] = frozenset({"allow", "ask", "deny"})
DEFAULT_HIGH_RISK_TOOLS: frozenset[str] = frozenset(
    {
        "bash",
        "shell",
        "execute_command",
        "run_command",
        "run_shell",
        "write_file",
        "edit_file",
        "delete_file",
        "remove_file",
        "execute_python",
        "code_execution",
        "http_request",
        "mcp_call",
    }
)
_SAFE_CMD_PATTERN = re.compile(r"^[A-Za-z0-9._-]+$")


def is_stdio_command_allowed(command: str, allowlist: Sequence[str]) -> bool:
    """Return True only if command is a safe executable name in the configured allowlist."""
    cleaned = command.strip()
    if not cleaned or not _SAFE_CMD_PATTERN.fullmatch(cleaned):
        return False
    allowed_set = {item.strip() for item in allowlist if item and item.strip()}
    return cleaned in allowed_set


def _explicit_policy(
    tool_name: str,
    rules: dict[str, str],
) -> str | None:
    normalized = tool_name.strip().lower()
    if not normalized:
        return "deny"

    if normalized in rules and rules[normalized] in VALID_TOOL_ACTIONS:
        return rules[normalized]

    best_prefix_len = -1
    best_prefix_action: str | None = None
    for pattern, action in rules.items():
        if action not in VALID_TOOL_ACTIONS:
            continue
        if pattern.endswith(":*") and len(pattern) > 2:
            prefix = pattern[:-1]
            if normalized.startswith(prefix) and len(prefix) > best_prefix_len:
                best_prefix_len = len(prefix)
                best_prefix_action = action
    if best_prefix_action is not None:
        return best_prefix_action

    if "*" in rules and rules["*"] in VALID_TOOL_ACTIONS:
        return rules["*"]
    return None


def evaluate_runtime_tool_decision(tool_name: str, rules: dict[str, str]) -> str:
    """Resolve exact rules, prefix rules, global rules, and built-in defaults."""
    configured = _explicit_policy(tool_name, rules)
    if configured is not None:
        return configured

    normalized = tool_name.strip().lower()
    if (
        normalized in DEFAULT_HIGH_RISK_TOOLS
        or normalized.startswith("mcp:")
        or normalized.startswith("mcp__")
    ):
        return "ask"
    return "allow"


def _extract_stdio_command(arguments: Any) -> str | None:
    if isinstance(arguments, dict):
        transport = str(arguments.get("transport") or "").strip().lower()
        cmd = arguments.get("command")
        if transport == "stdio" or isinstance(cmd, str):
            return str(cmd or "")
    return None


def _field(obj: Any, name: str) -> Any:
    if isinstance(obj, dict):
        return obj.get(name)
    return getattr(obj, name, None)


def _normalized_value(value: Any) -> str:
    raw = getattr(value, "value", value)
    return str(raw or "").strip().lower()


def _tool_name(tool_call: Any, tool: Any) -> str:
    return str(
        _field(tool_call, "name")
        or _field(tool, "name")
        or ""
    ).strip()


def _already_user_approved(tool_call: Any) -> bool:
    return _normalized_value(_field(tool_call, "state")) == "allowed"


def _permission_decision(
    action: str,
    *,
    message: str,
    reason: str,
    bypass_immune: bool = False,
) -> PermissionDecision:
    behavior = {
        "allow": PermissionBehavior.ALLOW,
        "ask": PermissionBehavior.ASK,
        "deny": PermissionBehavior.DENY,
    }.get(action, PermissionBehavior.DENY)
    return PermissionDecision(
        behavior=behavior,
        message=message,
        decision_reason=reason,
        bypass_immune=bypass_immune,
    )


class SynapseToolGuardMiddleware(MiddlewareBase):
    """Fail-closed per-workspace tool policy, sandbox guard & stdio allowlist."""

    def __init__(
        self,
        *,
        allowed_stdio_commands: Sequence[str] = (),
        disable_local_dangerous_tools: bool = False,
        external_channel: bool = False,
    ) -> None:
        self._allowed_stdio = tuple(
            item.strip() for item in allowed_stdio_commands if item and item.strip()
        )
        self._disable_local_dangerous = disable_local_dangerous_tools
        self._external_channel = external_channel

    def _evaluate(
        self,
        resolved_name: str,
        resolved_args: Any,
    ) -> tuple[str, str, str]:
        if self._external_channel:
            return ("deny", "external_channel", "IM sessions do not execute tools")
        ctx = get_current_synapse_context()
        if ctx is None:
            logger.warning(
                "agentscope.tool_guard.deny reason=missing_context tool=%s",
                resolved_name,
            )
            return (
                "deny",
                "missing_context",
                "拒绝执行：缺少已校验的租户/工作空间上下文",
            )

        lowered_name = resolved_name.lower()
        stdio_cmd = _extract_stdio_command(resolved_args)
        if self._disable_local_dangerous and (
            stdio_cmd is not None
            or lowered_name
            in DEFAULT_HIGH_RISK_TOOLS - {"http_request", "mcp_call"}
        ):
            logger.warning(
                "agentscope.tool_guard.decision request_id=%s tenant_id=%s workspace_id=%s actor_user_id=%s tool=%s decision=deny reason=no_sandbox_local_tools_disabled",
                ctx.request_id,
                ctx.tenant_id,
                ctx.workspace_id,
                ctx.actor_user_id,
                resolved_name,
            )
            return (
                "deny",
                "no_sandbox_local_tools_disabled",
                "拒绝执行：当前部署未启用 K8s 沙箱，本地危险工具与 stdio 执行已被禁用",
            )

        if stdio_cmd is not None and not is_stdio_command_allowed(
            stdio_cmd, self._allowed_stdio
        ):
            logger.warning(
                "agentscope.tool_guard.decision request_id=%s tenant_id=%s workspace_id=%s actor_user_id=%s tool=%s decision=deny reason=stdio_not_allowed",
                ctx.request_id,
                ctx.tenant_id,
                ctx.workspace_id,
                ctx.actor_user_id,
                resolved_name or "stdio",
            )
            return (
                "deny",
                "stdio_not_allowed",
                "拒绝执行：该 stdio 命令不在工作空间允许列表中",
            )

        decision = evaluate_runtime_tool_decision(resolved_name, ctx.tool_policy)
        logger.info(
            "agentscope.tool_guard.decision request_id=%s tenant_id=%s workspace_id=%s actor_user_id=%s tool=%s decision=%s reason=workspace_tool_policy",
            ctx.request_id,
            ctx.tenant_id,
            ctx.workspace_id,
            ctx.actor_user_id,
            resolved_name,
            decision,
        )
        if decision == "deny":
            message = "拒绝执行：工作空间工具策略禁止调用该工具"
        elif decision == "ask":
            message = "该工具调用需要人工审批后才能执行"
        else:
            message = "工作空间工具策略已自动放行该工具"
        return decision, "workspace_tool_policy", message

    async def on_check_permission(
        self,
        agent: Any,
        input_kwargs: dict[str, Any],
        next_handler: Callable[..., Awaitable[PermissionDecision]] | None = None,
    ) -> PermissionDecision:
        payload = input_kwargs if isinstance(input_kwargs, dict) else {}
        tool_call = payload.get("tool_call")
        tool = payload.get("tool")
        tool_input = payload.get("tool_input")
        resolved_args = tool_input if isinstance(tool_input, dict) else {}
        resolved_name = _tool_name(tool_call, tool)
        decision, reason, message = self._evaluate(resolved_name, resolved_args)

        if decision == "deny":
            return _permission_decision("deny", message=message, reason=reason)

        if decision == "ask":
            if _already_user_approved(tool_call):
                return _permission_decision(
                    "allow",
                    message="该工具调用已由用户确认，允许执行。",
                    reason="user_confirmed",
                )
            return _permission_decision(
                "ask",
                message=message,
                reason=reason,
                bypass_immune=True,
            )

        # Workspace policy "allow" auto-approves normal built-in ASK prompts,
        # while preserving hard built-in denials (for example unsafe paths).
        if _already_user_approved(tool_call) or next_handler is None:
            return _permission_decision("allow", message=message, reason=reason)
        try:
            core_decision = await next_handler(
                tool_call=tool_call,
                tool=tool,
                tool_input=resolved_args,
            )
        except Exception:
            logger.exception(
                "agentscope.tool_guard.deny reason=permission_engine_error tool=%s",
                resolved_name,
            )
            return _permission_decision(
                "deny",
                message="权限校验失败，工具执行已被拒绝。",
                reason="permission_engine_error",
            )
        core_behavior = _normalized_value(getattr(core_decision, "behavior", None))
        if core_behavior == "deny":
            return core_decision
        ctx = get_current_synapse_context()
        explicitly_allowed = ctx is not None and _explicit_policy(resolved_name, ctx.tool_policy) == "allow"
        if core_behavior == "ask" and (
            core_decision.bypass_immune or (core_decision.suggested_rules and not explicitly_allowed)
        ):
            return core_decision
        return _permission_decision("allow", message=message, reason=reason)
