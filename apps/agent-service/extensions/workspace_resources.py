"""Reconcile Synapse's desired registry with native 2.0.13 workspaces."""

import asyncio
import base64
import io
import json
import re
import tarfile
from collections.abc import AsyncIterator
from typing import Literal
from uuid import UUID
from weakref import WeakKeyDictionary

from agentscope.app._router._workspace import _stdio_rejection_reason
from agentscope.app._service import MCPRenderError, render_mcp
from agentscope.app.deps import get_current_user_id, get_workspace_service
from agentscope.mcp import MCPClient
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from extensions.tool_guard import is_stdio_command_allowed

router = APIRouter(prefix="/synapse/workspace", include_in_schema=False)
_SKILL_NAME = re.compile(r"^synapse-[0-9a-f]{32}-v[1-9][0-9]*$")


class Mount(BaseModel):
    id: UUID
    revision: int = Field(ge=1)
    kind: Literal["mcp", "skill"]
    name: str
    description: str = ""
    instructions: str = ""
    mcp_config: dict | None = None
    files: dict[str, str] = Field(default_factory=dict, max_length=64)

    @property
    def key(self) -> str:
        return f"synapse-{self.id.hex}"

    @property
    def skill_name(self) -> str:
        return f"{self.key}-v{self.revision}"


class DesiredMounts(BaseModel):
    items: list[Mount] = Field(max_length=64)


class MountResult(BaseModel):
    failed: list[UUID] = Field(default_factory=list)


class HubRenderRequest(BaseModel):
    hub_id: str = Field(max_length=80)
    card_id: str = Field(max_length=300)
    values: dict[str, str] = Field(max_length=32)


def _native_tar(mount: Mount) -> bytes:
    title = mount.name[:120].replace("\r", " ").replace("\n", " ")
    description = (mount.description or title).strip() or mount.skill_name
    text = (
        f"---\nname: {mount.skill_name}\ndescription: {json.dumps(description, ensure_ascii=False)}\n"
        f"---\n# {title}\n\n{mount.instructions}\n"
    ).encode()
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as archive:
        entry = tarfile.TarInfo(f"{mount.skill_name}/SKILL.md")
        entry.size = len(text)
        archive.addfile(entry, io.BytesIO(text))
        for path, encoded in mount.files.items():
            if any(
                not p or p.startswith(".") or chr(92) in p or ":" in p
                for p in path.split("/")
            ):
                raise ValueError("Invalid skill package entry")
            content = base64.b64decode(encoded, validate=True)
            entry = tarfile.TarInfo(f"{mount.skill_name}/{path}")
            entry.size = len(content)
            archive.addfile(entry, io.BytesIO(content))
    return buffer.getvalue()


async def _chunks(content: bytes) -> AsyncIterator[bytes]:
    yield content


class WorkspaceAssembly:
    def __init__(self, allowed_stdio: tuple[str, ...], *, trusted_local: bool):
        self.allowed = frozenset(allowed_stdio)
        self.trusted_local = trusted_local
        self.locks: WeakKeyDictionary = WeakKeyDictionary()
        self.revisions: WeakKeyDictionary = WeakKeyDictionary()

    def validate_mcp(self, client: MCPClient) -> None:
        config = client.mcp_config
        if config.type != "stdio_mcp":
            return
        if (
            _stdio_rejection_reason(client, self.allowed)
            or not is_stdio_command_allowed(config.command, self.allowed)
            or self.trusted_local
            or config.cwd is not None
        ):
            commands = ", ".join(sorted(self.allowed)) or "none"
            raise HTTPException(
                422,
                f"stdio requires an allowlisted executable in a sandbox. Allowed commands: {commands}",
            )

    async def reconcile(
        self, workspace, service, agent_id: str, session_id: str, body: DesiredMounts
    ) -> MountResult:
        native_ids = {"agent_id": agent_id, "session_id": session_id}
        async with self.locks.setdefault(workspace, asyncio.Lock()):
            revisions = self.revisions.setdefault(workspace, {}).setdefault(
                (agent_id, session_id), {}
            )
            skills = {
                skill.name for skill in await workspace.list_skills(agent_id=agent_id)
            }
            desired_skills = {m.skill_name for m in body.items if m.kind == "skill"}
            desired_mcps = {m.key: m for m in body.items if m.kind == "mcp"}
            # Abort if an outdated mount cannot be removed.
            for name in skills - desired_skills:
                if _SKILL_NAME.fullmatch(name):
                    await workspace.remove_skill(name, agent_id=agent_id)
                    skills.remove(name)
            for name, revision in list(revisions.items()):
                mount = desired_mcps.get(name)
                if mount is None or mount.revision != revision:
                    await workspace.remove_mcp(name, **native_ids)
                    del revisions[name]

            failed = []
            for mount in body.items:
                try:
                    if mount.kind == "mcp" and mount.key not in revisions:
                        client = MCPClient.model_validate(
                            {**(mount.mcp_config or {}), "name": mount.key}
                        )
                        self.validate_mcp(client)
                        await asyncio.wait_for(
                            workspace.add_mcp(client, **native_ids), timeout=12
                        )
                        revisions[mount.key] = mount.revision
                    elif mount.kind == "skill" and mount.skill_name not in skills:
                        await service.install_skill(
                            workspace,
                            _chunks(_native_tar(mount)),
                            "tar",
                            mount.skill_name,
                            agent_id=agent_id,
                        )
                except (OSError, RuntimeError, ValueError):
                    # Transport and validation errors may include credentials.
                    failed.append(mount.id)
            return MountResult(failed=failed)


@router.put("/mounts", response_model=MountResult)
async def reconcile_workspace(
    body: DesiredMounts,
    request: Request,
    agent_id: str = Query(max_length=128),
    session_id: str = Query(max_length=128),
    user_id: str = Depends(get_current_user_id),
    service=Depends(get_workspace_service),
) -> MountResult:
    workspace = await service.resolve(user_id, agent_id, session_id)
    return await request.app.state.synapse_workspace_assembly.reconcile(
        workspace, service, agent_id, session_id, body
    )


@router.post("/hub/render-mcp")
async def render_hub_mcp(
    body: HubRenderRequest,
    request: Request,
    user_id: str = Depends(get_current_user_id),
):
    hub = request.app.state.mcp_hubs.get(body.hub_id)
    if hub is None:
        raise HTTPException(404, "Hub not found")
    try:
        card = await hub.get_mcp(user_id, body.card_id)
        client = render_mcp(card, body.values, "synapse-hub-mcp")
    except KeyError:
        raise HTTPException(404, "Hub item not found") from None
    except MCPRenderError:
        raise HTTPException(
            422, "The MCP card inputs do not match its configuration"
        ) from None
    request.app.state.synapse_workspace_assembly.validate_mcp(client)
    return client.model_dump(mode="json")
