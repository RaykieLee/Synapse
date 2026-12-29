"""Application service for strict personal sessions and native SSE chat."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlmodel import Session, col, func, select

from app.modules.agentscope.application.credential_service import (
    WORKSPACE_GATEWAY_ROUTE_DISPLAY_NAME,
    decode_bound_gateway_key,
    ensure_workspace_route_credential,
    get_actor_runtime_owner,
    push_short_lived_execution_token,
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    RuntimeMessageRecord,
    RuntimeRequestContext,
    RuntimeSessionPayload,
    RuntimeStreamHandle,
)
from app.modules.agentscope.application.tool_policy_service import (
    build_tool_policy_header_in_uow,
)
from app.modules.agentscope.domain.media import ImageAttachment
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeValidationError,
    ResourceNotFoundError,
    can_read_scoped_resource,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeResource,
)
from app.modules.agentscope.public_api.contracts import ResourceScope
from app.platform.web_api import (
    WorkspaceContext,
    WorkspaceUnitOfWork,
    normalize_pagination,
)


@dataclass(frozen=True, slots=True)
class SessionView:
    """Personal session view with resolved agent and credential status."""

    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    scope: ResourceScope
    name: str
    agent_id: uuid.UUID | None
    agent_name: str | None
    agent_scope: ResourceScope | None
    agent_available: bool
    credential_id: uuid.UUID | None
    credential_name: str | None
    credential_available: bool
    model: str | None
    status: str
    runtime_status: str | None
    version: int
    created_at: datetime
    updated_at: datetime


def _parse_uuid(value: object) -> uuid.UUID | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return uuid.UUID(value)
    except ValueError:
        return None


@dataclass(frozen=True, slots=True)
class _PreparedCredentialBinding:
    raw_api_key: str
    runtime_owner_id: str
    runtime_credential_id: str
    name: str


class SessionService:
    """Manages personal chat sessions and releases DB handles prior to streaming."""

    def __init__(
        self,
        *,
        runtime: AgentRuntimePort,
        gateway: GatewayModelClient | None = None,
    ) -> None:
        self._runtime = runtime
        self._gateway = gateway

    def _runtime_ctx(
        self,
        *,
        workspace: WorkspaceContext,
        request_id: str,
        tool_policy_json: str = "",
        bot_id: uuid.UUID | None = None,
        bot_memory_enabled: bool = True,
    ) -> RuntimeRequestContext:
        return RuntimeRequestContext(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            runtime_owner_id=get_actor_runtime_owner(workspace),
            workspace_owner_id=workspace_owner_id(
                workspace.tenant_id, workspace.workspace_id
            ),
            request_id=request_id,
            tool_policy_json=tool_policy_json,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )

    @staticmethod
    def _session_bot_scope(
        config_json: object,
    ) -> tuple[uuid.UUID | None, bool]:
        cfg = config_json if isinstance(config_json, dict) else {}
        bot_id = _parse_uuid(cfg.get("bot_id"))
        bot_memory_enabled = cfg.get("bot_memory_enabled") is not False
        return bot_id, bot_memory_enabled

    def _current_bot_memory_enabled(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        bot_id: uuid.UUID | None,
        fallback: bool,
    ) -> bool:
        if bot_id is None:
            return fallback
        from app.modules.agentscope.infrastructure.persistence.bot_models import (
            RuntimeBot,
        )

        current = db_session.exec(
            select(RuntimeBot.memory_enabled).where(
                RuntimeBot.id == bot_id,
                RuntimeBot.tenant_id == workspace.tenant_id,
                RuntimeBot.workspace_id == workspace.workspace_id,
                RuntimeBot.status == "active",
            )
        ).first()
        return fallback if current is None else bool(current)

    def _get_personal_session_record(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
    ) -> RuntimeResource:
        record = db_session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == session_id,
                RuntimeResource.resource_type == "session",
            )
        ).first()
        if (
            record is None
            or record.resource_scope != "personal"
            or record.owner_user_id != workspace.user_id
        ):
            raise ResourceNotFoundError(
                "该会话不存在、已被删除，或不属于当前账号与工作空间",
                code="SESSION_NOT_FOUND",
            )
        return record

    def _resolve_visible_agent(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        agent_id: uuid.UUID,
    ) -> RuntimeResource:
        agent = db_session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == agent_id,
                RuntimeResource.resource_type == "agent",
                RuntimeResource.status == "active",
            )
        ).first()
        if agent is None or not can_read_scoped_resource(
            agent.resource_scope,
            owner_user_id=agent.owner_user_id,
            actor_user_id=workspace.user_id,
        ):
            raise ResourceNotFoundError(
                "所选智能体不存在或当前账号无权使用",
                code="AGENT_NOT_FOUND",
            )
        return agent

    def _session_runtime_agent_id(
        self,
        db_session: Session,
        record: RuntimeResource,
    ) -> str:
        cfg = record.config_json if isinstance(record.config_json, dict) else {}
        runtime_agent_id = str(cfg.get("runtime_agent_id") or "").strip()
        if runtime_agent_id:
            return runtime_agent_id
        agent_id = _parse_uuid(cfg.get("agent_id"))
        if agent_id is None:
            return ""
        agent = db_session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == agent_id,
                RuntimeResource.resource_type == "agent",
            )
        ).first()
        if agent is None:
            return ""
        return str(agent.runtime_resource_id or "").strip()

    def _load_related_maps(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        rows: list[RuntimeResource],
    ) -> tuple[dict[uuid.UUID, RuntimeResource], dict[uuid.UUID, RuntimeCredential]]:
        agent_ids: list[uuid.UUID] = []
        cred_ids: list[uuid.UUID] = []
        for row in rows:
            cfg = row.config_json if isinstance(row.config_json, dict) else {}
            aid = _parse_uuid(cfg.get("agent_id"))
            cid = _parse_uuid(cfg.get("credential_id"))
            if aid is not None:
                agent_ids.append(aid)
            if cid is not None:
                cred_ids.append(cid)

        agents_map: dict[uuid.UUID, RuntimeResource] = {}
        if agent_ids:
            agents = db_session.exec(
                select(RuntimeResource).where(
                    col(RuntimeResource.id).in_(agent_ids),
                    RuntimeResource.resource_type == "agent",
                    RuntimeResource.status == "active",
                )
            ).all()
            agents_map = {
                a.id: a
                for a in agents
                if can_read_scoped_resource(
                    a.resource_scope,
                    owner_user_id=a.owner_user_id,
                    actor_user_id=workspace.user_id,
                )
            }

        creds_map: dict[uuid.UUID, RuntimeCredential] = {}
        if cred_ids:
            creds = db_session.exec(
                select(RuntimeCredential).where(
                    col(RuntimeCredential.id).in_(cred_ids),
                    RuntimeCredential.status == "active",
                )
            ).all()
            creds_map = {
                c.id: c
                for c in creds
                if can_read_scoped_resource(
                    c.scope,
                    owner_user_id=c.owner_user_id,
                    actor_user_id=workspace.user_id,
                )
            }
        return agents_map, creds_map

    def _to_view(
        self,
        record: RuntimeResource,
        *,
        agents_map: dict[uuid.UUID, RuntimeResource],
        creds_map: dict[uuid.UUID, RuntimeCredential],
        runtime_status: str | None = None,
    ) -> SessionView:
        cfg = record.config_json if isinstance(record.config_json, dict) else {}
        agent_id = _parse_uuid(cfg.get("agent_id"))
        cred_id = _parse_uuid(cfg.get("credential_id"))
        agent = agents_map.get(agent_id) if agent_id else None
        cred = creds_map.get(cred_id) if cred_id else None
        agent_scope: ResourceScope | None = None
        if agent is not None:
            agent_scope = (
                "workspace" if agent.resource_scope == "workspace" else "personal"
            )
        elif cfg.get("agent_scope") in {"workspace", "personal"}:
            agent_scope = (
                "workspace" if cfg.get("agent_scope") == "workspace" else "personal"
            )

        raw_model = cfg.get("model")
        return SessionView(
            id=record.id,
            tenant_id=record.tenant_id,
            workspace_id=record.workspace_id,
            owner_user_id=record.owner_user_id,
            scope="personal",
            name=record.name,
            agent_id=agent_id,
            agent_name=(
                agent.name
                if agent is not None
                else (str(cfg["agent_name"]) if cfg.get("agent_name") else None)
            ),
            agent_scope=agent_scope,
            agent_available=agent is not None,
            credential_id=cred_id,
            credential_name=(
                cred.name
                if cred is not None
                else (
                    str(cfg["credential_name"]) if cfg.get("credential_name") else None
                )
            ),
            credential_available=(True if cred_id is None else cred is not None),
            model=str(raw_model) if isinstance(raw_model, str) and raw_model else None,
            status=record.status,
            runtime_status=runtime_status,
            version=record.version,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )

    def list_sessions(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        q: str | None = None,
        page: int = 1,
        page_size: int = 20,
    ) -> tuple[list[SessionView], int, int, int]:
        page, page_size = normalize_pagination(page=page, page_size=page_size)
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            filters = [
                RuntimeResource.resource_type == "session",
                RuntimeResource.resource_scope == "personal",
                RuntimeResource.owner_user_id == workspace.user_id,
                RuntimeResource.status == "active",
            ]
            if q and q.strip():
                filters.append(col(RuntimeResource.name).ilike(f"%{q.strip()}%"))

            total = int(
                db_session.exec(
                    select(func.count()).select_from(RuntimeResource).where(*filters)
                ).one()
            )
            rows = list(
                db_session.exec(
                    select(RuntimeResource)
                    .where(*filters)
                    .order_by(col(RuntimeResource.updated_at).desc())
                    .offset((page - 1) * page_size)
                    .limit(page_size)
                ).all()
            )
            agents_map, creds_map = self._load_related_maps(
                db_session, workspace=workspace, rows=rows
            )
            return (
                [
                    self._to_view(row, agents_map=agents_map, creds_map=creds_map)
                    for row in rows
                ],
                total,
                page,
                page_size,
            )

    async def get_session(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        request_id: str,
        include_runtime_status: bool = True,
    ) -> SessionView:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_personal_session_record(
                db_session, workspace=workspace, session_id=session_id
            )
            agents_map, creds_map = self._load_related_maps(
                db_session, workspace=workspace, rows=[record]
            )
            runtime_session_id = record.runtime_resource_id
            runtime_agent_id = self._session_runtime_agent_id(db_session, record)
            bot_id, bot_memory_enabled = self._session_bot_scope(record.config_json)
            bot_memory_enabled = self._current_bot_memory_enabled(
                db_session,
                workspace=workspace,
                bot_id=bot_id,
                fallback=bot_memory_enabled,
            )
            view = self._to_view(record, agents_map=agents_map, creds_map=creds_map)

        db_session.close()

        runtime_status: str | None = None
        if include_runtime_status and runtime_agent_id:
            try:
                runtime_status = await self._runtime.get_session_status(
                    self._runtime_ctx(
                        workspace=workspace,
                        request_id=request_id,
                        bot_id=bot_id,
                        bot_memory_enabled=bot_memory_enabled,
                    ),
                    runtime_session_id,
                    runtime_agent_id=runtime_agent_id,
                )
            except Exception:
                runtime_status = None
        return SessionView(
            **{
                field_name: (
                    runtime_status
                    if field_name == "runtime_status"
                    else getattr(view, field_name)
                )
                for field_name in view.__dataclass_fields__
            }
        )

    async def create_session(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        name: str,
        agent_id: uuid.UUID,
        credential_id: uuid.UUID | None,
        model: str | None,
        owner_display_name: str,
        request_id: str,
        channel_id: uuid.UUID | None = None,
        restricted_mail_session_id: uuid.UUID | None = None,
        bot_id: uuid.UUID | None = None,
        bot_memory_enabled: bool = True,
    ) -> SessionView:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            agent = self._resolve_visible_agent(
                db_session, workspace=workspace, agent_id=agent_id
            )
            agent_cfg = agent.config_json if isinstance(agent.config_json, dict) else {}
            resolved_cred_id = (
                credential_id
                if credential_id is not None
                else _parse_uuid(agent_cfg.get("default_credential_id"))
            )
            resolved_model = (
                model.strip()
                if model and model.strip()
                else (
                    str(agent_cfg["default_model"]).strip()
                    if isinstance(agent_cfg.get("default_model"), str)
                    and str(agent_cfg["default_model"]).strip()
                    else None
                )
            )
            if resolved_cred_id is not None and resolved_model is None:
                raise AgentScopeValidationError(
                    "请同时选择模型凭据与可用模型", code="MODEL_BINDING_INCOMPLETE"
                )
            cred: RuntimeCredential | None = None
            use_gateway_route = resolved_cred_id is None and resolved_model is not None
            if resolved_cred_id is not None:
                cred = resolve_visible_credential_in_uow(
                    db_session, workspace=workspace, credential_id=resolved_cred_id
                )
            session_title = name.strip() or f"{agent.name} 对话"
            if len(session_title) > 120:
                session_title = session_title[:120]

            runtime_agent_id = agent.runtime_resource_id
            runtime_cred_id = cred.runtime_credential_id if cred is not None else None
            agent_scope = agent.resource_scope
            agent_name = agent.name
            cred_name = cred.name if cred is not None else None

        db_session.close()

        managed_cred: RuntimeCredential | None = None
        if use_gateway_route:
            managed_cred = await ensure_workspace_route_credential(
                db_session,
                runtime=self._runtime,
                workspace=workspace,
                request_id=request_id,
            )
            runtime_cred_id = managed_cred.runtime_credential_id
            cred_name = WORKSPACE_GATEWAY_ROUTE_DISPLAY_NAME

        ctx = self._runtime_ctx(
            workspace=workspace,
            request_id=request_id,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        runtime_res = await self._runtime.create_session(
            ctx,
            RuntimeSessionPayload(
                runtime_agent_id=runtime_agent_id,
                name=session_title,
                runtime_credential_id=runtime_cred_id,
                model=resolved_model,
                stable_workspace_id=(
                    restricted_mail_session_id.hex if restricted_mail_session_id else None
                ),
            ),
        )

        now = datetime.now(UTC)
        runtime_owner = get_actor_runtime_owner(workspace)
        record = RuntimeResource(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_user_id=workspace.user_id,
            owner_display_name=owner_display_name,
            resource_type="session",
            resource_scope="personal",
            name=session_title,
            description="",
            runtime_provider="agentscope",
            runtime_owner_id=runtime_owner,
            runtime_resource_id=runtime_res.runtime_session_id,
            status="active",
            config_json={
                **({"external_channel_id": str(channel_id)} if channel_id else {}),
                **({"restricted_mail_session": True} if restricted_mail_session_id else {}),
                "agent_id": str(agent.id),
                "agent_name": agent_name,
                "agent_scope": agent_scope,
                "runtime_agent_id": runtime_agent_id,
                **({"bot_id": str(bot_id)} if bot_id is not None else {}),
                **(
                    {"bot_memory_enabled": bot_memory_enabled}
                    if bot_id is not None
                    else {}
                ),
                "credential_id": str(cred.id) if cred is not None else None,
                "managed_credential_id": (
                    str(managed_cred.id) if managed_cred is not None else None
                ),
                "binding_mode": "gateway_route"
                if managed_cred is not None
                else "credential",
                "credential_name": cred_name,
                "model": resolved_model,
            },
            version=1,
            created_at=now,
            updated_at=now,
        )
        if restricted_mail_session_id is not None:
            record.id = restricted_mail_session_id
        try:
            with WorkspaceUnitOfWork(
                session=db_session,
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
            ):
                db_session.add(record)
                db_session.commit()
                db_session.refresh(record)
        except Exception:
            db_session.rollback()
            try:
                await self._runtime.delete_session(
                    ctx,
                    runtime_res.runtime_session_id,
                    runtime_agent_id=runtime_agent_id,
                )
            except Exception:
                pass
            raise

        agents_map = {agent.id: agent}
        creds_map = {cred.id: cred} if cred is not None else {}
        return self._to_view(
            record,
            agents_map=agents_map,
            creds_map=creds_map,
            runtime_status=runtime_res.status,
        )

    async def update_session(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        name: str | None,
        agent_id: uuid.UUID | None,
        credential_id: uuid.UUID | None,
        model: str | None,
        fields_set: set[str],
        request_id: str,
    ) -> SessionView:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_personal_session_record(
                db_session, workspace=workspace, session_id=session_id
            )
            cfg = (
                dict(record.config_json) if isinstance(record.config_json, dict) else {}
            )
            if cfg.get("external_channel_id"):
                raise AgentScopeValidationError(
                    "IM session bindings are read-only",
                    code="CHANNEL_SESSION_READ_ONLY",
                )
            new_name = record.name if name is None else name.strip()
            if not new_name or len(new_name) > 120:
                raise AgentScopeValidationError(
                    "会话名称需为 1–120 个字符", code="INVALID_SESSION_NAME"
                )

            next_agent_id = (
                agent_id
                if "agent_id" in fields_set and agent_id is not None
                else _parse_uuid(cfg.get("agent_id"))
            )
            if next_agent_id is None:
                raise ResourceNotFoundError(
                    "该会话未绑定可用智能体", code="AGENT_NOT_FOUND"
                )
            current_agent_id = _parse_uuid(cfg.get("agent_id"))
            if (
                "agent_id" in fields_set
                and agent_id is not None
                and current_agent_id is not None
                and agent_id != current_agent_id
            ):
                raise AgentScopeValidationError(
                    "已有会话不能切换智能体，请新建会话",
                    code="SESSION_AGENT_IMMUTABLE",
                )
            agent = self._resolve_visible_agent(
                db_session, workspace=workspace, agent_id=next_agent_id
            )

            next_cred_id = (
                credential_id
                if "credential_id" in fields_set
                else _parse_uuid(cfg.get("credential_id"))
            )
            next_model = (
                (model.strip() if model and model.strip() else None)
                if "model" in fields_set
                else (
                    str(cfg["model"]).strip()
                    if isinstance(cfg.get("model"), str) and cfg["model"].strip()
                    else None
                )
            )
            if next_cred_id is not None and next_model is None:
                raise AgentScopeValidationError(
                    "请同时选择模型凭据与可用模型", code="MODEL_BINDING_INCOMPLETE"
                )
            cred: RuntimeCredential | None = None
            use_gateway_route = next_cred_id is None and next_model is not None
            if next_cred_id is not None:
                cred = resolve_visible_credential_in_uow(
                    db_session, workspace=workspace, credential_id=next_cred_id
                )

            runtime_session_id = record.runtime_resource_id
            runtime_agent_id = (
                self._session_runtime_agent_id(db_session, record)
                or agent.runtime_resource_id
            )
            bot_id, bot_memory_enabled = self._session_bot_scope(cfg)
            bot_memory_enabled = self._current_bot_memory_enabled(
                db_session,
                workspace=workspace,
                bot_id=bot_id,
                fallback=bot_memory_enabled,
            )
            if not runtime_agent_id:
                raise ResourceNotFoundError(
                    "该会话未绑定可用智能体", code="AGENT_NOT_FOUND"
                )
            runtime_cred_id = cred.runtime_credential_id if cred is not None else None
            agent_name = agent.name
            agent_scope = agent.resource_scope
            cred_name = cred.name if cred is not None else None

        db_session.close()

        managed_cred: RuntimeCredential | None = None
        if use_gateway_route:
            managed_cred = await ensure_workspace_route_credential(
                db_session,
                runtime=self._runtime,
                workspace=workspace,
                request_id=request_id,
            )
            runtime_cred_id = managed_cred.runtime_credential_id
            cred_name = WORKSPACE_GATEWAY_ROUTE_DISPLAY_NAME

        ctx = self._runtime_ctx(
            workspace=workspace,
            request_id=request_id,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        runtime_res = await self._runtime.update_session(
            ctx,
            runtime_session_id,
            RuntimeSessionPayload(
                runtime_agent_id=runtime_agent_id,
                name=new_name,
                runtime_credential_id=runtime_cred_id,
                model=next_model,
            ),
            runtime_agent_id=runtime_agent_id,
        )

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            refreshed = self._get_personal_session_record(
                db_session, workspace=workspace, session_id=session_id
            )
            refreshed.name = new_name
            refreshed.config_json = {
                **refreshed.config_json,
                "agent_id": str(agent.id),
                "agent_name": agent_name,
                "agent_scope": agent_scope,
                "runtime_agent_id": runtime_agent_id,
                "credential_id": str(cred.id) if cred is not None else None,
                "managed_credential_id": (
                    str(managed_cred.id) if managed_cred is not None else None
                ),
                "binding_mode": "gateway_route"
                if managed_cred is not None
                else "credential",
                "credential_name": cred_name,
                "model": next_model,
            }
            refreshed.version += 1
            refreshed.updated_at = datetime.now(UTC)
            db_session.add(refreshed)
            db_session.commit()
            db_session.refresh(refreshed)
            return self._to_view(
                refreshed,
                agents_map={agent.id: agent},
                creds_map={cred.id: cred} if cred is not None else {},
                runtime_status=runtime_res.status,
            )

    async def delete_session(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        request_id: str,
    ) -> None:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_personal_session_record(
                db_session, workspace=workspace, session_id=session_id
            )
            runtime_session_id = record.runtime_resource_id
            runtime_agent_id = self._session_runtime_agent_id(db_session, record)
            bot_id, bot_memory_enabled = self._session_bot_scope(record.config_json)
            bot_memory_enabled = self._current_bot_memory_enabled(
                db_session,
                workspace=workspace,
                bot_id=bot_id,
                fallback=bot_memory_enabled,
            )
            if not runtime_agent_id:
                raise ResourceNotFoundError(
                    "该会话未绑定可用智能体", code="AGENT_NOT_FOUND"
                )

        db_session.close()

        ctx = self._runtime_ctx(
            workspace=workspace,
            request_id=request_id,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        await self._runtime.delete_session(
            ctx,
            runtime_session_id,
            runtime_agent_id=runtime_agent_id,
        )

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            target = db_session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.id == session_id,
                    RuntimeResource.resource_type == "session",
                )
            ).first()
            if target is not None:
                db_session.delete(target)
                db_session.commit()

    def _prepare_runtime_session_call(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        require_active_bindings: bool = False,
        touch_title: str | None = None,
        channel_id: uuid.UUID | None = None,
        verified_mail_submission: bool = False,
    ) -> tuple[
        str,
        str,
        _PreparedCredentialBinding | None,
        str,
        uuid.UUID | None,
        bool,
    ]:
        cred_binding: _PreparedCredentialBinding | None = None
        tool_policy_json = ""
        bot_id: uuid.UUID | None = None
        bot_memory_enabled = True
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_personal_session_record(
                db_session, workspace=workspace, session_id=session_id
            )
            cfg = (
                dict(record.config_json) if isinstance(record.config_json, dict) else {}
            )
            runtime_session_id = record.runtime_resource_id
            runtime_agent_id = self._session_runtime_agent_id(db_session, record)
            bot_id, bot_memory_enabled = self._session_bot_scope(cfg)
            bot_memory_enabled = self._current_bot_memory_enabled(
                db_session,
                workspace=workspace,
                bot_id=bot_id,
                fallback=bot_memory_enabled,
            )
            restricted_mail = cfg.get("restricted_mail_session") is True
            tool_policy_json = (
                '{"v":1,"rules":{"*":"deny"}}'
                if restricted_mail
                else build_tool_policy_header_in_uow(db_session)
            )

            if require_active_bindings:
                if touch_title is not None and restricted_mail != verified_mail_submission:
                    raise AgentScopeValidationError(
                        "Email automation sessions require a verified mail run",
                        code="MAIL_SESSION_READ_ONLY",
                    )
                if cfg.get("external_channel_id") != (
                    str(channel_id) if channel_id else None
                ):
                    raise AgentScopeValidationError(
                        "IM session input requires a verified channel",
                        code="CHANNEL_SESSION_READ_ONLY",
                    )
                agent_id = _parse_uuid(cfg.get("agent_id"))
                if agent_id is None:
                    raise ResourceNotFoundError(
                        "会话关联智能体不可用，请重新选择智能体", code="AGENT_NOT_FOUND"
                    )
                agent = self._resolve_visible_agent(
                    db_session, workspace=workspace, agent_id=agent_id
                )
                runtime_agent_id = agent.runtime_resource_id
                cred_id = _parse_uuid(cfg.get("credential_id")) or _parse_uuid(
                    cfg.get("managed_credential_id")
                )
                model_name = cfg.get("model")
                if (
                    cred_id is None
                    or not isinstance(model_name, str)
                    or not model_name.strip()
                ):
                    raise AgentScopeValidationError(
                        "请先为当前会话选择有效模型路由或凭据",
                        code="MODEL_BINDING_INCOMPLETE",
                    )
                cred = resolve_visible_credential_in_uow(
                    db_session, workspace=workspace, credential_id=cred_id
                )
                if channel_id is not None and (
                    agent.resource_scope != "workspace" or cred.scope != "workspace"
                ):
                    raise AgentScopeValidationError(
                        "IM requires Workspace bindings", code="CHANNEL_BINDING_INVALID"
                    )
                cred_binding = _PreparedCredentialBinding(
                    raw_api_key=decode_bound_gateway_key(cred),
                    runtime_owner_id=cred.runtime_owner_id,
                    runtime_credential_id=cred.runtime_credential_id,
                    name=cred.name,
                )
                if touch_title is not None:
                    record.updated_at = datetime.now(UTC)
                    db_session.add(record)
                    db_session.commit()
            if not runtime_agent_id:
                raise ResourceNotFoundError(
                    "该会话未绑定可用智能体", code="AGENT_NOT_FOUND"
                )

        # Close DB session BEFORE issuing upstream HTTP / SSE calls.
        db_session.close()
        return (
            runtime_session_id,
            runtime_agent_id,
            cred_binding,
            tool_policy_json,
            bot_id,
            bot_memory_enabled,
        )

    async def list_messages(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        request_id: str,
    ) -> list[RuntimeMessageRecord]:
        (
            runtime_session_id,
            runtime_agent_id,
            _,
            _,
            bot_id,
            bot_memory_enabled,
        ) = self._prepare_runtime_session_call(
            db_session,
            workspace=workspace,
            session_id=session_id,
        )
        ctx = self._runtime_ctx(
            workspace=workspace,
            request_id=request_id,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        return await self._runtime.list_session_messages(
            ctx,
            runtime_session_id,
            runtime_agent_id=runtime_agent_id,
        )

    async def send_message(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        content: str,
        sender_name: str | None,
        request_id: str,
        attachments: list[ImageAttachment] | None = None,
        channel_id: uuid.UUID | None = None,
        mail_submission_id: uuid.UUID | None = None,
    ) -> dict[str, Any]:
        cleaned = content.strip()
        if not cleaned and not attachments:
            raise AgentScopeValidationError("消息内容不能为空", code="EMPTY_MESSAGE")
        (
            runtime_session_id,
            runtime_agent_id,
            cred_binding,
            tool_policy_json,
            bot_id,
            bot_memory_enabled,
        ) = (
            self._prepare_runtime_session_call(
                db_session,
                workspace=workspace,
                session_id=session_id,
                require_active_bindings=True,
                touch_title=cleaned,
                channel_id=channel_id,
                verified_mail_submission=mail_submission_id is not None,
            )
        )
        if cred_binding is not None and self._gateway is not None:
            await push_short_lived_execution_token(
                runtime=self._runtime,
                gateway=self._gateway,
                workspace=workspace,
                runtime_owner_id=cred_binding.runtime_owner_id,
                runtime_credential_id=cred_binding.runtime_credential_id,
                credential_name=cred_binding.name,
                raw_api_key=cred_binding.raw_api_key,
                request_id=request_id,
            )
        ctx = self._runtime_ctx(
            workspace=workspace,
            request_id=request_id,
            tool_policy_json=tool_policy_json,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        if mail_submission_id is not None:
            input_id = mail_submission_id.hex
            result = await self._runtime.send_chat_input(
                ctx,
                runtime_agent_id=runtime_agent_id,
                runtime_session_id=runtime_session_id,
                input_payload={
                    "id": input_id,
                    "role": "user",
                    "name": "Inbound email",
                    "content": [{"type": "text", "text": cleaned}],
                },
            )
            return {**result, "input_message_id": input_id}
        if channel_id is not None:
            input_id = uuid.uuid4().hex
            result = await self._runtime.send_chat_input(
                ctx,
                runtime_agent_id=runtime_agent_id,
                runtime_session_id=runtime_session_id,
                input_payload={
                    "id": input_id,
                    "role": "user",
                    "name": "IM",
                    "content": [{"type": "text", "text": cleaned}],
                },
            )
            return {**result, "input_message_id": input_id}
        if attachments:
            return await self._runtime.send_chat_input(
                ctx,
                runtime_agent_id=runtime_agent_id,
                runtime_session_id=runtime_session_id,
                input_payload={
                    "role": "user",
                    "name": sender_name or "User",
                    "content": ([{"type": "text", "text": cleaned}] if cleaned else [])
                    + [item.runtime_block() for item in attachments],
                },
                client_builtin_tools=["AskUser"],
            )
        return await self._runtime.send_message(
            ctx,
            runtime_agent_id=runtime_agent_id,
            runtime_session_id=runtime_session_id,
            content=cleaned,
            sender_name=sender_name,
        )

    async def interrupt_session(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        request_id: str,
    ) -> bool:
        (
            runtime_session_id,
            runtime_agent_id,
            _,
            tool_policy_json,
            bot_id,
            bot_memory_enabled,
        ) = (
            self._prepare_runtime_session_call(
                db_session,
                workspace=workspace,
                session_id=session_id,
            )
        )
        ctx = self._runtime_ctx(
            workspace=workspace,
            request_id=request_id,
            tool_policy_json=tool_policy_json,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        return await self._runtime.interrupt_session(
            ctx,
            runtime_session_id,
            runtime_agent_id=runtime_agent_id,
        )

    async def open_stream(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        session_id: uuid.UUID,
        request_id: str,
        last_event_id: str | None = None,
        content: str | None = None,
        sender_name: str | None = None,
        attachments: list[ImageAttachment] | None = None,
    ) -> RuntimeStreamHandle:
        if attachments:
            await self.send_message(
                db_session,
                workspace=workspace,
                session_id=session_id,
                content=content or "",
                sender_name=sender_name,
                request_id=request_id,
                attachments=attachments,
            )
            content = None
        require_bindings = bool(content and content.strip())
        (
            runtime_session_id,
            runtime_agent_id,
            cred_binding,
            tool_policy_json,
            bot_id,
            bot_memory_enabled,
        ) = (
            self._prepare_runtime_session_call(
                db_session,
                workspace=workspace,
                session_id=session_id,
                require_active_bindings=require_bindings,
                touch_title=content.strip() if require_bindings and content else None,
            )
        )
        if require_bindings and cred_binding is not None and self._gateway is not None:
            await push_short_lived_execution_token(
                runtime=self._runtime,
                gateway=self._gateway,
                workspace=workspace,
                runtime_owner_id=cred_binding.runtime_owner_id,
                runtime_credential_id=cred_binding.runtime_credential_id,
                credential_name=cred_binding.name,
                raw_api_key=cred_binding.raw_api_key,
                request_id=request_id,
            )
        ctx = self._runtime_ctx(
            workspace=workspace,
            request_id=request_id,
            tool_policy_json=tool_policy_json,
            bot_id=bot_id,
            bot_memory_enabled=bot_memory_enabled,
        )
        if require_bindings and content is not None:
            await self._runtime.send_message(
                ctx,
                runtime_agent_id=runtime_agent_id,
                runtime_session_id=runtime_session_id,
                content=content.strip(),
                sender_name=sender_name,
            )
        return await self._runtime.open_session_stream(
            ctx,
            runtime_session_id,
            runtime_agent_id=runtime_agent_id,
            last_event_id=last_event_id,
        )
