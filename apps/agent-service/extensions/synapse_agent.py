"""Custom AgentScope 2.0.13 Agent subclass applying per-agent P0/P1 behavior."""

from __future__ import annotations

import fnmatch
import logging
from contextvars import ContextVar
from typing import Any

from agentscope.agent import Agent, InjectionConfig
from agentscope.tool import (
    TaskCreate,
    TaskGet,
    TaskList,
    TaskUpdate,
    ToolBase,
    ToolGroup,
    Toolkit,
)

logger = logging.getLogger(__name__)

# Set per turn inside extra_agent_middlewares (same asyncio task as Agent.__init__).
TURN_BEHAVIOR: ContextVar[dict[str, Any] | None] = ContextVar(
    "synapse_turn_behavior", default=None
)

PLAN_TOOL_FACTORIES = (TaskCreate, TaskGet, TaskList, TaskUpdate)


def _build_injection_config(raw: dict[str, Any] | None) -> InjectionConfig:
    cfg = raw or {}
    enabled = bool(cfg.get("enabled", True))
    if not enabled:
        return InjectionConfig(inject_runtime_state=False)
    ratio = cfg.get("context_buffer_ratio")
    if ratio is not None:
        ratio = float(ratio)
    retries = max(3, int(cfg.get("tool_retries_limit", 3)))
    interval = max(0.0, float(cfg.get("time_interval", 0.5)))
    timezone = str(cfg.get("timezone") or "Asia/Shanghai").strip() or "Asia/Shanghai"
    emit_hint_event = bool(cfg.get("emit_hint_event", True))
    return InjectionConfig(
        inject_runtime_state=True,
        timezone=timezone,
        time_interval=interval,
        tool_retries_limit=retries,
        context_buffer_ratio=ratio,
        emit_hint_event=emit_hint_event,
    )


def _apply_plan_tools(toolkit: Toolkit, enabled: bool) -> None:
    if not enabled:
        return
    existing: set[str] = set()
    for group in toolkit.tool_groups:
        for tool in group.tools or []:
            existing.add(getattr(tool, "name", ""))
    to_add = []
    for factory in PLAN_TOOL_FACTORIES:
        instance = factory()
        if instance.name not in existing:
            to_add.append(instance)
    if to_add:
        basic_group = next((g for g in toolkit.tool_groups if g.name == "basic"), None)
        if basic_group is not None:
            basic_group.tools = list(basic_group.tools or []) + to_add
        else:
            toolkit.tool_groups.insert(0, ToolGroup(name="basic", tools=to_add))


def _matches_any(name: str, patterns: list[str]) -> bool:
    for pat in patterns:
        cleaned = str(pat or "").strip()
        if not cleaned:
            continue
        if cleaned == name or fnmatch.fnmatch(name, cleaned):
            return True
    return False


def _apply_tool_groups(toolkit: Toolkit, specs: list[dict[str, Any]]) -> None:
    if not specs:
        return
    existing_names = {g.name for g in toolkit.tool_groups}
    basic_group = next((g for g in toolkit.tool_groups if g.name == "basic"), None)
    if basic_group is None:
        return

    basic_tools: list[ToolBase] = list(basic_group.tools or [])
    moved_tools: set[str] = set()

    for spec in specs:
        name = str(spec.get("name") or "").strip()
        if not name or name == "basic" or name in existing_names:
            continue
        patterns = [str(p) for p in (spec.get("tool_patterns") or []) if str(p).strip()]
        if not patterns:
            continue
        matched: list[ToolBase] = []
        for tool in basic_tools:
            tname = getattr(tool, "name", "")
            if tname and tname not in moved_tools and _matches_any(tname, patterns):
                matched.append(tool)
                moved_tools.add(tname)
        if not matched:
            continue
        toolkit.tool_groups.append(
            ToolGroup(
                name=name,
                description=str(spec.get("description") or f"Tools for {name}"),
                instructions=str(spec.get("instructions") or "").strip() or None,
                tools=matched,
            )
        )
        existing_names.add(name)

    if moved_tools:
        basic_group.tools = [
            t for t in basic_tools if getattr(t, "name", "") not in moved_tools
        ]


class SynapseAgent(Agent):
    """AgentScope Agent applying Synapse per-agent P0/P1 configuration."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        behavior = TURN_BEHAVIOR.get() or {}

        # P0.1: Environment Awareness (InjectionConfig)
        if "injection_config" not in kwargs or kwargs["injection_config"] is None:
            kwargs["injection_config"] = _build_injection_config(
                behavior.get("injection_config")
            )

        # P0.3: Offload Context toggle
        if not behavior.get("offload_enabled", True):
            kwargs["offloader"] = None

        # P0.2: Plan Tools & P1.5: Tool Groups / Meta Tool
        toolkit = kwargs.get("toolkit")
        if isinstance(toolkit, Toolkit):
            try:
                _apply_plan_tools(toolkit, bool(behavior.get("plan_tools_enabled", False)))
                _apply_tool_groups(toolkit, list(behavior.get("tool_groups") or []))
            except Exception:
                logger.warning(
                    "Failed to apply Synapse toolkit customizations", exc_info=True
                )

        super().__init__(*args, **kwargs)
