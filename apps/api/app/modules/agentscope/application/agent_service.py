"""Application service for workspace-shared and personal Agents."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlmodel import Session, col, select

from app.modules.agentscope.application.credential_service import (
    resolve_visible_credential_in_uow,
)
from app.modules.agentscope.application.native_knowledge import authorize_binding
from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    RuntimeAgentPayload,
    RuntimeRequestContext,
)
from app.modules.agentscope.domain.agent_config import AgentBehavior, AgentBehaviorPatch
from app.modules.agentscope.domain.native_rag import RagBinding
from app.modules.agentscope.domain.resource_scope import (
    VALID_SCOPES,
    AgentScopeValidationError,
    ResourceNotFoundError,
    can_read_scoped_resource,
    can_write_scoped_resource,
    resolve_runtime_owner_id,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
    RuntimeResource,
)
from app.modules.agentscope.public_api.contracts import ResourceScope
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork


@dataclass(frozen=True, slots=True)
class AgentView:
    """Agent read projection with resolved credential availability."""

    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ResourceScope
    name: str
    description: str
    system_prompt: str
    default_credential_id: uuid.UUID | None
    default_credential_name: str | None
    default_credential_available: bool
    default_model: str | None
    rag_binding: RagBinding
    behavior: AgentBehavior
    status: str
    version: int
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


def _parse_uuid(value: object) -> uuid.UUID | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return uuid.UUID(value)
    except ValueError:
        return None


class AgentService:
    """Coordinates Agent authorization, dual-scope metadata, and runtime sync."""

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
        runtime_owner_id: str,
        request_id: str,
    ) -> RuntimeRequestContext:
        return RuntimeRequestContext(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            runtime_owner_id=runtime_owner_id,
            workspace_owner_id=workspace_owner_id(
                workspace.tenant_id, workspace.workspace_id
            ),
            request_id=request_id,
        )

    def _build_view(
        self,
        record: RuntimeResource,
        *,
        workspace: WorkspaceContext,
        visible_credentials: dict[uuid.UUID, RuntimeCredential],
        has_configure: bool,
        is_workspace_writable: bool,
    ) -> AgentView:
        cfg = record.config_json if isinstance(record.config_json, dict) else {}
        default_cred_id = _parse_uuid(cfg.get("default_credential_id"))
        cred = visible_credentials.get(default_cred_id) if default_cred_id else None
        writable = can_write_scoped_resource(
            record.resource_scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
            has_write_permission=has_configure,
            is_workspace_writable=is_workspace_writable,
        )
        scope: ResourceScope = (
            "workspace" if record.resource_scope == "workspace" else "personal"
        )
        raw_model = cfg.get("default_model")
        default_model = (
            str(raw_model) if isinstance(raw_model, str) and raw_model else None
        )
        fallback_cred_name = cfg.get("default_credential_name")
        return AgentView(
            id=record.id,
            tenant_id=record.tenant_id,
            workspace_id=record.workspace_id,
            owner_user_id=record.owner_user_id,
            owner_display_name=record.owner_display_name,
            scope=scope,
            name=record.name,
            description=record.description,
            system_prompt=str(cfg.get("system_prompt") or ""),
            default_credential_id=default_cred_id,
            default_credential_name=(
                cred.name
                if cred is not None
                else (str(fallback_cred_name) if fallback_cred_name else None)
            ),
            default_credential_available=(
                True if default_cred_id is None else cred is not None
            ),
            default_model=default_model,
            rag_binding=RagBinding.model_validate(cfg.get("rag_binding") or {}),
            behavior=AgentBehavior.from_resource(cfg),
            status=record.status,
            version=record.version,
            can_edit=writable,
            can_delete=writable,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )

    def _load_visible_credentials_map(
        self,
        session: Session,
        *,
        workspace: WorkspaceContext,
        rows: list[RuntimeResource],
    ) -> dict[uuid.UUID, RuntimeCredential]:
        cred_ids: list[uuid.UUID] = []
        for row in rows:
            cfg = row.config_json if isinstance(row.config_json, dict) else {}
            parsed = _parse_uuid(cfg.get("default_credential_id"))
            if parsed is not None:
                cred_ids.append(parsed)
        if not cred_ids:
            return {}
        creds = session.exec(
            select(RuntimeCredential).where(
                col(RuntimeCredential.id).in_(cred_ids),
                RuntimeCredential.status == "active",
            )
        ).all()
        return {
            c.id: c
            for c in creds
            if can_read_scoped_resource(
                c.scope,
                owner_user_id=c.owner_user_id,
                actor_user_id=workspace.user_id,
            )
        }

    def _get_visible_agent_record(
        self,
        session: Session,
        *,
        workspace: WorkspaceContext,
        agent_id: uuid.UUID,
    ) -> RuntimeResource:
        record = session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == agent_id,
                RuntimeResource.resource_type == "agent",
            )
        ).first()
        if record is None or not can_read_scoped_resource(
            record.resource_scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
        ):
            raise ResourceNotFoundError(
                "该智能体不存在、已被删除，或不属于当前账号与工作空间",
                code="AGENT_NOT_FOUND",
            )
        return record

    def list_agents(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        scope: ResourceScope | None = None,
        q: str | None = None,
        has_configure: bool = False,
        is_workspace_writable: bool = False,
    ) -> list[AgentView]:
        if scope is not None and scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Invalid scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            stmt = select(RuntimeResource).where(
                RuntimeResource.resource_type == "agent",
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
            rows = list(
                db_session.exec(
                    stmt.order_by(col(RuntimeResource.updated_at).desc())
                ).all()
            )
            cred_map = self._load_visible_credentials_map(
                db_session, workspace=workspace, rows=rows
            )
            return [
                self._build_view(
                    row,
                    workspace=workspace,
                    visible_credentials=cred_map,
                    has_configure=has_configure,
                    is_workspace_writable=is_workspace_writable,
                )
                for row in rows
            ]

    def get_agent(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        agent_id: uuid.UUID,
        has_configure: bool = False,
        is_workspace_writable: bool = False,
    ) -> AgentView:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_agent_record(
                db_session, workspace=workspace, agent_id=agent_id
            )
            cred_map = self._load_visible_credentials_map(
                db_session, workspace=workspace, rows=[record]
            )
            return self._build_view(
                record,
                workspace=workspace,
                visible_credentials=cred_map,
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    def _validate_default_binding(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        agent_scope: str,
        credential_id: uuid.UUID | None,
        model: str | None,
    ) -> tuple[RuntimeCredential | None, str | None]:
        cleaned_model = model.strip() if model else None
        if credential_id is None:
            # Allow direct Gateway route-group binding without a user-configured credential.
            return None, cleaned_model
        cred = resolve_visible_credential_in_uow(
            db_session, workspace=workspace, credential_id=credential_id
        )
        if agent_scope == "workspace" and cred.scope == "personal":
            raise AgentScopeValidationError(
                "空间共享智能体不能绑定个人私有凭据，请选择空间共享凭据或留空",
                code="SHARED_AGENT_PERSONAL_CREDENTIAL_FORBIDDEN",
            )
        return cred, cleaned_model

    async def _validate_route_group_if_direct(
        self,
        *,
        workspace: WorkspaceContext,
        cred: RuntimeCredential | None,
        model: str | None,
        request_id: str,
    ) -> None:
        if cred is not None or not model or self._gateway is None:
            return
        groups = await self._gateway.list_route_groups(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            request_id=request_id,
        )
        if not any(g.slug == model for g in groups):
            raise AgentScopeValidationError(
                f"所选模型路由组「{model}」不存在或已停用，请先在模型网关中确认",
                code="ROUTE_GROUP_NOT_FOUND",
            )

    async def create_agent(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        name: str,
        description: str,
        system_prompt: str,
        scope: ResourceScope,
        default_credential_id: uuid.UUID | None,
        default_model: str | None,
        owner_display_name: str,
        request_id: str,
        has_configure: bool,
        is_workspace_writable: bool,
        rag_binding: RagBinding | None = None,
        behavior: AgentBehavior | None = None,
    ) -> AgentView:
        behavior = behavior or AgentBehavior()
        cleaned_name = name.strip()
        if not cleaned_name or len(cleaned_name) > 120:
            raise AgentScopeValidationError(
                "智能体名称需为 1–120 个字符", code="INVALID_AGENT_NAME"
            )
        if scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Unsupported scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            if rag_binding is not None:
                authorize_binding(
                    db_session,
                    workspace,
                    rag_binding,
                    shared_agent=scope == "workspace",
                )
            cred, cleaned_model = self._validate_default_binding(
                db_session,
                workspace=workspace,
                agent_scope=scope,
                credential_id=default_credential_id,
                model=default_model,
            )

        db_session.close()

        await self._validate_route_group_if_direct(
            workspace=workspace,
            cred=cred,
            model=cleaned_model,
            request_id=request_id,
        )

        runtime_owner = resolve_runtime_owner_id(
            scope,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            user_id=workspace.user_id,
        )
        ctx = self._runtime_ctx(
            workspace=workspace,
            runtime_owner_id=runtime_owner,
            request_id=request_id,
        )
        runtime_res = await self._runtime.create_agent(
            ctx,
            RuntimeAgentPayload(
                name=cleaned_name,
                system_prompt=system_prompt,
                chat_config=behavior.chat_config,
            ),
        )

        now = datetime.now(UTC)
        config_json = {
            **behavior.model_dump(mode="json"),
            "system_prompt": system_prompt,
            "default_credential_id": str(cred.id) if cred is not None else None,
            "default_credential_name": cred.name if cred is not None else None,
            "default_model": cleaned_model,
            "rag_binding": rag_binding.model_dump(mode="json") if rag_binding else {},
        }
        record = RuntimeResource(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_user_id=workspace.user_id,
            owner_display_name=owner_display_name,
            resource_type="agent",
            resource_scope=scope,
            name=cleaned_name,
            description=description.strip(),
            runtime_provider="agentscope",
            runtime_owner_id=runtime_owner,
            runtime_resource_id=runtime_res.runtime_resource_id,
            status="active",
            config_json=config_json,
            version=1,
            created_at=now,
            updated_at=now,
        )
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
                await self._runtime.delete_agent(ctx, runtime_res.runtime_resource_id)
            except Exception:
                pass
            raise

        cred_map = {cred.id: cred} if cred is not None else {}
        return self._build_view(
            record,
            workspace=workspace,
            visible_credentials=cred_map,
            has_configure=has_configure,
            is_workspace_writable=is_workspace_writable,
        )

    async def update_agent(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        agent_id: uuid.UUID,
        name: str | None,
        description: str | None,
        system_prompt: str | None,
        scope: str | None,
        default_credential_id: uuid.UUID | None,
        default_model: str | None,
        fields_set: set[str],
        request_id: str,
        has_configure: bool,
        is_workspace_writable: bool,
        rag_binding: RagBinding | None = None,
        behavior: AgentBehaviorPatch | None = None,
    ) -> AgentView:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_agent_record(
                db_session, workspace=workspace, agent_id=agent_id
            )
            if rag_binding is not None:
                authorize_binding(
                    db_session,
                    workspace,
                    rag_binding,
                    shared_agent=record.resource_scope == "workspace",
                )
            if scope is not None and scope != record.resource_scope:
                raise AgentScopeValidationError(
                    "智能体作用域创建后不可修改", code="AGENT_SCOPE_IMMUTABLE"
                )
            new_name = record.name if name is None else name.strip()
            if not new_name or len(new_name) > 120:
                raise AgentScopeValidationError(
                    "智能体名称需为 1–120 个字符", code="INVALID_AGENT_NAME"
                )
            new_description = (
                record.description if description is None else description.strip()
            )
            cfg = (
                dict(record.config_json) if isinstance(record.config_json, dict) else {}
            )
            new_prompt = (
                str(cfg.get("system_prompt") or "")
                if system_prompt is None
                else system_prompt
            )

            next_cred_id = (
                default_credential_id
                if "default_credential_id" in fields_set
                else _parse_uuid(cfg.get("default_credential_id"))
            )
            next_model = (
                default_model
                if "default_model" in fields_set
                else (
                    str(cfg["default_model"])
                    if isinstance(cfg.get("default_model"), str)
                    else None
                )
            )
            cred, cleaned_model = self._validate_default_binding(
                db_session,
                workspace=workspace,
                agent_scope=record.resource_scope,
                credential_id=next_cred_id,
                model=next_model,
            )
            runtime_owner = record.runtime_owner_id
            runtime_agent_id = record.runtime_resource_id

        db_session.close()

        await self._validate_route_group_if_direct(
            workspace=workspace,
            cred=cred,
            model=cleaned_model,
            request_id=request_id,
        )

        ctx = self._runtime_ctx(
            workspace=workspace,
            runtime_owner_id=runtime_owner,
            request_id=request_id,
        )
        await self._runtime.update_agent(
            ctx,
            runtime_agent_id,
            RuntimeAgentPayload(
                name=new_name,
                system_prompt=new_prompt,
                chat_config=behavior.chat_config if behavior else None,
            ),
        )

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            refreshed = self._get_visible_agent_record(
                db_session, workspace=workspace, agent_id=agent_id
            )
            refreshed.name = new_name
            refreshed.description = new_description
            refreshed.config_json = {
                **refreshed.config_json,
                **(
                    behavior.model_dump(mode="json", exclude_none=True)
                    if behavior
                    else {}
                ),
                "system_prompt": new_prompt,
                "default_credential_id": str(cred.id) if cred is not None else None,
                "default_credential_name": cred.name if cred is not None else None,
                "default_model": cleaned_model,
                **(
                    {"rag_binding": rag_binding.model_dump(mode="json")}
                    if rag_binding is not None
                    else {}
                ),
            }
            refreshed.version += 1
            refreshed.updated_at = datetime.now(UTC)
            db_session.add(refreshed)
            db_session.commit()
            db_session.refresh(refreshed)
            cred_map = {cred.id: cred} if cred is not None else {}
            return self._build_view(
                refreshed,
                workspace=workspace,
                visible_credentials=cred_map,
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    async def delete_agent(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        agent_id: uuid.UUID,
        request_id: str,
    ) -> None:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_agent_record(
                db_session, workspace=workspace, agent_id=agent_id
            )
            runtime_owner = record.runtime_owner_id
            runtime_agent_id = record.runtime_resource_id

        db_session.close()

        ctx = self._runtime_ctx(
            workspace=workspace,
            runtime_owner_id=runtime_owner,
            request_id=request_id,
        )
        await self._runtime.delete_agent(ctx, runtime_agent_id)

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            target = db_session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.id == agent_id,
                    RuntimeResource.resource_type == "agent",
                )
            ).first()
            if target is not None:
                db_session.delete(target)
                db_session.commit()
