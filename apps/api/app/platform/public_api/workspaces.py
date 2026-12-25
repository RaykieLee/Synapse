"""Stable workspace lookup contracts for business modules."""

import uuid
from typing import Protocol


class WorkspaceDirectory(Protocol):
    def exists_in_tenant(
        self, *, tenant_id: uuid.UUID, workspace_id: uuid.UUID
    ) -> bool: ...

    def list_active_workspace_ids(
        self, *, tenant_id: uuid.UUID
    ) -> list[uuid.UUID]: ...
