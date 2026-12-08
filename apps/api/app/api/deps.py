import uuid
from collections.abc import Generator
from dataclasses import dataclass
from typing import Annotated

import jwt
from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jwt.exceptions import InvalidTokenError
from pydantic import ValidationError
from sqlmodel import Session, select

from app.core import security
from app.core.clock import get_datetime_utc
from app.core.config import settings
from app.core.database import engine
from app.core.tenancy import (
    DEFAULT_TENANT_ID,
    TenantContext,
    get_active_tenant_membership,
    get_default_tenant,
)
from app.models import TokenPayload
from app.modules.access import evaluate_module_access
from app.platform.core.authorization_models import Menu, Role, RoleMenu, UserRole
from app.platform.core.identity_models import User, UserSession
from app.platform.core.tenancy_models import TenantMembership
from app.platform.core.workspace_models import (
    Workspace,
    WorkspaceMembership,
    WorkspaceMembershipStatus,
    WorkspaceRole,
    WorkspaceStatus,
)
from app.platform.tenant_uow import activate_platform_tenant_scope

reusable_oauth2 = OAuth2PasswordBearer(
    tokenUrl=f"{settings.API_V1_STR}/login/access-token"
)
optional_oauth2 = OAuth2PasswordBearer(
    tokenUrl=f"{settings.API_V1_STR}/login/access-token",
    auto_error=False,
)

UNAUTHORIZED_HEADERS = {"WWW-Authenticate": "Bearer"}


@dataclass(frozen=True)
class WorkspaceContext:
    tenant_id: uuid.UUID
    workspace_id: uuid.UUID
    workspace_slug: str
    workspace_status: WorkspaceStatus
    user_id: uuid.UUID
    workspace_role: WorkspaceRole


def get_db() -> Generator[Session]:
    with Session(engine) as session:
        yield session


SessionDep = Annotated[Session, Depends(get_db)]
TokenDep = Annotated[str, Depends(reusable_oauth2)]
OptionalTokenDep = Annotated[str | None, Depends(optional_oauth2)]


def get_token_payload(token: TokenDep) -> TokenPayload:
    try:
        payload = jwt.decode(
            token, settings.SECRET_KEY, algorithms=[security.ALGORITHM]
        )
        return TokenPayload(**payload)
    except InvalidTokenError, ValidationError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers=UNAUTHORIZED_HEADERS,
        )


CurrentTokenPayload = Annotated[TokenPayload, Depends(get_token_payload)]


def get_current_user(session: SessionDep, token_data: CurrentTokenPayload) -> User:
    return get_user_from_token_payload(session=session, token_data=token_data)


def get_user_from_token_payload(*, session: Session, token_data: TokenPayload) -> User:
    if not token_data.sub or not token_data.jti or token_data.tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers=UNAUTHORIZED_HEADERS,
        )
    activate_platform_tenant_scope(session, token_data.tenant_id)
    user = session.get(User, token_data.sub)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Inactive user")

    now = get_datetime_utc()
    user_session = session.exec(
        select(UserSession).where(
            UserSession.user_id == user.id,
            UserSession.token_jti == token_data.jti,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    ).first()
    if not user_session:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers=UNAUTHORIZED_HEADERS,
        )
    if token_data.tenant_id != user_session.tenant_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant context is invalid",
        )

    user_session.last_active_at = now
    session.add(user_session)
    session.commit()
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def get_current_tenant_context(
    session: SessionDep,
    current_user: CurrentUser,
    token_data: CurrentTokenPayload,
) -> TenantContext:
    if not token_data.jti:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers=UNAUTHORIZED_HEADERS,
        )
    user_session = session.exec(
        select(UserSession).where(
            UserSession.user_id == current_user.id,
            UserSession.token_jti == token_data.jti,
            UserSession.revoked_at.is_(None),
        )
    ).first()
    if user_session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers=UNAUTHORIZED_HEADERS,
        )
    tenant_id = token_data.tenant_id
    if tenant_id != user_session.tenant_id:
        raise HTTPException(status_code=403, detail="Tenant context is invalid")
    membership = get_active_tenant_membership(
        session=session,
        user_id=current_user.id,
        tenant_id=tenant_id,
    )
    if membership is None:
        raw_membership = session.exec(
            select(TenantMembership).where(
                TenantMembership.user_id == current_user.id,
                TenantMembership.tenant_id == tenant_id,
            )
        ).first()
        if raw_membership is None or not raw_membership.is_active:
            raise HTTPException(
                status_code=403,
                detail="Tenant membership is inactive",
            )
        raise HTTPException(status_code=403, detail="Tenant context is invalid")
    _, tenant = membership
    activate_platform_tenant_scope(session, tenant.id)
    return TenantContext(
        tenant_id=tenant.id,
        tenant_code=tenant.code,
        user_id=current_user.id,
    )


CurrentTenant = Annotated[TenantContext, Depends(get_current_tenant_context)]


def get_current_workspace_context(
    request: Request,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    x_workspace_id: Annotated[str | None, Header(alias="X-Workspace-ID")] = None,
) -> WorkspaceContext:
    raw_header = (x_workspace_id or "").strip()
    if not raw_header:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Workspace context is required",
        )
    try:
        workspace_uuid = uuid.UUID(raw_header)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found",
        )

    path_workspace_id = request.path_params.get("workspace_id")
    if path_workspace_id is not None:
        try:
            path_uuid = uuid.UUID(str(path_workspace_id))
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Workspace context does not match request path",
            )
        if path_uuid != workspace_uuid:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Workspace context does not match request path",
            )

    return resolve_workspace_context(
        session, tenant_context.tenant_id, workspace_uuid, current_user.id
    )


def resolve_workspace_context(
    session: Session,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
) -> WorkspaceContext:
    active_tenant_membership = get_active_tenant_membership(
        session=session,
        user_id=user_id,
        tenant_id=tenant_id,
    )
    if active_tenant_membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tenant membership is inactive",
        )

    activate_platform_tenant_scope(session, tenant_id)
    workspace = session.exec(
        select(Workspace).where(
            Workspace.id == workspace_id,
            Workspace.tenant_id == tenant_id,
        )
    ).first()
    if workspace is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Workspace not found",
        )

    workspace_membership = session.exec(
        select(WorkspaceMembership).where(
            WorkspaceMembership.workspace_id == workspace.id,
            WorkspaceMembership.tenant_id == tenant_id,
            WorkspaceMembership.user_id == user_id,
        )
    ).first()
    if (
        workspace_membership is None
        or workspace_membership.status != WorkspaceMembershipStatus.ACTIVE
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Current user does not have active access to this workspace",
        )

    return WorkspaceContext(
        tenant_id=tenant_id,
        workspace_id=workspace.id,
        workspace_slug=workspace.slug,
        workspace_status=workspace.status,
        user_id=user_id,
        workspace_role=workspace_membership.role,
    )


CurrentWorkspace = Annotated[WorkspaceContext, Depends(get_current_workspace_context)]


def require_workspace_write(workspace_context: WorkspaceContext) -> WorkspaceContext:
    if workspace_context.workspace_status != WorkspaceStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Workspace is archived",
        )
    if workspace_context.workspace_role not in {
        WorkspaceRole.OWNER,
        WorkspaceRole.ADMIN,
        WorkspaceRole.MEMBER,
    }:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="The user doesn't have enough privileges",
        )
    return workspace_context


def get_public_tenant_id(session: SessionDep, token: OptionalTokenDep) -> uuid.UUID:
    if token is None:
        tenant = get_default_tenant(session)
        tenant_id = tenant.id if tenant is not None else DEFAULT_TENANT_ID
        activate_platform_tenant_scope(session, tenant_id)
        return tenant_id
    try:
        token_data = TokenPayload(
            **jwt.decode(token, settings.SECRET_KEY, algorithms=[security.ALGORITHM])
        )
    except InvalidTokenError, ValidationError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers=UNAUTHORIZED_HEADERS,
        )
    current_user = get_user_from_token_payload(
        session=session,
        token_data=token_data,
    )
    return get_current_tenant_context(
        session=session,
        current_user=current_user,
        token_data=token_data,
    ).tenant_id


PublicTenantId = Annotated[uuid.UUID, Depends(get_public_tenant_id)]


def get_optional_tenant_id(
    session: SessionDep, token: OptionalTokenDep
) -> uuid.UUID | None:
    return get_public_tenant_id(session=session, token=token)


OptionalTenantId = Annotated[uuid.UUID | None, Depends(get_optional_tenant_id)]


def get_optional_current_user(
    session: SessionDep, token: OptionalTokenDep
) -> User | None:
    if not token:
        return None
    try:
        token_data = TokenPayload(
            **jwt.decode(token, settings.SECRET_KEY, algorithms=[security.ALGORITHM])
        )
    except InvalidTokenError, ValidationError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers=UNAUTHORIZED_HEADERS,
        )
    return get_user_from_token_payload(session=session, token_data=token_data)


OptionalCurrentUser = Annotated[User | None, Depends(get_optional_current_user)]


def normalize_pagination(
    *, page: int, page_size: int, max_page_size: int = 100
) -> tuple[int, int]:
    if page < 1:
        raise HTTPException(status_code=422, detail="page must be greater than 0")
    if page_size < 1:
        raise HTTPException(status_code=422, detail="page_size must be greater than 0")
    return page, min(page_size, max_page_size)


def get_current_active_superuser(current_user: CurrentUser) -> User:
    if not current_user.is_superuser:
        raise HTTPException(
            status_code=403, detail="The user doesn't have enough privileges"
        )
    return current_user


def user_has_permission(
    *,
    session: Session,
    current_user: User,
    tenant_id: uuid.UUID,
    permission_code: str,
) -> bool:
    if current_user.is_superuser:
        return True

    statement = (
        select(Menu)
        .join(RoleMenu, RoleMenu.menu_id == Menu.id)
        .join(Role, Role.id == RoleMenu.role_id)
        .join(UserRole, UserRole.role_id == RoleMenu.role_id)
        .where(
            UserRole.user_id == current_user.id,
            UserRole.tenant_id == tenant_id,
            Role.tenant_id == tenant_id,
            Menu.permission_code == permission_code,
            Menu.is_active,
            Role.is_active,
        )
    )
    return session.exec(statement).first() is not None


def require_permission(permission_code: str):
    def dependency(
        session: SessionDep,
        current_user: CurrentUser,
        tenant_context: CurrentTenant,
    ) -> User:
        if user_has_permission(
            session=session,
            current_user=current_user,
            tenant_id=tenant_context.tenant_id,
            permission_code=permission_code,
        ):
            return current_user

        raise HTTPException(
            status_code=403, detail="The user doesn't have enough privileges"
        )

    return dependency


MODULE_ACCESS_ERRORS = {
    "MODULE_NOT_INSTALLED": (404, "Module is not installed"),
    "MODULE_UNAVAILABLE": (503, "Module is unavailable"),
    "TENANT_MODULE_ENTITLEMENT_REQUIRED": (403, "Tenant module entitlement is required"),
    "TENANT_MODULE_DISABLED": (403, "Tenant module is disabled"),
}


def require_module_access(module_code: str, permission_code: str):
    """Apply module availability and tenant entitlement before RBAC."""

    def dependency(
        session: SessionDep,
        current_user: CurrentUser,
        tenant_context: CurrentTenant,
    ) -> User:
        decision = evaluate_module_access(
            session=session,
            tenant_id=tenant_context.tenant_id,
            module_code=module_code,
        )
        if not decision.allowed:
            status_code, detail = MODULE_ACCESS_ERRORS[
                decision.error_code or "MODULE_UNAVAILABLE"
            ]
            raise HTTPException(status_code=status_code, detail=detail)
        if user_has_permission(
            session=session,
            current_user=current_user,
            tenant_id=tenant_context.tenant_id,
            permission_code=permission_code,
        ):
            return current_user
        raise HTTPException(
            status_code=403, detail="The user doesn't have enough privileges"
        )

    return dependency
