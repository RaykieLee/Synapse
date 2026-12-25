"""Thin read-only ResourceAccessPolicyBase allowing workspace-shared reads."""

from __future__ import annotations

import inspect
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from enum import Enum
from typing import Any

from security.signature import SynapseRequestContext, get_current_synapse_context

try:  # pragma: no cover - verified explicitly by test_create_app_contract
    from agentscope.app.access import (
        ResourceAccessPolicyBase,
        ResourceKind,
        ResourcePermission,
        ResourceRef,
    )

    HAS_AGENTSCOPE_ACCESS = True
except ImportError:
    HAS_AGENTSCOPE_ACCESS = False

    class ResourceKind(str, Enum):  # type: ignore[no-redef]
        AGENT = "agent"
        CREDENTIAL = "credential"
        KNOWLEDGE_BASE = "knowledge_base"

    class ResourcePermission(str, Enum):  # type: ignore[no-redef]
        READ = "read"
        EDIT = "edit"

    @dataclass(frozen=True, slots=True)
    class ResourceRef:  # type: ignore[no-redef]
        kind: ResourceKind
        owner_id: str
        resource_id: str
        permission: ResourcePermission = ResourcePermission.READ

    class ResourceAccessPolicyBase:  # type: ignore[no-redef]
        async def list_accessible(
            self,
            viewer_id: str,
            kind: ResourceKind,
            storage: Any,
        ) -> list[ResourceRef]:
            return []

        async def can_edit(
            self,
            viewer_id: str,
            kind: ResourceKind,
            owner_id: str,
            resource_id: str,
            storage: Any,
        ) -> bool:
            return False


async def _maybe_await(value: Any) -> Any:
    if inspect.isawaitable(value):
        return await value
    return value


def _extract_record_id(record: Any) -> str | None:
    if isinstance(record, dict):
        raw = record.get("id") or record.get("resource_id") or record.get("agent_id")
        return str(raw) if raw else None
    for attr in ("id", "resource_id", "agent_id", "credential_id"):
        value = getattr(record, attr, None)
        if value:
            return str(value)
    return None


def _build_read_ref(
    *,
    kind: ResourceKind,
    owner_id: str,
    resource_id: str,
) -> ResourceRef:
    return ResourceRef(
        kind=kind,
        owner_id=owner_id,
        resource_id=resource_id,
        permission=ResourcePermission.READ,
    )


class SynapseWorkspaceReadOnlyPolicy(ResourceAccessPolicyBase):
    """Grants READ-only visibility to workspace-shared agents and credentials."""

    def __init__(
        self,
        resolve_context: Callable[[str], Awaitable[SynapseRequestContext | None]]
        | None = None,
        *,
        visible_knowledge: Callable[[SynapseRequestContext], Awaitable[list[str]]]
        | None = None,
    ) -> None:
        self._resolve_context = resolve_context
        self._visible_knowledge = visible_knowledge

    async def list_accessible(
        self,
        viewer_id: str,
        kind: ResourceKind,
        storage: Any,
    ) -> list[ResourceRef]:
        ctx = get_current_synapse_context()
        if ctx is None and self._resolve_context is not None:
            ctx = await self._resolve_context(viewer_id)
        if ctx is None:
            return []
        if ctx.runtime_owner_id != viewer_id:
            return []
        if ctx.workspace_owner_id == viewer_id:
            # Already operating as the workspace owner; no secondary shared grant needed.
            return []
        if kind is ResourceKind.KNOWLEDGE_BASE and self._visible_knowledge is not None:
            return [
                _build_read_ref(
                    kind=kind, owner_id=ctx.workspace_owner_id, resource_id=resource_id
                )
                for resource_id in await self._visible_knowledge(ctx)
            ]
        if kind not in (ResourceKind.AGENT, ResourceKind.CREDENTIAL):
            return []

        method_name = (
            "list_agents" if kind == ResourceKind.AGENT else "list_credentials"
        )
        list_fn = getattr(storage, method_name, None)
        if not callable(list_fn):
            return []

        try:
            records = await _maybe_await(list_fn(user_id=ctx.workspace_owner_id))
        except TypeError:
            records = await _maybe_await(list_fn(ctx.workspace_owner_id))

        if not records:
            return []
        refs: list[ResourceRef] = []
        for record in records:
            record_id = _extract_record_id(record)
            if not record_id:
                continue
            refs.append(
                _build_read_ref(
                    kind=kind,
                    owner_id=ctx.workspace_owner_id,
                    resource_id=record_id,
                )
            )
        return refs

    async def can_edit(
        self,
        viewer_id: str,
        kind: ResourceKind,
        owner_id: str,
        resource_id: str,
        storage: Any,
    ) -> bool:
        """Strictly forbid edits except by the resource's own partition key."""
        _ = (kind, resource_id, storage)
        return bool(viewer_id) and viewer_id == owner_id
