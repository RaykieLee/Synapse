"""Application service for workspace-shared and personal MCP/Skill resources."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal
from urllib.parse import urlsplit

from sqlmodel import Session, col, select

from app.modules.agentscope.domain.resource_scope import (
    VALID_SCOPES,
    AgentScopeValidationError,
    ResourceConflictError,
    ResourceNotFoundError,
    can_read_scoped_resource,
    can_write_scoped_resource,
    resolve_runtime_owner_id,
)
from app.modules.agentscope.domain.ssrf_guard import (
    mask_auth_header,
    validate_remote_mcp_url,
    validate_stdio_command,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.public_api.contracts import ResourceScope
from app.platform.public_api import get_sensitive_value_protector
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork

ManagedResourceKind = Literal["mcp", "skill"]
McpTransport = Literal["http", "sse", "stdio"]
VALID_TRANSPORTS: frozenset[str] = frozenset({"http", "sse", "stdio"})


@dataclass(frozen=True, slots=True)
class ManagedResourceView:
    """Safe projection for MCP endpoints and reusable Skills."""

    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    kind: ManagedResourceKind
    scope: ResourceScope
    name: str
    description: str
    transport: McpTransport | None
    url: str | None
    command: str | None
    args: list[str]
    has_auth_header: bool
    auth_header_masked: str | None
    instructions: str
    status: str
    version: int
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime
    enabled: bool = True
    mount_state: str = "pending"
    source: str = "custom"
    hub_id: str | None = None
    hub_card_id: str | None = None
    hub_version: str | None = None


def _encrypt_auth_header(
    *,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    resource_id: uuid.UUID,
    auth_header: str,
) -> str:
    protector = get_sensitive_value_protector()
    payload = json.dumps(
        {
            "v": 1,
            "tenant_id": str(tenant_id),
            "workspace_id": str(workspace_id),
            "resource_id": str(resource_id),
            "auth_header": auth_header,
        },
        separators=(",", ":"),
    )
    return protector.encrypt(payload)


class ResourceService:
    """Manages SSRF-guarded MCP endpoints and Skills inside WorkspaceUnitOfWork."""

    def __init__(self, *, dns_resolver: Callable[..., list[Any]] | None = None) -> None:
        self._dns_resolver = dns_resolver

    def _validate_kind(self, kind: str) -> ManagedResourceKind:
        if kind not in {"mcp", "skill"}:
            raise ResourceNotFoundError(
                "不支持的资源类型", code="UNSUPPORTED_RESOURCE_KIND"
            )
        return "mcp" if kind == "mcp" else "skill"

    def _to_view(
        self,
        record: RuntimeResource,
        *,
        workspace: WorkspaceContext,
        has_configure: bool,
        is_workspace_writable: bool,
    ) -> ManagedResourceView:
        cfg = record.config_json if isinstance(record.config_json, dict) else {}
        writable = can_write_scoped_resource(
            record.resource_scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
            has_write_permission=has_configure,
            is_workspace_writable=is_workspace_writable,
        )
        kind: ManagedResourceKind = "mcp" if record.resource_type == "mcp" else "skill"
        scope: ResourceScope = (
            "workspace" if record.resource_scope == "workspace" else "personal"
        )
        raw_transport = cfg.get("transport")
        transport: McpTransport | None = (
            raw_transport if raw_transport in {"http", "sse", "stdio"} else None
        )
        raw_args = cfg.get("args")
        args = [str(item) for item in raw_args] if isinstance(raw_args, list) else []
        encrypted_header = cfg.get("encrypted_auth_header") or cfg.get("encrypted_mcp")
        return ManagedResourceView(
            id=record.id,
            tenant_id=record.tenant_id,
            workspace_id=record.workspace_id,
            owner_user_id=record.owner_user_id,
            owner_display_name=record.owner_display_name,
            kind=kind,
            scope=scope,
            name=record.name,
            description=record.description,
            transport=transport if kind == "mcp" else None,
            url=str(cfg["url"]) if cfg.get("url") else None,
            command=str(cfg["command"]) if cfg.get("command") else None,
            args=args if kind == "mcp" else [],
            has_auth_header=bool(encrypted_header),
            auth_header_masked=("••••••" if encrypted_header else None),
            instructions=(
                str(cfg.get("instructions") or "") if kind == "skill" else ""
            ),
            status=record.status,
            version=record.version,
            can_edit=writable,
            can_delete=writable,
            created_at=record.created_at,
            updated_at=record.updated_at,
            enabled=cfg.get("enabled", True),
            mount_state=cfg.get("mount_state", "pending"),
            source="hub" if cfg.get("hub_id") else "custom",
            hub_id=cfg.get("hub_id"),
            hub_card_id=cfg.get("hub_card_id"),
            hub_version=cfg.get("hub_version"),
        )

    def _get_visible_record(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kind: ManagedResourceKind,
        resource_id: uuid.UUID,
    ) -> RuntimeResource:
        record = db_session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == resource_id,
                RuntimeResource.resource_type == kind,
            )
        ).first()
        if record is None or not can_read_scoped_resource(
            record.resource_scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
        ):
            raise ResourceNotFoundError(
                "该资源不存在、已被删除，或不属于当前账号与工作空间",
                code="RESOURCE_NOT_FOUND",
            )
        return record

    def list_resources(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kind: str,
        scope: ResourceScope | None = None,
        q: str | None = None,
        has_configure: bool = False,
        is_workspace_writable: bool = False,
    ) -> list[ManagedResourceView]:
        validated_kind = self._validate_kind(kind)
        if scope is not None and scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Unsupported scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            stmt = select(RuntimeResource).where(
                RuntimeResource.resource_type == validated_kind,
                RuntimeResource.status == "active",
            )
            if scope == "workspace":
                stmt = stmt.where(RuntimeResource.resource_scope == "workspace")
            elif scope == "personal":
                stmt = stmt.where(
                    RuntimeResource.resource_scope == "personal",
                    RuntimeResource.owner_user_id == workspace.user_id,
                )
            else:
                stmt = stmt.where(
                    (RuntimeResource.resource_scope == "workspace")
                    | (
                        (RuntimeResource.resource_scope == "personal")
                        & (RuntimeResource.owner_user_id == workspace.user_id)
                    )
                )
            if q and q.strip():
                pattern = f"%{q.strip()}%"
                stmt = stmt.where(
                    col(RuntimeResource.name).ilike(pattern)
                    | col(RuntimeResource.description).ilike(pattern)
                )
            rows = db_session.exec(
                stmt.order_by(col(RuntimeResource.updated_at).desc())
            ).all()
            return [
                self._to_view(
                    row,
                    workspace=workspace,
                    has_configure=has_configure,
                    is_workspace_writable=is_workspace_writable,
                )
                for row in rows
            ]

    def _build_mcp_config(
        self,
        *,
        tenant_id: uuid.UUID,
        workspace_id: uuid.UUID,
        resource_id: uuid.UUID,
        transport: str,
        url: str | None,
        command: str | None,
        args: list[str] | None,
        auth_header: str | None,
        clear_auth_header: bool,
        previous_cfg: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        normalized_transport = transport.strip().lower()
        if normalized_transport not in VALID_TRANSPORTS:
            raise AgentScopeValidationError(
                "MCP 传输方式仅支持 http、sse 或 stdio",
                code="INVALID_MCP_TRANSPORT",
            )
        prev = previous_cfg or {}

        if normalized_transport in {"http", "sse"}:
            validated_url = validate_remote_mcp_url(
                url or "", resolver=self._dns_resolver
            )
            parsed_url = urlsplit(validated_url)
            if parsed_url.query or parsed_url.fragment:
                raise AgentScopeValidationError(
                    "MCP 地址不能包含查询参数或片段。请通过请求头提供凭据。",
                    code="MCP_URL_SECRET",
                )
            sse_path = parsed_url.path.lower().endswith(("/sse", "/messages/"))
            if (normalized_transport == "sse") != sse_path:
                raise AgentScopeValidationError(
                    "SSE MCP 地址需以 /sse 或 /messages/ 结尾。",
                    code="INVALID_MCP_TRANSPORT",
                )
            cleaned_header = auth_header.strip() if auth_header is not None else ""
            if clear_auth_header:
                encrypted_header = None
                masked_header = None
            elif cleaned_header:
                encrypted_header = _encrypt_auth_header(
                    tenant_id=tenant_id,
                    workspace_id=workspace_id,
                    resource_id=resource_id,
                    auth_header=cleaned_header,
                )
                masked_header = mask_auth_header(cleaned_header)
            else:
                encrypted_header = prev.get("encrypted_auth_header")
                masked_header = prev.get("auth_header_masked")

            return {
                "transport": normalized_transport,
                "url": validated_url,
                "command": None,
                "args": [],
                "encrypted_auth_header": encrypted_header,
                "auth_header_masked": masked_header,
            }

        validated_cmd = validate_stdio_command(command or "")
        safe_args = [str(item) for item in (args or []) if str(item).strip()]
        return {
            "transport": "stdio",
            "url": None,
            "command": validated_cmd,
            "args": safe_args,
            "encrypted_auth_header": None,
            "auth_header_masked": None,
        }

    def create_resource(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kind: str,
        name: str,
        description: str,
        scope: ResourceScope,
        owner_display_name: str,
        transport: str | None = None,
        url: str | None = None,
        command: str | None = None,
        args: list[str] | None = None,
        auth_header: str | None = None,
        instructions: str = "",
        has_configure: bool = True,
        is_workspace_writable: bool = True,
        hub: tuple[str, str, str | None] | None = None,
        rendered_mcp: dict[str, Any] | None = None,
        skill_files: dict[str, str] | None = None,
    ) -> ManagedResourceView:
        validated_kind = self._validate_kind(kind)
        cleaned_name = name.strip()
        if not cleaned_name or len(cleaned_name) > 120:
            raise AgentScopeValidationError(
                "名称需为 1–120 个字符", code="INVALID_RESOURCE_NAME"
            )
        if scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Unsupported scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )

        resource_id = uuid.uuid4()
        runtime_owner = resolve_runtime_owner_id(
            scope,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            user_id=workspace.user_id,
        )

        if rendered_mcp is not None and validated_kind == "mcp" and hub is not None:
            config_json = {
                "transport": transport,
                "encrypted_mcp": get_sensitive_value_protector().encrypt(
                    json.dumps(
                        {
                            "v": 1,
                            "tenant_id": str(workspace.tenant_id),
                            "workspace_id": str(workspace.workspace_id),
                            "resource_id": str(resource_id),
                            "mcp": rendered_mcp,
                        }
                    )
                ),
            }
        elif validated_kind == "mcp":
            config_json = self._build_mcp_config(
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                resource_id=resource_id,
                transport=transport or "http",
                url=url,
                command=command,
                args=args,
                auth_header=auth_header,
                clear_auth_header=False,
            )
        else:
            cleaned_instructions = instructions.strip()
            if not cleaned_instructions:
                raise AgentScopeValidationError(
                    "请输入技能指令内容", code="EMPTY_SKILL_INSTRUCTIONS"
                )
            config_json = {"instructions": cleaned_instructions}
            if skill_files:
                config_json["skill_files"] = skill_files
        if hub:
            config_json.update(hub_id=hub[0], hub_card_id=hub[1], hub_version=hub[2])

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            dup = db_session.exec(
                select(RuntimeResource.id).where(
                    RuntimeResource.resource_type == validated_kind,
                    RuntimeResource.resource_scope == scope,
                    RuntimeResource.runtime_owner_id == runtime_owner,
                    RuntimeResource.name == cleaned_name,
                    RuntimeResource.status == "active",
                )
            ).first()
            if dup is not None:
                raise ResourceConflictError(
                    "当前作用域下已存在同名条目，请更换名称",
                    code="RESOURCE_NAME_CONFLICT",
                )

            now = datetime.now(UTC)
            record = RuntimeResource(
                id=resource_id,
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                owner_user_id=workspace.user_id,
                owner_display_name=owner_display_name,
                resource_type=validated_kind,
                resource_scope=scope,
                name=cleaned_name,
                description=description.strip(),
                runtime_provider="synapse",
                runtime_owner_id=runtime_owner,
                runtime_resource_id=f"{validated_kind}:{resource_id}",
                status="active",
                config_json=config_json,
                version=1,
                created_at=now,
                updated_at=now,
            )
            db_session.add(record)
            db_session.commit()
            db_session.refresh(record)
            return self._to_view(
                record,
                workspace=workspace,
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    def update_resource(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kind: str,
        resource_id: uuid.UUID,
        name: str | None,
        description: str | None,
        scope: str | None,
        transport: str | None,
        url: str | None,
        command: str | None,
        args: list[str] | None,
        auth_header: str | None,
        clear_auth_header: bool,
        instructions: str | None,
        has_configure: bool = True,
        is_workspace_writable: bool = True,
        enabled: bool | None = None,
    ) -> ManagedResourceView:
        validated_kind = self._validate_kind(kind)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_record(
                db_session,
                workspace=workspace,
                kind=validated_kind,
                resource_id=resource_id,
            )
            if scope is not None and scope != record.resource_scope:
                raise AgentScopeValidationError(
                    "资源作用域创建后不可更改", code="RESOURCE_SCOPE_IMMUTABLE"
                )
            new_name = record.name if name is None else name.strip()
            if not new_name or len(new_name) > 120:
                raise AgentScopeValidationError(
                    "名称需为 1–120 个字符", code="INVALID_RESOURCE_NAME"
                )
            if new_name != record.name:
                dup = db_session.exec(
                    select(RuntimeResource.id).where(
                        RuntimeResource.id != record.id,
                        RuntimeResource.resource_type == validated_kind,
                        RuntimeResource.resource_scope == record.resource_scope,
                        RuntimeResource.runtime_owner_id == record.runtime_owner_id,
                        RuntimeResource.name == new_name,
                        RuntimeResource.status == "active",
                    )
                ).first()
                if dup is not None:
                    raise ResourceConflictError(
                        "当前作用域下已存在同名条目，请更换名称",
                        code="RESOURCE_NAME_CONFLICT",
                    )

            prev_cfg = (
                dict(record.config_json) if isinstance(record.config_json, dict) else {}
            )
            if validated_kind == "mcp" and prev_cfg.get("encrypted_mcp"):
                if (
                    any(
                        v is not None
                        for v in (transport, url, command, args, auth_header)
                    )
                    or clear_auth_header
                ):
                    raise AgentScopeValidationError(
                        "Reinstall the Hub MCP to change its connection settings"
                    )
                next_cfg = dict(prev_cfg)
            elif validated_kind == "mcp":
                next_cfg = self._build_mcp_config(
                    tenant_id=record.tenant_id,
                    workspace_id=record.workspace_id,
                    resource_id=record.id,
                    transport=transport or str(prev_cfg.get("transport") or "http"),
                    url=url if url is not None else prev_cfg.get("url"),
                    command=(
                        command if command is not None else prev_cfg.get("command")
                    ),
                    args=args if args is not None else prev_cfg.get("args"),
                    auth_header=auth_header,
                    clear_auth_header=clear_auth_header,
                    previous_cfg=prev_cfg,
                )
            else:
                next_instructions = (
                    str(prev_cfg.get("instructions") or "")
                    if instructions is None
                    else instructions.strip()
                )
                if not next_instructions:
                    raise AgentScopeValidationError(
                        "请输入技能指令内容", code="EMPTY_SKILL_INSTRUCTIONS"
                    )
                next_cfg = {"instructions": next_instructions}

            for key in ("hub_id", "hub_card_id", "hub_version", "skill_files"):
                if key in prev_cfg:
                    next_cfg[key] = prev_cfg[key]
            next_cfg["enabled"] = (
                prev_cfg.get("enabled", True) if enabled is None else enabled
            )
            next_cfg["mount_state"] = "pending"

            record.name = new_name
            if description is not None:
                record.description = description.strip()
            record.config_json = next_cfg
            record.version += 1
            record.updated_at = datetime.now(UTC)
            db_session.add(record)
            db_session.commit()
            db_session.refresh(record)
            return self._to_view(
                record,
                workspace=workspace,
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    def delete_resource(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        kind: str,
        resource_id: uuid.UUID,
    ) -> None:
        validated_kind = self._validate_kind(kind)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_record(
                db_session,
                workspace=workspace,
                kind=validated_kind,
                resource_id=resource_id,
            )
            db_session.delete(record)
            db_session.commit()
