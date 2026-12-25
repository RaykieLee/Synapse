"""Application service for Gateway credentials and real model discovery."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, col, select

from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
    GatewayModelItem,
    RuntimeCredentialPayload,
    RuntimeRequestContext,
)
from app.modules.agentscope.domain.resource_scope import (
    VALID_SCOPES,
    AgentScopeValidationError,
    CredentialValidationError,
    ResourceConflictError,
    ResourceNotFoundError,
    actor_owner_id,
    can_read_scoped_resource,
    can_write_scoped_resource,
    mask_gateway_key,
    resolve_runtime_owner_id,
    workspace_owner_id,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeCredential,
)
from app.modules.agentscope.public_api.contracts import ResourceScope
from app.platform.public_api import get_sensitive_value_protector
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork


@dataclass(frozen=True, slots=True)
class CredentialView:
    """Redacted credential view returned to routes and sibling services."""

    id: uuid.UUID
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    owner_user_id: uuid.UUID
    owner_display_name: str
    scope: ResourceScope
    name: str
    key_prefix_masked: str
    status: str
    can_edit: bool
    can_delete: bool
    created_at: datetime
    updated_at: datetime


def _encode_bound_key(
    *,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    credential_id: uuid.UUID,
    api_key: str,
) -> str:
    protector = get_sensitive_value_protector()
    payload = json.dumps(
        {
            "v": 1,
            "tenant_id": str(tenant_id),
            "workspace_id": str(workspace_id),
            "credential_id": str(credential_id),
            "api_key": api_key,
        },
        separators=(",", ":"),
    )
    return protector.encrypt(payload)


def _decode_bound_key(record: RuntimeCredential) -> str:
    protector = get_sensitive_value_protector()
    try:
        decrypted = protector.decrypt(record.encrypted_gateway_key)
        parsed = json.loads(decrypted)
    except Exception as exc:  # pragma: no cover - corruption/tamper guard
        raise CredentialValidationError(
            "凭据密钥校验失败，请重新录入有效密钥",
            code="CREDENTIAL_PAYLOAD_INVALID",
        ) from exc

    if (
        not isinstance(parsed, dict)
        or parsed.get("v") != 1
        or parsed.get("tenant_id") != str(record.tenant_id)
        or parsed.get("workspace_id") != str(record.workspace_id)
        or parsed.get("credential_id") != str(record.id)
        or not isinstance(parsed.get("api_key"), str)
        or not parsed["api_key"].strip()
    ):
        raise CredentialValidationError(
            "凭据作用域绑定校验未通过",
            code="CREDENTIAL_SCOPE_MISMATCH",
        )
    return parsed["api_key"]


WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME = "__synapse_gateway_route__"
WORKSPACE_GATEWAY_ROUTE_KEY_SENTINEL = "__SYNAPSE_WORKSPACE_ROUTE_MANAGED__"
WORKSPACE_GATEWAY_ROUTE_DISPLAY_NAME = "网关路由直连"


def is_workspace_route_credential(record: RuntimeCredential | None) -> bool:
    """Return True when record is the internal system-managed Gateway route credential."""
    return (
        record is not None
        and record.scope == "workspace"
        and record.name == WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME
    )


def runtime_credential_placeholder(credential_id: uuid.UUID) -> str:
    """Opaque reference synced to agent-db instead of any long-lived API key."""
    return f"synapse-credential-ref:{credential_id}"


def decode_bound_gateway_key(record: RuntimeCredential) -> str:
    """Decode and verify scope binding on a persisted credential."""
    return _decode_bound_key(record)


class CredentialService:
    """Manages workspace-shared and personal Model Gateway credentials."""

    def __init__(
        self,
        *,
        runtime: AgentRuntimePort,
        gateway: GatewayModelClient,
    ) -> None:
        self._runtime = runtime
        self._gateway = gateway

    def _to_view(
        self,
        record: RuntimeCredential,
        *,
        workspace: WorkspaceContext,
        has_configure: bool,
        is_workspace_writable: bool,
    ) -> CredentialView:
        writable = can_write_scoped_resource(
            record.scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
            has_write_permission=has_configure,
            is_workspace_writable=is_workspace_writable,
        )
        scope: ResourceScope = (
            "workspace" if record.scope == "workspace" else "personal"
        )
        return CredentialView(
            id=record.id,
            tenant_id=record.tenant_id,
            workspace_id=record.workspace_id,
            owner_user_id=record.owner_user_id,
            owner_display_name=record.owner_display_name,
            scope=scope,
            name=record.name,
            key_prefix_masked=record.key_prefix_masked,
            status=record.status,
            can_edit=writable,
            can_delete=writable,
            created_at=record.created_at,
            updated_at=record.updated_at,
        )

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

    def _get_visible_record(
        self,
        session: Session,
        *,
        workspace: WorkspaceContext,
        credential_id: uuid.UUID,
    ) -> RuntimeCredential:
        record = session.exec(
            select(RuntimeCredential).where(RuntimeCredential.id == credential_id)
        ).first()
        if record is None or not can_read_scoped_resource(
            record.scope,
            owner_user_id=record.owner_user_id,
            actor_user_id=workspace.user_id,
        ):
            raise ResourceNotFoundError(
                "该凭据不存在、已被删除，或不属于当前账号与工作空间",
                code="CREDENTIAL_NOT_FOUND",
            )
        return record

    def list_credentials(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        scope: ResourceScope | None = None,
        has_configure: bool = False,
        is_workspace_writable: bool = False,
    ) -> list[CredentialView]:
        if scope is not None and scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Invalid scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            stmt = select(RuntimeCredential).where(
                RuntimeCredential.status == "active",
                RuntimeCredential.name != WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME,
            )
            if scope == "workspace":
                stmt = stmt.where(RuntimeCredential.scope == "workspace")
            elif scope == "personal":
                stmt = stmt.where(
                    RuntimeCredential.scope == "personal",
                    RuntimeCredential.owner_user_id == workspace.user_id,
                )
            else:
                stmt = stmt.where(
                    (RuntimeCredential.scope == "workspace")
                    | (
                        (RuntimeCredential.scope == "personal")
                        & (RuntimeCredential.owner_user_id == workspace.user_id)
                    )
                )
            rows = db_session.exec(
                stmt.order_by(col(RuntimeCredential.updated_at).desc())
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

    async def create_credential(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        name: str,
        scope: ResourceScope,
        api_key: str,
        owner_display_name: str,
        request_id: str,
        has_configure: bool,
        is_workspace_writable: bool,
    ) -> CredentialView:
        cleaned_name = name.strip()
        cleaned_key = api_key.strip()
        if not cleaned_name or len(cleaned_name) > 80:
            raise AgentScopeValidationError(
                "凭据名称需为 1–80 个字符", code="INVALID_CREDENTIAL_NAME"
            )
        if not cleaned_key:
            raise AgentScopeValidationError(
                "请输入模型网关 API Key", code="MISSING_API_KEY"
            )
        if scope not in VALID_SCOPES:
            raise AgentScopeValidationError(
                f"Unsupported scope: {scope}", code="UNSUPPORTED_RESOURCE_SCOPE"
            )

        runtime_owner = resolve_runtime_owner_id(
            scope,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            user_id=workspace.user_id,
        )

        # Pre-check uniqueness before hitting upstream gateway/runtime
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            existing = db_session.exec(
                select(RuntimeCredential.id).where(
                    RuntimeCredential.scope == scope,
                    RuntimeCredential.runtime_owner_id == runtime_owner,
                    RuntimeCredential.name == cleaned_name,
                )
            ).first()
            if existing is not None:
                raise ResourceConflictError(
                    "当前作用域下已存在同名凭据，请更换名称",
                    code="CREDENTIAL_NAME_CONFLICT",
                )

        # Close connection across external HTTP calls, then re-open UoW to save.
        db_session.close()

        await self._gateway.list_models(
            api_key=cleaned_key,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            request_id=request_id,
        )

        cred_id = uuid.uuid4()
        ctx = self._runtime_ctx(
            workspace=workspace,
            runtime_owner_id=runtime_owner,
            request_id=request_id,
        )
        runtime_res = await self._runtime.create_credential(
            ctx,
            RuntimeCredentialPayload(
                name=cleaned_name,
                api_key=runtime_credential_placeholder(cred_id),
            ),
        )

        now = datetime.now(UTC)
        encrypted = _encode_bound_key(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            credential_id=cred_id,
            api_key=cleaned_key,
        )
        record = RuntimeCredential(
            id=cred_id,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            owner_user_id=workspace.user_id,
            owner_display_name=owner_display_name,
            scope=scope,
            name=cleaned_name,
            key_prefix_masked=mask_gateway_key(cleaned_key),
            encrypted_gateway_key=encrypted,
            runtime_owner_id=runtime_owner,
            runtime_credential_id=runtime_res.runtime_credential_id,
            status="active",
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
        except IntegrityError as exc:
            db_session.rollback()
            try:
                await self._runtime.delete_credential(
                    ctx, runtime_res.runtime_credential_id
                )
            except Exception:
                pass
            raise ResourceConflictError(
                "当前作用域下已存在同名凭据，请更换名称",
                code="CREDENTIAL_NAME_CONFLICT",
            ) from exc
        except Exception:
            db_session.rollback()
            try:
                await self._runtime.delete_credential(
                    ctx, runtime_res.runtime_credential_id
                )
            except Exception:
                pass
            raise

        return self._to_view(
            record,
            workspace=workspace,
            has_configure=has_configure,
            is_workspace_writable=is_workspace_writable,
        )

    async def update_credential(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        credential_id: uuid.UUID,
        name: str | None,
        scope: str | None,
        api_key: str | None,
        request_id: str,
        has_configure: bool,
        is_workspace_writable: bool,
    ) -> CredentialView:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_record(
                db_session, workspace=workspace, credential_id=credential_id
            )
            if scope is not None and scope != record.scope:
                raise AgentScopeValidationError(
                    "凭据作用域创建后不可更改", code="CREDENTIAL_SCOPE_IMMUTABLE"
                )
            new_name = record.name if name is None else name.strip()
            if not new_name or len(new_name) > 80:
                raise AgentScopeValidationError(
                    "凭据名称需为 1–80 个字符", code="INVALID_CREDENTIAL_NAME"
                )
            if new_name != record.name:
                dup = db_session.exec(
                    select(RuntimeCredential.id).where(
                        RuntimeCredential.id != record.id,
                        RuntimeCredential.scope == record.scope,
                        RuntimeCredential.runtime_owner_id == record.runtime_owner_id,
                        RuntimeCredential.name == new_name,
                    )
                ).first()
                if dup is not None:
                    raise ResourceConflictError(
                        "当前作用域下已存在同名凭据，请更换名称",
                        code="CREDENTIAL_NAME_CONFLICT",
                    )

            _decode_bound_key(record)
            runtime_owner = record.runtime_owner_id
            runtime_cred_id = record.runtime_credential_id

        db_session.close()

        cleaned_new_key = api_key.strip() if api_key is not None else ""
        if cleaned_new_key:
            await self._gateway.list_models(
                api_key=cleaned_new_key,
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                request_id=request_id,
            )

        ctx = self._runtime_ctx(
            workspace=workspace,
            runtime_owner_id=runtime_owner,
            request_id=request_id,
        )
        await self._runtime.update_credential(
            ctx,
            runtime_cred_id,
            RuntimeCredentialPayload(
                name=new_name,
                api_key=runtime_credential_placeholder(credential_id),
            ),
        )

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            refreshed = self._get_visible_record(
                db_session, workspace=workspace, credential_id=credential_id
            )
            refreshed.name = new_name
            if cleaned_new_key:
                refreshed.key_prefix_masked = mask_gateway_key(cleaned_new_key)
                refreshed.encrypted_gateway_key = _encode_bound_key(
                    tenant_id=refreshed.tenant_id,
                    workspace_id=refreshed.workspace_id,
                    credential_id=refreshed.id,
                    api_key=cleaned_new_key,
                )
            refreshed.updated_at = datetime.now(UTC)
            db_session.add(refreshed)
            db_session.commit()
            db_session.refresh(refreshed)
            return self._to_view(
                refreshed,
                workspace=workspace,
                has_configure=has_configure,
                is_workspace_writable=is_workspace_writable,
            )

    async def delete_credential(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        credential_id: uuid.UUID,
        request_id: str,
    ) -> None:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_record(
                db_session, workspace=workspace, credential_id=credential_id
            )
            runtime_owner = record.runtime_owner_id
            runtime_cred_id = record.runtime_credential_id

        db_session.close()

        ctx = self._runtime_ctx(
            workspace=workspace,
            runtime_owner_id=runtime_owner,
            request_id=request_id,
        )
        await self._runtime.delete_credential(ctx, runtime_cred_id)

        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            target = db_session.exec(
                select(RuntimeCredential).where(RuntimeCredential.id == credential_id)
            ).first()
            if target is not None:
                db_session.delete(target)
                db_session.commit()

    async def list_models_for_credential(
        self,
        db_session: Session,
        *,
        workspace: WorkspaceContext,
        credential_id: uuid.UUID,
        request_id: str,
    ) -> list[GatewayModelItem]:
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            record = self._get_visible_record(
                db_session, workspace=workspace, credential_id=credential_id
            )
            api_key = _decode_bound_key(record)

        db_session.close()

        return await self._gateway.list_models(
            api_key=api_key,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            request_id=request_id,
        )

    async def list_route_group_models(
        self,
        *,
        workspace: WorkspaceContext,
        request_id: str,
    ) -> list[GatewayModelItem]:
        groups = await self._gateway.list_route_groups(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            request_id=request_id,
        )
        return [
            GatewayModelItem(
                id=g.slug,
                owned_by=f"synapse-group:{g.strategy}",
                name=g.name,
                description=g.description,
                is_route_group=True,
                strategy=g.strategy,
                member_count=g.member_count,
            )
            for g in groups
        ]


async def ensure_workspace_route_credential(
    db_session: Session,
    *,
    runtime: AgentRuntimePort,
    workspace: WorkspaceContext,
    request_id: str,
) -> RuntimeCredential:
    """Ensure the workspace has a hidden managed RuntimeCredential for direct Gateway routes."""
    runtime_owner = workspace_owner_id(workspace.tenant_id, workspace.workspace_id)
    with WorkspaceUnitOfWork(
        session=db_session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
    ):
        existing = db_session.exec(
            select(RuntimeCredential).where(
                RuntimeCredential.scope == "workspace",
                RuntimeCredential.runtime_owner_id == runtime_owner,
                RuntimeCredential.name == WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME,
                RuntimeCredential.status == "active",
            )
        ).first()
        if existing is not None:
            return existing

    db_session.close()

    cred_id = uuid.uuid4()
    ctx = RuntimeRequestContext(
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        actor_user_id=workspace.user_id,
        runtime_owner_id=runtime_owner,
        workspace_owner_id=runtime_owner,
        request_id=request_id,
    )
    runtime_res = await runtime.create_credential(
        ctx,
        RuntimeCredentialPayload(
            name=WORKSPACE_GATEWAY_ROUTE_DISPLAY_NAME,
            api_key=runtime_credential_placeholder(cred_id),
        ),
    )

    now = datetime.now(UTC)
    record = RuntimeCredential(
        id=cred_id,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        owner_user_id=workspace.user_id,
        owner_display_name="System",
        scope="workspace",
        name=WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME,
        key_prefix_masked="gateway-route",
        encrypted_gateway_key=_encode_bound_key(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            credential_id=cred_id,
            api_key=WORKSPACE_GATEWAY_ROUTE_KEY_SENTINEL,
        ),
        runtime_owner_id=runtime_owner,
        runtime_credential_id=runtime_res.runtime_credential_id,
        status="active",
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
            return record
    except IntegrityError:
        db_session.rollback()
        try:
            await runtime.delete_credential(ctx, runtime_res.runtime_credential_id)
        except Exception:
            pass
        with WorkspaceUnitOfWork(
            session=db_session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
        ):
            existing = db_session.exec(
                select(RuntimeCredential).where(
                    RuntimeCredential.scope == "workspace",
                    RuntimeCredential.runtime_owner_id == runtime_owner,
                    RuntimeCredential.name == WORKSPACE_GATEWAY_ROUTE_CREDENTIAL_NAME,
                    RuntimeCredential.status == "active",
                )
            ).first()
            if existing is not None:
                return existing
        raise
    except Exception:
        db_session.rollback()
        try:
            await runtime.delete_credential(ctx, runtime_res.runtime_credential_id)
        except Exception:
            pass
        raise


async def push_short_lived_execution_token(
    *,
    runtime: AgentRuntimePort,
    gateway: GatewayModelClient,
    workspace: WorkspaceContext,
    runtime_owner_id: str,
    runtime_credential_id: str,
    credential_name: str,
    raw_api_key: str,
    request_id: str,
    ttl_seconds: int = 300,
) -> None:
    """Mint a workspace-scoped Gateway execution token and sync it to runtime."""
    if raw_api_key == WORKSPACE_GATEWAY_ROUTE_KEY_SENTINEL:
        issued = await gateway.issue_workspace_route_execution_token(
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            request_id=request_id,
            ttl_seconds=ttl_seconds,
        )
    else:
        issued = await gateway.issue_execution_token(
            api_key=raw_api_key,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            actor_user_id=workspace.user_id,
            request_id=request_id,
            ttl_seconds=ttl_seconds,
        )
    ctx = RuntimeRequestContext(
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        actor_user_id=workspace.user_id,
        runtime_owner_id=runtime_owner_id,
        workspace_owner_id=workspace_owner_id(
            workspace.tenant_id, workspace.workspace_id
        ),
        request_id=request_id,
    )
    await runtime.update_credential(
        ctx,
        runtime_credential_id,
        RuntimeCredentialPayload(
            name=credential_name,
            api_key=issued.execution_token,
        ),
    )


def resolve_visible_credential_in_uow(
    session: Session,
    *,
    workspace: WorkspaceContext,
    credential_id: uuid.UUID,
) -> RuntimeCredential:
    """Resolve a visible active credential inside an active WorkspaceUnitOfWork."""
    record = session.exec(
        select(RuntimeCredential).where(
            RuntimeCredential.id == credential_id,
            RuntimeCredential.status == "active",
        )
    ).first()
    if record is None or not can_read_scoped_resource(
        record.scope,
        owner_user_id=record.owner_user_id,
        actor_user_id=workspace.user_id,
    ):
        raise ResourceNotFoundError(
            "所选凭据不存在、已删除或当前账号无权访问",
            code="CREDENTIAL_NOT_FOUND",
        )
    return record


def get_actor_runtime_owner(workspace: WorkspaceContext) -> str:
    """Helper returning personal runtime_owner_id for active workspace actor."""
    return actor_owner_id(
        workspace.tenant_id, workspace.workspace_id, workspace.user_id
    )
