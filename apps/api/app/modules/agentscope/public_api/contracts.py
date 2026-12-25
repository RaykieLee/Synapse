"""Framework-free public contracts for Synapse AgentScope resources."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

ResourceScope = Literal["personal", "workspace"]
ResourceType = Literal["agent", "session", "mcp", "skill", "knowledge_base"]


@dataclass(frozen=True, slots=True)
class RuntimeResourceSummary:
    """Stable read-only summary shared across module boundaries."""

    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    resource_type: ResourceType
    resource_scope: ResourceScope
    name: str
    description: str
    runtime_provider: str
    runtime_owner_id: str
    runtime_resource_id: str
    status: str
    version: int
    created_at: datetime
    updated_at: datetime
