import uuid
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import Depends, HTTPException
from sqlmodel import Session

from app.api import deps as _deps
from app.core.data_permissions import build_owner_data_scope_filter_for_principal
from app.modules.access import evaluate_module_access
from app.platform.core.identity_models import User
from app.platform.core.workspace_models import WorkspaceRole, WorkspaceStatus
from app.platform.infra.file_directory import SqlFileAssetDirectory
from app.platform.infra.mail_directory import SqlTenantMailService
from app.platform.infra.mail_reply import SqlWorkspaceMailReplyService
from app.platform.infra.workspace_mail_directory import SqlWorkspaceMailDirectory
from app.platform.public_api.files import FileAssetDirectory
from app.platform.public_api.mail import (
    MailAccountSummary,
    TenantMailService,
    WorkspaceMailDirectory,
)
from app.platform.public_api.mail_reply import WorkspaceMailReplyService
from app.platform.public_api.users import UserDirectory
from app.platform.public_api.workspaces import WorkspaceDirectory
from app.platform.tenant_uow import PlatformTenantUnitOfWork
from app.platform.user_directory import SqlUserDirectory
from app.platform.workspace_directory import SqlWorkspaceDirectory
from app.platform.workspace_uow import (
    WorkspaceUnitOfWork,
    register_workspace_scoped_model,
)


@dataclass(frozen=True)
class Principal:
    """Stable request identity exposed to business module routes."""

    id: uuid.UUID
    is_superuser: bool


@dataclass(frozen=True)
class TenantContext:
    """Stable tenant selection exposed to business module routes."""

    tenant_id: uuid.UUID
    tenant_code: str
    user_id: uuid.UUID


@dataclass(frozen=True)
class WorkspaceContext:
    """Stable workspace selection exposed to business module routes."""

    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    workspace_slug: str
    workspace_status: WorkspaceStatus
    user_id: uuid.UUID
    workspace_role: WorkspaceRole


def get_current_principal(current_user: _deps.CurrentUser) -> Principal:
    return Principal(id=current_user.id, is_superuser=current_user.is_superuser)


def get_current_tenant_context(tenant_context: _deps.CurrentTenant) -> TenantContext:
    return TenantContext(
        tenant_id=tenant_context.tenant_id,
        tenant_code=tenant_context.tenant_code,
        user_id=tenant_context.user_id,
    )


def get_current_workspace_context(
    workspace_context: _deps.CurrentWorkspace,
) -> WorkspaceContext:
    return WorkspaceContext(
        tenant_id=workspace_context.tenant_id,
        workspace_id=workspace_context.workspace_id,
        workspace_slug=workspace_context.workspace_slug,
        workspace_status=workspace_context.workspace_status,
        user_id=workspace_context.user_id,
        workspace_role=workspace_context.workspace_role,
    )


CurrentPrincipal = Annotated[Principal, Depends(get_current_principal)]
CurrentTenant = Annotated[TenantContext, Depends(get_current_tenant_context)]
CurrentWorkspace = Annotated[WorkspaceContext, Depends(get_current_workspace_context)]
SessionDep = _deps.SessionDep


def require_workspace_write(workspace_context: WorkspaceContext) -> WorkspaceContext:
    _deps.require_workspace_write(
        _deps.WorkspaceContext(
            tenant_id=workspace_context.tenant_id,
            workspace_id=workspace_context.workspace_id,
            workspace_slug=workspace_context.workspace_slug,
            workspace_status=workspace_context.workspace_status,
            user_id=workspace_context.user_id,
            workspace_role=workspace_context.workspace_role,
        )
    )
    return workspace_context


def get_file_asset_directory(session: SessionDep) -> FileAssetDirectory:
    return SqlFileAssetDirectory(session)


FileAssetDirectoryDep = Annotated[FileAssetDirectory, Depends(get_file_asset_directory)]


def get_user_directory(session: SessionDep) -> UserDirectory:
    return SqlUserDirectory(session)


UserDirectoryDep = Annotated[UserDirectory, Depends(get_user_directory)]


def get_workspace_directory(session: SessionDep) -> WorkspaceDirectory:
    return SqlWorkspaceDirectory(session)


WorkspaceDirectoryDep = Annotated[WorkspaceDirectory, Depends(get_workspace_directory)]


def get_tenant_mail_service(session: SessionDep) -> TenantMailService:
    return SqlTenantMailService(session)


TenantMailServiceDep = Annotated[TenantMailService, Depends(get_tenant_mail_service)]


def create_workspace_mail_directory(session: Session) -> WorkspaceMailDirectory:
    return SqlWorkspaceMailDirectory(session)


def create_workspace_mail_reply_service(session: Session) -> WorkspaceMailReplyService:
    return SqlWorkspaceMailReplyService(session)


def workspace_mail_subscriber_scope(
    session: Session, tenant_id: uuid.UUID
) -> PlatformTenantUnitOfWork:
    return PlatformTenantUnitOfWork(session, tenant_id)


def create_tenant_mail_service() -> TenantMailService:
    return SqlTenantMailService()


def build_owner_data_scope_filter(
    *,
    session: SessionDep,
    current_principal: Principal,
    tenant_id: uuid.UUID,
    owner_id_column: Any,
) -> Any:
    return build_owner_data_scope_filter_for_principal(
        session=session,
        principal_id=current_principal.id,
        is_superuser=current_principal.is_superuser,
        tenant_id=tenant_id,
        owner_id_column=owner_id_column,
    )


def normalize_pagination(
    *, page: int, page_size: int, max_page_size: int = 100
) -> tuple[int, int]:
    return _deps.normalize_pagination(
        page=page,
        page_size=page_size,
        max_page_size=max_page_size,
    )


def require_module_access(module_code: str, permission_code: str):
    return _deps.require_module_access(module_code, permission_code)


def list_active_workspace_ids(
    session: Session, *, tenant_id: uuid.UUID
) -> list[uuid.UUID]:
    """Return active workspace IDs in a tenant without importing platform internals."""
    return SqlWorkspaceDirectory(session).list_active_workspace_ids(tenant_id=tenant_id)


def workspace_actor_has_module_access(
    session: Session,
    *,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    module_code: str,
    permission_code: str,
    write: bool = False,
) -> bool:
    user = session.get(User, user_id)
    if user is None or not user.is_active:
        return False
    try:
        context = _deps.resolve_workspace_context(
            session, tenant_id, workspace_id, user_id
        )
        if write:
            _deps.require_workspace_write(context)
    except HTTPException as exc:
        if exc.status_code in {403, 404, 409}:
            return False
        raise
    return evaluate_module_access(
        session=session, tenant_id=tenant_id, module_code=module_code
    ).allowed and _deps.user_has_permission(
        session=session,
        current_user=user,
        tenant_id=tenant_id,
        permission_code=permission_code,
    )


__all__ = [
    "CurrentTenant",
    "CurrentWorkspace",
    "CurrentPrincipal",
    "SessionDep",
    "FileAssetDirectoryDep",
    "MailAccountSummary",
    "TenantMailService",
    "TenantMailServiceDep",
    "UserDirectoryDep",
    "WorkspaceDirectory",
    "WorkspaceDirectoryDep",
    "list_active_workspace_ids",
    "Principal",
    "TenantContext",
    "WorkspaceContext",
    "WorkspaceUnitOfWork",
    "build_owner_data_scope_filter",
    "create_tenant_mail_service",
    "normalize_pagination",
    "require_module_access",
    "require_workspace_write",
    "register_workspace_scoped_model",
    "workspace_actor_has_module_access",
]
