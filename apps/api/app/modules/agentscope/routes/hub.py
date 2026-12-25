"""Native Hub discovery with a Synapse-owned installation registry."""

import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, SecretStr

from app.modules.agentscope.application.resource_service import ResourceService
from app.modules.agentscope.application.workspace_assembly import (
    runtime_context,
    scoped,
    sync_registry,
    visible_resources,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    ResourceConflictError,
)
from app.modules.agentscope.domain.ssrf_guard import (
    validate_remote_mcp_url,
    validate_stdio_command,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    RuntimePortDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
    resolve_actor_display_name,
)
from app.modules.agentscope.routes.schemas import ManagedResourcePublic
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    UserDirectoryDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai/hub",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)
Kind = Literal["skill", "mcp"]
_HUBS = {"skill": "clawhub", "mcp": "github"}


class HubInput(BaseModel):
    name: str
    label: str
    required: bool
    secret: bool


class HubCard(BaseModel):
    id: str
    kind: Kind
    hub_id: str
    name: str
    summary: str = ""
    version: str | None = None
    author: str | None = None
    preview: str | None = None
    installed: bool = False
    transport: str | None = None
    fields: list[HubInput] = Field(default_factory=list)


class HubPage(BaseModel):
    items: list[HubCard]
    next_cursor: str | None = None
    can_install: bool


class HubInstall(BaseModel):
    card_id: str = Field(min_length=1, max_length=300)
    version: str | None = Field(default=None, max_length=120)
    values: dict[str, SecretStr] = Field(default_factory=dict, max_length=32)


def remote_card_path(kind, card_id=None):
    base = f"{kind}/{_HUBS[kind]}/cards"
    if card_id is None:
        return base
    if not re.fullmatch(r"[A-Za-z0-9@_-][A-Za-z0-9._@/-]{0,299}", card_id) or any(
        segment in {"", ".", ".."} for segment in card_id.split("/")
    ):
        raise HTTPException(422, "Hub 条目标识无效")
    return base + "/" + card_id


def installed_cards(session, workspace, kind):
    with scoped(session, workspace):
        return {
            row.config_json.get("hub_card_id")
            for row in session.exec(
                visible_resources(workspace).where(
                    RuntimeResource.resource_type == kind,
                )
            )
            if row.config_json.get("hub_id") == _HUBS[kind]
            and row.resource_scope == "workspace"
        }


def make_card(raw, kind, installed, *, detail=False):
    schema = raw.get("inputs_schema") or {}
    config = raw.get("config_template") or {}
    required = schema.get("required") or []
    return HubCard(
        id=raw["id"],
        kind=kind,
        hub_id=_HUBS[kind],
        name=(raw.get("display_name") or raw["name"])[:120],
        summary=(raw.get("description") or "")[:1000],
        version=raw.get("version"),
        author=raw.get("author"),
        installed=raw["id"] in installed,
        preview=(
            (raw.get("markdown") or raw.get("readme") or "")[:24000] if detail else None
        ),
        transport=("stdio" if config.get("type") == "stdio_mcp" else "http")
        if kind == "mcp"
        else None,
        fields=[
            HubInput(
                name=name,
                label=(value.get("title") or name)[:100],
                required=name in required,
                secret=bool(
                    value.get("writeOnly") or value.get("format") == "password"
                ),
            )
            for name, value in (schema.get("properties") or {}).items()
            if isinstance(value, dict)
        ][:32]
        if detail
        else [],
    )


@router.get("/{kind}", response_model=HubPage)
async def browse_hub(
    kind: Kind,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    q: str | None = Query(default=None, max_length=120),
    cursor: str | None = Query(default=None, max_length=1000),
):
    allowed, writable = check_workspace_configure(session, workspace)
    installed = installed_cards(session, workspace, kind)
    session.close()
    query = {
        key: value
        for key, value in {"q": q, "cursor": cursor, "limit": "20"}.items()
        if value
    }
    try:
        page = await runtime.hub_read(
            runtime_context(workspace, request_id), remote_card_path(kind), query
        )
        return HubPage(
            items=[make_card(card, kind, installed) for card in page["cards"]],
            next_cursor=page.get("next_cursor"),
            can_install=allowed and writable,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.get("/{kind}/detail", response_model=HubCard)
async def hub_detail(
    kind: Kind,
    card_id: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    installed = installed_cards(session, workspace, kind)
    session.close()
    try:
        card = await runtime.hub_read(
            runtime_context(workspace, request_id), remote_card_path(kind, card_id)
        )
        return make_card(card, kind, installed, detail=True)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.post("/{kind}/install", status_code=201, response_model=ManagedResourcePublic)
async def install_hub(
    kind: Kind,
    body: HubInstall,
    workspace: CurrentWorkspace,
    session: SessionDep,
    user_directory: UserDirectoryDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )
    owner = resolve_actor_display_name(user_directory, workspace)
    try:
        if body.card_id in installed_cards(session, workspace, kind):
            raise ResourceConflictError(
                "此条目已安装到当前工作区", code="HUB_ALREADY_INSTALLED"
            )
        session.close()
        ctx = runtime_context(workspace, request_id)
        raw = await runtime.hub_read(ctx, remote_card_path(kind, body.card_id))
        card = make_card(raw, kind, set(), detail=True)
        if body.version != card.version:
            raise ResourceConflictError(
                "Hub 版本已变化，请重新打开预览", code="HUB_VERSION_CHANGED"
            )
        info = {"hub_id": card.hub_id, "card_id": card.id}
        instructions = ""
        skill_files = None
        rendered = None
        transport = None
        if kind == "skill":
            package = await runtime.hub_skill_package(
                ctx, {**info, "version": card.version}
            )
            instructions = package["instructions"]
            skill_files = package["files"]
        else:
            values = {k: v.get_secret_value() for k, v in body.values.items()}
            if any(len(value) > 2048 for value in values.values()):
                raise HTTPException(422, "Hub 输入过长")
            rendered = await runtime.hub_render_mcp(ctx, {**info, "values": values})
            config = rendered["mcp_config"]
            if config["type"] == "stdio_mcp":
                validate_stdio_command(config["command"])
                transport = "stdio"
            else:
                url = validate_remote_mcp_url(config["url"])
                transport = (
                    "sse"
                    if url.split("?", 1)[0].endswith(("/sse", "/messages/"))
                    else "http"
                )
        view = ResourceService().create_resource(
            session,
            workspace=workspace,
            kind=kind,
            scope="workspace",
            owner_display_name=owner,
            name=card.name,
            description=card.summary,
            transport=transport,
            instructions=instructions,
            hub=(card.hub_id, card.id, card.version),
            rendered_mcp=rendered,
            skill_files=skill_files,
        )
        await sync_registry(session, workspace, request_id, runtime)
        with scoped(session, workspace):
            row = ResourceService()._get_visible_record(
                session, workspace=workspace, kind=kind, resource_id=view.id
            )
            return ManagedResourcePublic.model_validate(
                ResourceService()._to_view(
                    row,
                    workspace=workspace,
                    has_configure=True,
                    is_workspace_writable=True,
                ),
                from_attributes=True,
            )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
