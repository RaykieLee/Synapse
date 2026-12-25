import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, or_
from sqlmodel import Session, select

from app.api.deps import (
    CurrentTenant,
    CurrentUser,
    SessionDep,
    normalize_pagination,
    require_permission,
)
from app.core.security import verify_password
from app.platform.application import external_accounts
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import (
    EnterpriseOidcIdentity,
    SocialClient,
    User,
)
from app.platform.core.identity_schemas import (
    ExternalAccountBindRequest,
    ExternalAccountProjection,
    ExternalAccountsPage,
)

router = APIRouter(tags=["social"])

_ACCOUNT_STATUS_ALIASES = {
    "bound": "linked",
    "unbound": "unlinked",
}


@router.get(
    "/social/external-accounts",
    dependencies=[Depends(require_permission("system:social-user:list"))],
    response_model=ExternalAccountsPage,
)
def read_external_accounts(
    session: SessionDep,
    tenant_context: CurrentTenant,
    page: int = 1,
    page_size: int = 20,
    connection_id: uuid.UUID | None = None,
    keyword: str | None = None,
    status: str | None = None,
) -> ExternalAccountsPage:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    conditions = [
        ExternalObjectBinding.tenant_id == tenant_context.tenant_id,
        ExternalObjectBinding.object_type == "user",
    ]
    if connection_id:
        conditions.append(ExternalObjectBinding.connection_id == connection_id)
    if status:
        normalized_status = _ACCOUNT_STATUS_ALIASES.get(status, status)
        conditions.append(ExternalObjectBinding.status == normalized_status)
    if keyword:
        pattern = f"%{keyword}%"
        conditions.append(
            or_(
                ExternalObjectBinding.external_username.ilike(pattern),
                ExternalObjectBinding.email.ilike(pattern),
                ExternalObjectBinding.display_name.ilike(pattern),
                ExternalObjectBinding.user_no.ilike(pattern),
                ExternalObjectBinding.external_id.ilike(pattern),
            )
        )
    base = (
        select(ExternalObjectBinding)
        .join(SocialClient, SocialClient.id == ExternalObjectBinding.connection_id)
        .where(*conditions)
    )
    total = session.exec(select(func.count()).select_from(base.subquery())).one()
    bindings = session.exec(
        base.order_by(ExternalObjectBinding.updated_at.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    clients = (
        {
            item.id: item
            for item in session.exec(
                select(SocialClient).where(
                    SocialClient.id.in_({binding.connection_id for binding in bindings})
                )
            ).all()
        }
        if bindings
        else {}
    )
    identities = (
        {
            identity.id: identity
            for identity in session.exec(
                select(EnterpriseOidcIdentity).where(
                    EnterpriseOidcIdentity.id.in_(
                        [
                            binding.identity_id
                            for binding in bindings
                            if binding.identity_id
                        ]
                    ),
                )
            ).all()
        }
        if bindings
        else {}
    )
    users = (
        {
            user.id: user
            for user in session.exec(
                select(User).where(
                    User.id.in_(
                        [
                            binding.internal_id
                            for binding in bindings
                            if binding.internal_id
                        ]
                    ),
                )
            ).all()
        }
        if bindings
        else {}
    )
    return ExternalAccountsPage(
        items=[
            ExternalAccountProjection(
                id=binding.id,
                connection_id=binding.connection_id,
                connection_name=clients[binding.connection_id].name,
                object_type=binding.object_type,
                external_id=binding.external_id,
                internal_id=binding.internal_id,
                identity_id=binding.identity_id,
                user_no=binding.user_no,
                external_username=binding.external_username,
                email=binding.email,
                display_name=binding.display_name,
                external_enabled=binding.external_enabled,
                status=binding.status,
                reason_code=binding.reason_code,
                last_seen_at=binding.last_seen_at,
                last_login_at=identities[binding.identity_id].last_login_at
                if binding.identity_id in identities
                else None,
                local_user_name=users[binding.internal_id].full_name
                if binding.internal_id in users
                else None,
                local_user_email=users[binding.internal_id].email
                if binding.internal_id in users
                else None,
            )
            for binding in bindings
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


def _write_binding_audit(
    session: Session,
    *,
    current_user: User,
    tenant_id: uuid.UUID,
    action: str,
    binding_id: uuid.UUID,
) -> None:
    from app.platform.infra.audit_models import OperationLog

    session.add(
        OperationLog(
            tenant_id=tenant_id,
            user_id=current_user.id,
            email=current_user.email,
            module="identity",
            action=action,
            method="POST",
            path=f"/social/external-accounts/{binding_id}/{action}",
            status_code=200,
            duration_ms=0,
            request_summary=str(binding_id),
        )
    )


@router.post(
    "/social/external-accounts/{binding_id}/bind",
    dependencies=[Depends(require_permission("system:social-user:bind"))],
    response_model=ExternalAccountProjection,
)
def bind_external_account(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    current_user: CurrentUser,
    binding_id: uuid.UUID,
    body: ExternalAccountBindRequest,
) -> ExternalAccountProjection:
    if body.current_password:
        valid, _ = verify_password(body.current_password, current_user.hashed_password)
        if not valid:
            raise HTTPException(status_code=400, detail="Incorrect password")
    binding = external_accounts.bind_external_account(
        session, tenant_context.tenant_id, binding_id, body.user_id
    )
    _write_binding_audit(
        session,
        current_user=current_user,
        tenant_id=tenant_context.tenant_id,
        action="external-account-bind",
        binding_id=binding.id,
    )
    session.commit()
    return _binding_projection(session, binding)


@router.post(
    "/social/external-accounts/{binding_id}/unbind",
    dependencies=[Depends(require_permission("system:social-user:bind"))],
    response_model=ExternalAccountProjection,
)
def unbind_external_account(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    current_user: CurrentUser,
    binding_id: uuid.UUID,
) -> ExternalAccountProjection:
    binding = external_accounts.unbind_external_account(
        session, tenant_context.tenant_id, binding_id
    )
    _write_binding_audit(
        session,
        current_user=current_user,
        tenant_id=tenant_context.tenant_id,
        action="external-account-unbind",
        binding_id=binding.id,
    )
    session.commit()
    return _binding_projection(session, binding)


def _binding_projection(
    session: Session, binding: ExternalObjectBinding
) -> ExternalAccountProjection:
    connection = session.get(SocialClient, binding.connection_id)
    if connection is None:
        raise HTTPException(status_code=404, detail="OIDC connection not found")
    identity = (
        session.get(EnterpriseOidcIdentity, binding.identity_id)
        if binding.identity_id
        else None
    )
    user = session.get(User, binding.internal_id) if binding.internal_id else None
    return ExternalAccountProjection(
        id=binding.id,
        connection_id=binding.connection_id,
        connection_name=connection.name,
        object_type=binding.object_type,
        external_id=binding.external_id,
        internal_id=binding.internal_id,
        identity_id=binding.identity_id,
        user_no=binding.user_no,
        external_username=binding.external_username,
        email=binding.email,
        display_name=binding.display_name,
        external_enabled=binding.external_enabled,
        status=binding.status,
        reason_code=binding.reason_code,
        last_seen_at=binding.last_seen_at,
        last_login_at=identity.last_login_at if identity else None,
        local_user_name=user.full_name if user else None,
        local_user_email=user.email if user else None,
    )
