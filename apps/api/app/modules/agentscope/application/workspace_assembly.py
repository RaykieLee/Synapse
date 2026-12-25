"""Resolve authorized desired resources and reconcile native session workspaces."""

import asyncio
import json
from uuid import UUID

from pydantic import BaseModel, Field
from sqlmodel import Session, col, select

from app.modules.agentscope.application.runtime_port import RuntimeRequestContext
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    AgentScopeValidationError,
    ResourceNotFoundError,
    actor_owner_id,
    workspace_owner_id,
)
from app.modules.agentscope.domain.ssrf_guard import (
    validate_remote_mcp_url,
    validate_stdio_command,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.platform.public_api import get_sensitive_value_protector
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork


class MountSpec(BaseModel):
    id: UUID
    revision: int
    kind: str
    name: str
    description: str = ""
    instructions: str = ""
    mcp_config: dict | None = None
    files: dict[str, str] = Field(default_factory=dict)


class MountSnapshot(BaseModel):
    items: list[MountSpec] = Field(default_factory=list)


class MountOutcome(BaseModel):
    failed: list[UUID] = Field(default_factory=list)


def scoped(session, workspace):
    return WorkspaceUnitOfWork(
        session, tenant_id=workspace.tenant_id, workspace_id=workspace.workspace_id
    )


def runtime_context(workspace, request_id):
    tenant, ws, user = workspace.tenant_id, workspace.workspace_id, workspace.user_id
    return RuntimeRequestContext(
        tenant,
        ws,
        user,
        actor_owner_id(tenant, ws, user),
        workspace_owner_id(tenant, ws),
        request_id,
    )


def own_sessions(workspace):
    return select(RuntimeResource).where(
        RuntimeResource.tenant_id == workspace.tenant_id,
        RuntimeResource.workspace_id == workspace.workspace_id,
        RuntimeResource.resource_type == "session",
        RuntimeResource.resource_scope == "personal",
        RuntimeResource.owner_user_id == workspace.user_id,
        RuntimeResource.status == "active",
    )


def visible_resources(workspace):
    return select(RuntimeResource).where(
        RuntimeResource.tenant_id == workspace.tenant_id,
        RuntimeResource.workspace_id == workspace.workspace_id,
        col(RuntimeResource.resource_type).in_(("mcp", "skill")),
        RuntimeResource.status == "active",
        (RuntimeResource.resource_scope == "workspace")
        | (
            (RuntimeResource.resource_scope == "personal")
            & (RuntimeResource.owner_user_id == workspace.user_id)
        ),
    )


def session_binding(session, workspace, session_id):
    with scoped(session, workspace):
        row = session.exec(
            own_sessions(workspace).where(RuntimeResource.id == session_id)
        ).first()
        if row is None or not row.config_json.get("runtime_agent_id"):
            raise ResourceNotFoundError(
                "会话不可用或未绑定智能体", code="SESSION_NOT_FOUND"
            )
        return row.config_json["runtime_agent_id"], row.runtime_resource_id


def _decrypt(row, key):
    try:
        payload = json.loads(
            get_sensitive_value_protector().decrypt(row.config_json[key])
        )
        if (
            payload["v"],
            payload["tenant_id"],
            payload["workspace_id"],
            payload["resource_id"],
        ) != (
            1,
            str(row.tenant_id),
            str(row.workspace_id),
            str(row.id),
        ):
            raise ValueError
        return payload
    except Exception:
        raise AgentScopeValidationError(
            "无法读取 MCP 凭据，请重新配置", code="MCP_CONFIGURATION_UNAVAILABLE"
        ) from None


def to_mount(row: RuntimeResource) -> MountSpec:
    cfg = row.config_json
    mcp_config = None
    if row.resource_type == "mcp":
        if cfg.get("encrypted_mcp"):
            mcp_config = _decrypt(row, "encrypted_mcp")["mcp"]
        elif cfg["transport"] == "stdio":
            mcp_config = {
                "mcp_config": {
                    "type": "stdio_mcp",
                    "command": cfg["command"],
                    "args": cfg["args"],
                },
                "is_stateful": True,
            }
        else:
            secret = (
                _decrypt(row, "encrypted_auth_header")["auth_header"]
                if cfg.get("encrypted_auth_header")
                else None
            )
            mcp_config = {
                "mcp_config": {
                    "type": "http_mcp",
                    "url": cfg["url"],
                    "timeout": 10,
                    "headers": {"Authorization": secret} if secret else None,
                },
                "is_stateful": True,
            }
        native = mcp_config["mcp_config"]
        if native["type"] == "stdio_mcp":
            validate_stdio_command(native["command"])
        else:
            validate_remote_mcp_url(native["url"])
    return MountSpec(
        id=row.id,
        revision=row.version,
        kind=row.resource_type,
        name=row.name,
        description=row.description,
        instructions=cfg.get("instructions", ""),
        mcp_config=mcp_config,
        files=cfg.get("skill_files", {}),
    )


def desired_mounts(
    session: Session, workspace: WorkspaceContext
) -> tuple[MountSnapshot, set[UUID]]:
    items, invalid = [], set()
    with scoped(session, workspace):
        for row in session.exec(
            visible_resources(workspace).order_by(col(RuntimeResource.id))
        ):
            if row.config_json.get("enabled", True):
                try:
                    items.append(to_mount(row))
                except AgentScopeError:
                    invalid.add(row.id)
    return MountSnapshot(items=items), invalid


async def sync_registry(
    session, workspace, request_id, runtime, *, session_id=None
) -> MountOutcome:
    """Reconcile this actor's materialized sessions. Every dispatched turn rechecks."""
    if not hasattr(runtime, "reconcile_workspace"):
        return MountOutcome()
    with scoped(session, workspace):
        query = own_sessions(workspace)
        if session_id is not None:
            query = query.where(RuntimeResource.id == session_id)
        bindings = [
            (row.config_json["runtime_agent_id"], row.runtime_resource_id)
            for row in session.exec(query)
            if row.config_json.get("runtime_agent_id")
        ]
    if not bindings:
        return MountOutcome()
    desired, invalid = desired_mounts(session, workspace)
    session.close()
    context = runtime_context(workspace, request_id)
    failed = set(invalid)
    for offset in range(0, len(bindings), 4):
        results = await asyncio.gather(
            *(
                runtime.reconcile_workspace(context, agent, native_session, desired)
                for agent, native_session in bindings[offset : offset + 4]
            ),
            return_exceptions=True,
        )
        for result in results:
            if isinstance(result, BaseException):
                failed.update(item.id for item in desired.items)
                if session_id is not None:
                    raise result
            else:
                failed.update(result.failed)
    versions = {spec.id: spec.revision for spec in desired.items}
    with scoped(session, workspace):
        for row in session.exec(visible_resources(workspace).with_for_update()):
            if (
                versions.get(row.id) == row.version
                or row.id in invalid
                or not row.config_json.get("enabled", True)
            ):
                row.config_json = {
                    **row.config_json,
                    "mount_state": "failed" if row.id in failed else "synced",
                }
                session.add(row)
        session.commit()
    return MountOutcome(failed=sorted(failed))
