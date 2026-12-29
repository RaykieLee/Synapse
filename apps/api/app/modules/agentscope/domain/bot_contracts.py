"""Domain contracts for Synapse AgentScope Bot Home.

The execution state of a Bot run is deliberately separate from the six-state
business lifecycle of a Bot item.  A completed run is evidence, not acceptance.
"""

from __future__ import annotations

from typing import Final

BOT_ITEM_STATUSES: Final[tuple[str, ...]] = (
    "planned",
    "working",
    "waiting",
    "needs_you",
    "done",
    "canceled",
)
BOT_ITEM_TERMINAL_STATUSES: Final[frozenset[str]] = frozenset({"done", "canceled"})
BOT_ITEM_OPEN_STATUSES: Final[frozenset[str]] = frozenset(
    status for status in BOT_ITEM_STATUSES if status not in BOT_ITEM_TERMINAL_STATUSES
)

BOT_RUN_STATUSES: Final[tuple[str, ...]] = (
    "queued",
    "running",
    "waiting",
    "completed",
    "failed",
    "canceled",
)
BOT_RUN_ACTIVE_STATUSES: Final[frozenset[str]] = frozenset(
    {"queued", "running", "waiting"}
)
BOT_RUN_TERMINAL_STATUSES: Final[frozenset[str]] = frozenset(
    {"completed", "failed", "canceled"}
)

BOT_CONVERSATION_KINDS: Final[tuple[str, ...]] = ("home", "chat")
BOT_TRIGGER_KINDS: Final[tuple[str, ...]] = (
    "home_message",
    "manual",
    "schedule",
    "answer",
    "retry",
    "channel",
)
BOT_SOURCE_KINDS: Final[tuple[str, ...]] = (
    "manual",
    "home",
    "schedule",
    "channel",
)
BOT_MEMORY_INDEX_LINE_CAP: Final[int] = 200


def can_transition_item(current: str, target: str) -> bool:
    """Return whether a user-facing item may move from ``current`` to ``target``."""
    if current not in BOT_ITEM_STATUSES or target not in BOT_ITEM_STATUSES:
        return False
    if current in BOT_ITEM_TERMINAL_STATUSES:
        return False
    if target in {"done", "canceled"}:
        return False
    return True


def run_is_terminal(status: str) -> bool:
    return status in BOT_RUN_TERMINAL_STATUSES
