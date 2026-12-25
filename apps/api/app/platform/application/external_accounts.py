import uuid

from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.platform.application.external_provisioning import (
    identity_provider_key,
    lock_external_identity,
)
from app.platform.core.external_identity_contracts import ExternalIdentityError
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import (
    EnterpriseOidcIdentity,
    SocialClient,
    User,
    UserSession,
)
from app.platform.core.tenancy_models import TenantMembership


def _locked_account(session: Session, tenant_id: uuid.UUID, binding_id: uuid.UUID):
    binding = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.id == binding_id,
            ExternalObjectBinding.tenant_id == tenant_id,
            ExternalObjectBinding.object_type == "user",
        )
    ).first()
    if binding is None:
        raise ExternalIdentityError(
            "EXTERNAL_ACCOUNT_NOT_FOUND", "External account not found", status_code=404
        )
    connection = session.get(SocialClient, binding.connection_id)
    if (
        connection is None
        or connection.tenant_id != tenant_id
        or connection.protocol != "oidc"
        or not connection.issuer
    ):
        raise ExternalIdentityError(
            "CONNECTION_INVALID", "OIDC connection is unavailable", status_code=409
        )
    subject = (binding.metadata_json or {}).get("subject") or binding.external_id
    lock_external_identity(session, connection.issuer, subject)
    binding = session.exec(
        select(ExternalObjectBinding)
        .where(
            ExternalObjectBinding.id == binding_id,
            ExternalObjectBinding.tenant_id == tenant_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    return binding, connection, subject


def bind_external_account(
    session: Session, tenant_id: uuid.UUID, binding_id: uuid.UUID, user_id: uuid.UUID
) -> ExternalObjectBinding:
    binding, connection, subject = _locked_account(session, tenant_id, binding_id)
    user = session.exec(
        select(User)
        .join(TenantMembership, TenantMembership.user_id == User.id)
        .where(
            User.id == user_id,
            User.is_active,
            User.is_superuser.is_(False),
            TenantMembership.tenant_id == tenant_id,
            TenantMembership.is_active,
        )
    ).first()
    if user is None:
        raise ExternalIdentityError(
            "BINDING_TARGET_INVALID",
            "Target user is not an active tenant member",
            status_code=400,
        )
    identity = session.exec(
        select(EnterpriseOidcIdentity).where(
            EnterpriseOidcIdentity.issuer == connection.issuer,
            EnterpriseOidcIdentity.subject == subject,
        )
    ).first()
    if identity is not None and identity.user_id != user_id:
        raise ExternalIdentityError(
            "IDENTITY_CONFLICT",
            "External identity is already linked to another account",
            status_code=409,
        )
    if identity is None:
        identity = EnterpriseOidcIdentity(
            provider=identity_provider_key(connection.issuer),
            issuer=connection.issuer,
            subject=subject,
            user_id=user_id,
        )
        session.add(identity)
        session.flush()
    binding.internal_id = user_id
    binding.identity_id = identity.id
    binding.status = "linked" if binding.external_enabled else "disabled"
    binding.reason_code = None
    binding.source_managed = False
    binding.updated_at = get_datetime_utc()
    binding.metadata_json = {
        **binding.metadata_json,
        "manually_unbound": False,
        "profile_managed": False,
    }
    session.add(binding)
    session.flush()
    return binding


def unbind_external_account(
    session: Session, tenant_id: uuid.UUID, binding_id: uuid.UUID
) -> ExternalObjectBinding:
    binding, _, subject = _locked_account(session, tenant_id, binding_id)
    if binding.identity_id:
        active_sessions = session.exec(
            select(UserSession).where(
                UserSession.tenant_id == tenant_id,
                UserSession.identity_connection_id == binding.connection_id,
                UserSession.external_identity_id == binding.identity_id,
                UserSession.revoked_at.is_(None),
            )
        ).all()
        for user_session in active_sessions:
            user_session.revoked_at = get_datetime_utc()
            session.add(user_session)
    binding.internal_id = None
    binding.identity_id = None
    binding.status = "unlinked"
    binding.reason_code = "MANUALLY_UNBOUND"
    binding.updated_at = get_datetime_utc()
    binding.metadata_json = {
        **binding.metadata_json,
        "subject": subject,
        "manually_unbound": True,
    }
    session.add(binding)
    session.flush()
    return binding
