import hashlib
import secrets
from dataclasses import dataclass
from functools import lru_cache

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import text
from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.core.security import get_password_hash
from app.core.tenancy import get_active_tenant_membership
from app.platform.core.authorization_models import Role, UserRole
from app.platform.core.external_identity_contracts import (
    PERSON_PROFILE_FIELDS,
    ExternalIdentityError,
    ExternalPerson,
)
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import (
    EnterpriseOidcIdentity,
    SocialClient,
    User,
    UserSession,
)
from app.platform.core.tenancy_models import Tenant, TenantMembership


@dataclass(frozen=True)
class ProvisionResult:
    user: User | None
    identity: EnterpriseOidcIdentity | None
    binding: ExternalObjectBinding | None
    created: bool


def identity_provider_key(issuer: str) -> str:
    return f"oidc:{hashlib.sha256(issuer.encode()).hexdigest()}"


@lru_cache(maxsize=1)
def _disabled_password_hash() -> str:
    return get_password_hash(secrets.token_urlsafe(48))


def lock_external_identity(session: Session, issuer: str, subject: str) -> None:
    if session.get_bind().dialect.name == "postgresql":
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_name, 0))"),
            {"lock_name": f"oidc:{issuer}:{subject}"},
        )


def record_person_conflict(
    session: Session, connection: SocialClient, person: ExternalPerson, code: str
) -> None:
    binding = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.connection_id == connection.id,
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.external_id == person.external_id,
        )
    ).first()
    if binding is not None and binding.internal_id is not None:
        return
    _update_binding(
        session,
        connection,
        person,
        binding,
        None,
        None,
        status="conflict",
        reason_code=code,
    )
    session.flush()


def _validate_person_input(
    connection: SocialClient, person: ExternalPerson, *, login: bool
) -> str:
    if connection.protocol != "oidc" or not connection.issuer:
        raise ExternalIdentityError(
            "CONNECTION_INVALID", "OIDC connection is unavailable"
        )
    if login and (not connection.is_active or not connection.login_enabled):
        raise ExternalIdentityError(
            "CONNECTION_DISABLED", "OIDC login is unavailable", status_code=403
        )
    if not person.subject or not person.external_id:
        raise ExternalIdentityError(
            "IDENTITY_INVALID", "External identity is incomplete", status_code=403
        )
    if not person.email or not person.email.strip():
        raise ExternalIdentityError(
            "EMAIL_REQUIRED", "External identity has no email", status_code=403
        )
    try:
        email = validate_email(
            person.email, check_deliverability=False
        ).normalized.lower()
    except EmailNotValidError:
        raise ExternalIdentityError(
            "EMAIL_INVALID", "External identity email is invalid", status_code=403
        ) from None
    if connection.required_source and (
        (person.source or "").strip().casefold()
        != connection.required_source.strip().casefold()
    ):
        raise ExternalIdentityError(
            "SOURCE_NOT_ALLOWED",
            "External identity source is not allowed",
            status_code=403,
        )
    if login and not person.enabled:
        raise ExternalIdentityError(
            "IDENTITY_DISABLED", "External identity is disabled", status_code=403
        )
    return email


def _resolve_or_create_identity(
    session: Session,
    connection: SocialClient,
    person: ExternalPerson,
    email: str,
    *,
    allow_create: bool,
) -> tuple[
    User | None,
    EnterpriseOidcIdentity | None,
    ExternalObjectBinding | None,
    bool,
]:
    issuer = connection.issuer or ""
    identity = session.exec(
        select(EnterpriseOidcIdentity).where(
            EnterpriseOidcIdentity.issuer == issuer,
            EnterpriseOidcIdentity.subject == person.subject,
        )
    ).first()
    binding = session.exec(
        select(ExternalObjectBinding).where(
            ExternalObjectBinding.connection_id == connection.id,
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.external_id == person.external_id,
        )
    ).first()
    user = session.get(User, identity.user_id) if identity else None
    if (
        binding
        and binding.identity_id
        and identity
        and binding.identity_id != identity.id
    ):
        raise ExternalIdentityError(
            "IDENTITY_CONFLICT", "External identity is already bound", status_code=409
        )
    if binding and binding.reason_code == "MANUALLY_UNBOUND":
        raise ExternalIdentityError(
            "IDENTITY_UNLINKED",
            "External identity requires administrator binding",
            status_code=403,
        )
    if binding and binding.internal_id and user and binding.internal_id != user.id:
        raise ExternalIdentityError(
            "IDENTITY_CONFLICT", "External identity is already bound", status_code=409
        )
    if user is None and binding and binding.internal_id:
        raise ExternalIdentityError(
            "IDENTITY_CONFLICT",
            "External account binding requires administrator review",
            status_code=409,
        )
    if user is None and not allow_create:
        result_binding = _update_binding(
            session,
            connection,
            person,
            binding,
            None,
            None,
            status="unlinked",
            reason_code="USER_NOT_PROVISIONED",
        )
        session.flush()
        return None, None, result_binding, False

    created = False
    if user is None:
        existing_email = session.exec(select(User).where(User.email == email)).first()
        if existing_email:
            raise ExternalIdentityError(
                "EMAIL_CONFLICT",
                "Email belongs to a different account; explicit administrator binding is required",
                status_code=409,
            )
        user = User(
            email=email,
            full_name=(person.display_name or person.username or email).strip()[:255],
            hashed_password=_disabled_password_hash(),
            password_login_enabled=False,
            is_active=True,
            is_superuser=False,
        )
        session.add(user)
        session.flush()
        identity = EnterpriseOidcIdentity(
            provider=identity_provider_key(issuer),
            issuer=issuer,
            subject=person.subject,
            user_id=user.id,
        )
        session.add(identity)
        session.flush()
        created = True

    if user is None or identity is None:
        raise ExternalIdentityError(
            "IDENTITY_CONFLICT", "External identity cannot be resolved", status_code=409
        )
    return user, identity, binding, created


def _ensure_tenant_membership(
    session: Session,
    connection: SocialClient,
    user: User,
    person: ExternalPerson,
    *,
    allow_create: bool,
    login: bool,
) -> tuple[TenantMembership, bool]:
    membership = session.exec(
        select(TenantMembership).where(
            TenantMembership.user_id == user.id,
            TenantMembership.tenant_id == connection.tenant_id,
        )
    ).first()
    membership_created = membership is None
    if membership is None:
        if not allow_create:
            raise ExternalIdentityError(
                "TENANT_MEMBERSHIP_REQUIRED",
                "User is not a member of this tenant",
                status_code=403,
            )
        membership = TenantMembership(
            user_id=user.id,
            tenant_id=connection.tenant_id,
            is_active=person.enabled,
            is_default=False,
        )
        session.add(membership)
        normal_role = session.exec(
            select(Role).where(
                Role.tenant_id == connection.tenant_id,
                Role.code == "user",
                Role.is_active,
            )
        ).first()
        if normal_role is None:
            raise ExternalIdentityError(
                "DEFAULT_ROLE_UNAVAILABLE",
                "Tenant default user role is unavailable",
                status_code=503,
            )
        session.add(
            UserRole(
                user_id=user.id, role_id=normal_role.id, tenant_id=connection.tenant_id
            )
        )
    if login:
        if not user.is_active or not membership or not membership.is_active:
            raise ExternalIdentityError(
                "ACCOUNT_DISABLED", "Account is unavailable", status_code=403
            )
        if (
            get_active_tenant_membership(
                session=session, user_id=user.id, tenant_id=connection.tenant_id
            )
            is None
        ):
            raise ExternalIdentityError(
                "TENANT_DISABLED", "Tenant is unavailable", status_code=403
            )
    return membership, membership_created


def _sync_managed_profile(
    session: Session, user: User, person: ExternalPerson, email: str
) -> None:
    if user.email != email:
        conflict = session.exec(
            select(User.id).where(User.email == email, User.id != user.id)
        ).first()
        if conflict:
            raise ExternalIdentityError(
                "EMAIL_CONFLICT",
                "Email belongs to a different account",
                status_code=409,
            )
    user.email = email
    user.full_name = (person.display_name or person.username or email).strip()[:255]
    if person.mobile is not None:
        mobile = person.mobile.strip() or None
        if mobile and len(mobile) > 32:
            raise ExternalIdentityError(
                "MOBILE_INVALID", "Mobile exceeds 32 characters"
            )
        if (
            mobile
            and session.exec(
                select(User.id).where(User.mobile == mobile, User.id != user.id)
            ).first()
        ):
            raise ExternalIdentityError(
                "MOBILE_CONFLICT",
                "Mobile belongs to a different account",
                status_code=409,
            )
        user.mobile = mobile
    session.add(user)


def _revoke_source_sessions(
    session: Session, connection: SocialClient, identity: EnterpriseOidcIdentity
) -> None:
    source_sessions = session.exec(
        select(UserSession).where(
            UserSession.tenant_id == connection.tenant_id,
            UserSession.identity_connection_id == connection.id,
            UserSession.external_identity_id == identity.id,
            UserSession.revoked_at.is_(None),
        )
    ).all()
    for user_session in source_sessions:
        user_session.revoked_at = get_datetime_utc()
        session.add(user_session)


def provision_person(
    session: Session,
    connection: SocialClient,
    person: ExternalPerson,
    *,
    allow_create: bool,
    login: bool = False,
) -> ProvisionResult:
    email = _validate_person_input(connection, person, login=login)
    tenant = session.get(Tenant, connection.tenant_id)
    if tenant is None or not tenant.is_active:
        raise ExternalIdentityError(
            "TENANT_DISABLED", "Tenant is unavailable", status_code=403
        )

    lock_external_identity(session, connection.issuer or "", person.subject)

    user, identity, binding, created = _resolve_or_create_identity(
        session, connection, person, email, allow_create=allow_create
    )
    if user is None or identity is None:
        return ProvisionResult(None, None, binding, False)

    _membership, membership_created = _ensure_tenant_membership(
        session, connection, user, person, allow_create=allow_create, login=login
    )
    profile_managed = created or bool(
        binding and binding.metadata_json.get("profile_managed")
    )
    if profile_managed:
        _sync_managed_profile(session, user, person, email)

    updated_binding = _update_binding(
        session,
        connection,
        person,
        binding,
        user,
        identity,
        status="linked" if person.enabled else "disabled",
    )
    updated_binding.metadata_json = {
        **updated_binding.metadata_json,
        "membership_managed": membership_created
        or bool(updated_binding.metadata_json.get("membership_managed")),
        "profile_managed": profile_managed,
    }
    session.add(updated_binding)
    identity.last_login_at = get_datetime_utc() if login else identity.last_login_at
    identity.updated_at = get_datetime_utc()
    session.add(identity)
    if not person.enabled:
        _revoke_source_sessions(session, connection, identity)
    session.flush()
    return ProvisionResult(user, identity, updated_binding, created)


def _update_binding(
    session: Session,
    connection: SocialClient,
    person: ExternalPerson,
    binding: ExternalObjectBinding | None,
    user: User | None,
    identity: EnterpriseOidcIdentity | None,
    *,
    status: str,
    reason_code: str | None = None,
) -> ExternalObjectBinding:
    if binding is None:
        binding = ExternalObjectBinding(
            tenant_id=connection.tenant_id,
            connection_id=connection.id,
            object_type="user",
            external_id=person.external_id,
        )
    binding.internal_id = user.id if user else binding.internal_id
    binding.identity_id = identity.id if identity else binding.identity_id
    binding.user_no = person.user_no
    binding.external_username = person.username
    binding.email = person.email
    binding.display_name = person.display_name
    binding.external_enabled = person.enabled
    binding.status = status
    binding.reason_code = reason_code
    profile = {
        key: value
        for key, value in person.source_profile.items()
        if key in PERSON_PROFILE_FIELDS and isinstance(value, str)
    }
    binding.metadata_json = {
        **(binding.metadata_json or {}),
        "subject": person.subject,
        "source_profile": {
            **(binding.metadata_json or {}).get("source_profile", {}),
            **profile,
        },
    }
    binding.last_seen_at = get_datetime_utc()
    binding.updated_at = get_datetime_utc()
    session.add(binding)
    return binding
