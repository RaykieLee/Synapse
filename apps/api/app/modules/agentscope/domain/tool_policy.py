"""Workspace tool risk policy classification and rule matching."""

from __future__ import annotations

from collections.abc import Mapping

from app.modules.agentscope.domain.resource_scope import AgentScopeValidationError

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


def normalize_tool_name(raw_name: str) -> str:
    """Validate and normalize a tool name or pattern (`exact`, `prefix:*`, `*`)."""
    cleaned = raw_name.strip().lower()
    if not cleaned or len(cleaned) > 160:
        raise AgentScopeValidationError(
            "工具名称或匹配规则需为 1–160 个字符",
            code="INVALID_TOOL_NAME",
        )
    if any(ch.isspace() for ch in cleaned):
        raise AgentScopeValidationError(
            "工具名称规则不得包含空白字符",
            code="INVALID_TOOL_NAME",
        )
    return cleaned


def validate_tool_action(action: str) -> str:
    """Validate risk policy decision value."""
    normalized = action.strip().lower()
    if normalized not in VALID_TOOL_ACTIONS:
        raise AgentScopeValidationError(
            "工具风控策略动作仅支持 allow、ask 或 deny",
            code="INVALID_TOOL_POLICY_ACTION",
        )
    return normalized


def evaluate_tool_policy(tool_name: str, rules: Mapping[str, str]) -> str:
    """Evaluate exact -> prefix:* -> global * -> built-in high-risk ask -> allow."""
    normalized = tool_name.strip().lower()
    lowered_rules = {
        k.strip().lower(): v.strip().lower()
        for k, v in rules.items()
        if v.strip().lower() in VALID_TOOL_ACTIONS
    }
    if normalized in lowered_rules:
        return lowered_rules[normalized]

    best_prefix_len = -1
    best_prefix_action: str | None = None
    for pattern, action in lowered_rules.items():
        if pattern.endswith(":*") and len(pattern) > 2:
            prefix = pattern[:-1]
            if normalized.startswith(prefix) and len(prefix) > best_prefix_len:
                best_prefix_len = len(prefix)
                best_prefix_action = action
    if best_prefix_action is not None:
        return best_prefix_action

    if "*" in lowered_rules:
        return lowered_rules["*"]

    if (
        normalized in DEFAULT_HIGH_RISK_TOOLS
        or normalized.startswith("mcp:")
        or normalized.startswith("mcp__")
    ):
        return "ask"
    return "allow"
