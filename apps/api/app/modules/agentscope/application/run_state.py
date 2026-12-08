from dataclasses import dataclass
from typing import Any

from app.modules.agentscope.domain.workflows import RunStatus


@dataclass(frozen=True)
class RunOutcome:
    status: RunStatus
    result: dict[str, Any] | None = None
    pending: list[dict[str, Any]] | None = None
    checkpoint: dict[str, Any] | None = None
    error_code: str | None = None
