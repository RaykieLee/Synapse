import hashlib
import secrets
import uuid
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlencode, urlsplit

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import text, update
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from app.api.deps import SessionDep
from app.core import security
from app.core.clock import get_datetime_utc
from app.core.config import settings
from app.core.tenancy import get_active_tenant_membership
from app.models import Token
from app.platform.application.external_provisioning import (
    lock_external_identity,
    provision_person,
    record_person_conflict,
)
from app.platform.core.external_identity_contracts import (
    ExternalIdentityError,
    ExternalPerson,
)
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import (
    EnterpriseOidcAuthorizationState,
    EnterpriseOidcIdentity,
    EnterpriseOidcLoginTicket,
    SocialClient,
    User,
    UserSession,
)
from app.platform.core.identity_schemas import (
    OIDCConnectionDiscovery,
    OIDCExchangeRequest,
)
from app.platform.core.tenancy_models import Tenant, TenantMembership
from app.platform.infra import external_accounts_router
from app.platform.infra.audit import create_login_log
from app.platform.infra.legacy_oidc_handlers import (
    legacy_complete_enterprise_oidc_login,
    legacy_enterprise_oidc_status,
    legacy_exchange_enterprise_oidc_ticket,
    legacy_start_enterprise_oidc_login,
)
from app.platform.infra.oidc_client import OIDCClient, OIDCProtocolError, mapped_claim
from app.platform.tenant_uow import PlatformTenantUnitOfWork

router = APIRouter(tags=["identity"])
router.include_router(external_accounts_router.router)

OIDC_BROWSER_COOKIE = "synapse_oidc_browser"
OIDC_STATE_TTL_SECONDS = 300
OIDC_TICKET_TTL_SECONDS = 60

__all__ = [
    "OIDCClient",
    "router",
    "legacy_enterprise_oidc_status",
    "legacy_start_enterprise_oidc_login",
    "legacy_complete_enterprise_oidc_login",
    "legacy_exchange_enterprise_oidc_ticket",
]


def _hash_value(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _browser_binding(request: Request, response: Response | None = None) -> str:
    value = request.cookies.get(OIDC_BROWSER_COOKIE)
    if value:
        return value
    value = secrets.token_urlsafe(32)
    if response is not None:
        response.set_cookie(
            OIDC_BROWSER_COOKIE,
            value,
            max_age=OIDC_STATE_TTL_SECONDS + OIDC_TICKET_TTL_SECONDS,
            httponly=True,
            secure=request.url.scheme == "https",
            samesite="lax",
            path="/",
        )
    return value


def _public_connections(
    session: Session, code: str | None = None
) -> list[dict[str, Any]]:
    result = session.execute(
        text(
            "SELECT id, tenant_id, code, name, tenant_name "
            "FROM public.synapse_public_oidc_connections(:connection_code)"
        ),
        {"connection_code": code},
    )
    return [dict(row) for row in result.mappings().all()]


def _resolve_public_connection(session: Session, code: str) -> dict[str, Any]:
    rows = _public_connections(session, code)
    if not rows:
        raise HTTPException(status_code=404, detail="OIDC connection not found")
    return rows[0]


def _get_login_connection(
    session: Session, tenant_id: uuid.UUID, connection_id: uuid.UUID, code: str
) -> SocialClient:
    connection = session.exec(
        select(SocialClient).where(
            SocialClient.id == connection_id,
            SocialClient.tenant_id == tenant_id,
            SocialClient.code == code,
            SocialClient.protocol == "oidc",
            SocialClient.is_active,
            SocialClient.login_enabled,
        )
    ).first()
    if connection is None:
        raise HTTPException(status_code=404, detail="OIDC connection not found")
    return connection


def _safe_return_path(value: str | None) -> str | None:
    if not value:
        return None
    parsed = urlsplit(value)
    if (
        parsed.scheme
        or parsed.netloc
        or not value.startswith("/")
        or value.startswith("//")
        or "\\" in value
    ):
        raise HTTPException(status_code=400, detail="Invalid return path")
    return value


def _frontend_url(connection: SocialClient) -> str:
    return (
        connection.frontend_login_url
        or f"{settings.FRONTEND_HOST.rstrip('/')}/auth/login"
    )


def _redirect_error(
    connection: SocialClient | None, _request: Request, code: str
) -> RedirectResponse:
    base = (
        _frontend_url(connection)
        if connection
        else f"{settings.FRONTEND_HOST.rstrip('/')}/auth/login"
    )
    separator = "&" if "?" in base else "?"
    return RedirectResponse(
        f"{base}{separator}{urlencode({'oidc_error': code})}", status_code=302
    )


def issue_oidc_session_token(
    *,
    session: Session,
    request: Request,
    user: User,
    tenant_id: uuid.UUID,
    identity_id: uuid.UUID,
    connection_id: uuid.UUID | None,
    now: datetime,
) -> Token:
    expires_delta = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    token_id = str(uuid.uuid4())
    session.add(
        UserSession(
            user_id=user.id,
            tenant_id=tenant_id,
            token_jti=token_id,
            identity_connection_id=connection_id,
            external_identity_id=identity_id,
            ip=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent", "")[:500],
            expires_at=now + expires_delta,
        )
    )
    create_login_log(
        session=session,
        request=request,
        email=user.email,
        status="success",
        user=user,
        tenant_id=tenant_id,
    )
    access_token = security.create_access_token(
        user.id,
        expires_delta=expires_delta,
        token_id=token_id,
        tenant_id=tenant_id,
    )
    return Token(access_token=access_token, tenant_id=tenant_id)


@router.get("/login/oidc/connections", response_model=list[OIDCConnectionDiscovery])
def read_oidc_connections(session: SessionDep) -> list[OIDCConnectionDiscovery]:
    entries = _public_connections(session)
    return [
        OIDCConnectionDiscovery(
            id=entry["id"],
            code=entry["code"],
            name=entry["name"],
            tenant_name=entry["tenant_name"],
            login_url=f"{settings.API_V1_STR}/login/oidc/{entry['code']}",
        )
        for entry in entries
    ]


@router.get("/login/oidc/{code}")
async def start_oidc_login(
    request: Request,
    session: SessionDep,
    code: str,
    return_path: str | None = Query(default=None, max_length=1000),
) -> RedirectResponse:
    public = _resolve_public_connection(session, code)
    response = RedirectResponse(url="/", status_code=302)
    browser_binding = _browser_binding(request, response)
    with PlatformTenantUnitOfWork(session, public["tenant_id"]):
        tenant = session.get(Tenant, public["tenant_id"])
        if tenant is None or not tenant.is_active:
            raise HTTPException(status_code=404, detail="OIDC connection not found")
        connection = _get_login_connection(
            session, public["tenant_id"], public["id"], code
        )
        state_value = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(48)
        nonce = secrets.token_urlsafe(32)
        safe_path = _safe_return_path(return_path)
        session.add(
            EnterpriseOidcAuthorizationState(
                state_hash=_hash_value(state_value),
                code_verifier=verifier,
                nonce=nonce,
                connection_id=connection.id,
                tenant_id=connection.tenant_id,
                browser_binding_hash=_hash_value(browser_binding),
                return_path=safe_path,
                expires_at=get_datetime_utc()
                + timedelta(seconds=OIDC_STATE_TTL_SECONDS),
            )
        )
        connection = SocialClient.model_validate(connection.model_dump())
        session.commit()
    session.commit()
    client = OIDCClient(connection)
    try:
        redirect_uri = connection.redirect_uri or str(
            request.url_for("oidc_callback", code=connection.code)
        )
        redirect = await client.authorization_url(
            redirect_uri=redirect_uri,
            state=state_value,
            nonce=nonce,
            code_verifier=verifier,
        )
    except OIDCProtocolError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        await client.close()
    response.headers["location"] = redirect
    return response


def _consume_state(
    session: Session,
    *,
    state_value: str,
    connection: SocialClient,
    browser_binding: str,
) -> EnterpriseOidcAuthorizationState:
    now = get_datetime_utc()
    state = (
        session.exec(
            update(EnterpriseOidcAuthorizationState)
            .where(
                EnterpriseOidcAuthorizationState.state_hash == _hash_value(state_value),
                EnterpriseOidcAuthorizationState.connection_id == connection.id,
                EnterpriseOidcAuthorizationState.tenant_id == connection.tenant_id,
                EnterpriseOidcAuthorizationState.browser_binding_hash
                == _hash_value(browser_binding),
                EnterpriseOidcAuthorizationState.consumed_at.is_(None),
                EnterpriseOidcAuthorizationState.expires_at > now,
            )
            .values(consumed_at=now)
            .returning(EnterpriseOidcAuthorizationState)
        )
        .scalars()
        .first()
    )
    if state is None:
        raise HTTPException(
            status_code=400, detail="OIDC state is invalid, expired, or already used"
        )
    session.flush()
    return state


def _claim_value(
    claims: dict[str, Any], connection: SocialClient, key: str
) -> str | None:
    value = mapped_claim(claims, connection.claim_mapping or {}, key)
    return value.strip() if isinstance(value, str) and value.strip() else None


async def _read_person(
    connection: SocialClient, claims: dict[str, Any]
) -> ExternalPerson:
    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject:
        raise HTTPException(status_code=403, detail="External identity is incomplete")
    email = _claim_value(claims, connection, "email")
    username = _claim_value(claims, connection, "username")
    display_name = _claim_value(claims, connection, "display_name") or _claim_value(
        claims, connection, "name"
    )
    source = _claim_value(claims, connection, "source")
    external_id = _claim_value(claims, connection, "external_id")
    enabled_claim = mapped_claim(claims, connection.claim_mapping or {}, "enabled")
    enabled = enabled_claim if isinstance(enabled_claim, bool) else True
    mobile = _claim_value(claims, connection, "phone_number")
    source_profile: dict[str, str] = {}
    if not email or (connection.required_source and not source):
        try:
            from app.platform.infra.keycloak_directory import KeycloakAdminClient

            def read_profile() -> ExternalPerson:
                directory = KeycloakAdminClient(connection)
                try:
                    return directory.read_person(subject)
                finally:
                    directory.close()

            resolved = await run_in_threadpool(read_profile)
        except Exception as exc:
            raise HTTPException(
                status_code=403, detail="External identity profile is incomplete"
            ) from exc
        email = email or resolved.email
        username = username or resolved.username
        display_name = resolved.display_name or display_name
        mobile = resolved.mobile or mobile
        source_profile = resolved.source_profile
        source = source or resolved.source
        external_id = external_id or resolved.external_id
        enabled = enabled and resolved.enabled
        user_no = _claim_value(claims, connection, "user_no") or resolved.user_no
    else:
        user_no = _claim_value(claims, connection, "user_no")
    return ExternalPerson(
        external_id=external_id or subject,
        subject=subject,
        email=email,
        display_name=display_name,
        username=username,
        user_no=user_no,
        enabled=enabled,
        source=source,
        mobile=mobile,
        source_profile=source_profile,
    )


async def _exchange_person(
    session: Session,
    connection: SocialClient,
    *,
    code: str,
    redirect_uri: str,
    verifier: str,
    nonce: str,
) -> ExternalPerson:
    client = OIDCClient(connection)
    try:
        _token, claims = await client.exchange_code(
            code=code,
            redirect_uri=redirect_uri,
            code_verifier=verifier,
            nonce=nonce,
        )
        if not claims.get("email"):
            claims.update(await client.fetch_userinfo(subject=claims["sub"]))
        binding = session.exec(
            select(ExternalObjectBinding)
            .join(
                EnterpriseOidcIdentity,
                EnterpriseOidcIdentity.id == ExternalObjectBinding.identity_id,
            )
            .where(
                ExternalObjectBinding.connection_id == connection.id,
                ExternalObjectBinding.object_type == "user",
                EnterpriseOidcIdentity.issuer == connection.issuer,
                EnterpriseOidcIdentity.subject == claims["sub"],
            )
        ).first()
        if binding:
            person = ExternalPerson(
                external_id=binding.external_id,
                subject=claims["sub"],
                email=_claim_value(claims, connection, "email") or binding.email,
                display_name=binding.display_name
                or _claim_value(claims, connection, "name"),
                username=binding.external_username,
                user_no=binding.user_no,
                source=connection.required_source,
                enabled=binding.external_enabled,
            )
            session.commit()
            return person
        session.commit()
        person = await _read_person(connection, claims)
    except OIDCProtocolError as exc:
        raise HTTPException(
            status_code=401, detail="OIDC identity token is invalid"
        ) from exc
    finally:
        await client.close()
    return person


@router.get("/login/oidc/{code}/callback", name="oidc_callback")
async def complete_oidc_login(
    request: Request,
    session: SessionDep,
    code: str,
    state: str | None = None,
    error: str | None = None,
) -> RedirectResponse:
    if not state:
        return _redirect_error(None, request, "AUTH_OIDC_STATE_INVALID")
    public = _resolve_public_connection(session, code)
    browser_binding = _browser_binding(request)
    with PlatformTenantUnitOfWork(session, public["tenant_id"]):
        connection = _get_login_connection(
            session, public["tenant_id"], public["id"], code
        )
        state_row = _consume_state(
            session,
            state_value=state,
            connection=connection,
            browser_binding=browser_binding,
        )
        verifier, nonce, return_path = (
            state_row.code_verifier,
            state_row.nonce,
            state_row.return_path,
        )
        connection = SocialClient.model_validate(connection.model_dump())
        session.commit()
    session.commit()
    authorization_code = request.query_params.get("code")
    if error or not authorization_code:
        return _redirect_error(connection, request, "AUTH_OIDC_TOKEN_INVALID")
    redirect_uri = connection.redirect_uri or str(
        request.url_for("oidc_callback", code=connection.code)
    )
    person = None
    try:
        with PlatformTenantUnitOfWork(session, public["tenant_id"]):
            session.commit()
            person = await _exchange_person(
                session,
                connection,
                code=authorization_code,
                redirect_uri=redirect_uri,
                verifier=verifier,
                nonce=nonce,
            )
            result = provision_person(
                session,
                connection,
                person,
                allow_create=connection.auto_provision,
                login=True,
            )
            if result.user is None or result.identity is None:
                raise ExternalIdentityError(
                    "USER_NOT_PROVISIONED",
                    "External account is not provisioned",
                    status_code=403,
                )
            ticket_value = secrets.token_urlsafe(32)
            session.add(
                EnterpriseOidcLoginTicket(
                    ticket_hash=_hash_value(ticket_value),
                    user_id=result.user.id,
                    connection_id=connection.id,
                    tenant_id=connection.tenant_id,
                    external_identity_id=result.identity.id,
                    browser_binding_hash=_hash_value(browser_binding),
                    expires_at=get_datetime_utc()
                    + timedelta(seconds=OIDC_TICKET_TTL_SECONDS),
                )
            )
            session.commit()
    except ExternalIdentityError as exc:
        session.rollback()
        with PlatformTenantUnitOfWork(session, connection.tenant_id):
            if person and exc.code in {"EMAIL_CONFLICT", "IDENTITY_CONFLICT"}:
                record_person_conflict(session, connection, person, exc.code)
            create_login_log(
                session=session,
                request=request,
                email=person.email if person and person.email else "",
                status="fail",
                tenant_id=connection.tenant_id,
                failure_reason=exc.code,
            )
        return _redirect_error(connection, request, exc.code)
    except HTTPException:
        session.rollback()
        return _redirect_error(connection, request, "AUTH_OIDC_TOKEN_INVALID")
    frontend_url = _frontend_url(connection)
    params = {"enterprise_ticket": ticket_value}
    if return_path:
        params["redirect"] = return_path
    separator = "&" if "?" in frontend_url else "?"
    return RedirectResponse(
        f"{frontend_url}{separator}{urlencode(params)}", status_code=302
    )


@router.post("/login/oidc/exchange", response_model=Token)
def exchange_oidc_ticket(
    *, request: Request, session: SessionDep, body: OIDCExchangeRequest
) -> Token:
    browser_binding = request.cookies.get(OIDC_BROWSER_COOKIE)
    ticket_hash = _hash_value(body.ticket)
    ticket = session.exec(
        select(EnterpriseOidcLoginTicket).where(
            EnterpriseOidcLoginTicket.ticket_hash == ticket_hash
        )
    ).first()
    if (
        ticket is None
        or ticket.tenant_id is None
        or ticket.connection_id is None
        or ticket.external_identity_id is None
        or not browser_binding
        or ticket.browser_binding_hash != _hash_value(browser_binding)
    ):
        raise HTTPException(
            status_code=400, detail="OIDC login ticket is invalid or expired"
        )
    identity_for_lock = session.get(EnterpriseOidcIdentity, ticket.external_identity_id)
    if identity_for_lock and identity_for_lock.issuer:
        lock_external_identity(
            session, identity_for_lock.issuer, identity_for_lock.subject
        )
    with PlatformTenantUnitOfWork(session, ticket.tenant_id):
        now = get_datetime_utc()
        current_ticket = (
            session.exec(
                update(EnterpriseOidcLoginTicket)
                .where(
                    EnterpriseOidcLoginTicket.id == ticket.id,
                    EnterpriseOidcLoginTicket.tenant_id == ticket.tenant_id,
                    EnterpriseOidcLoginTicket.connection_id == ticket.connection_id,
                    EnterpriseOidcLoginTicket.browser_binding_hash
                    == _hash_value(browser_binding),
                    EnterpriseOidcLoginTicket.consumed_at.is_(None),
                    EnterpriseOidcLoginTicket.expires_at > now,
                )
                .values(consumed_at=now)
                .returning(EnterpriseOidcLoginTicket)
            )
            .scalars()
            .first()
        )
        if current_ticket is None:
            raise HTTPException(
                status_code=400, detail="OIDC login ticket is invalid or expired"
            )
        connection = session.get(SocialClient, current_ticket.connection_id)
        identity = session.get(
            EnterpriseOidcIdentity, current_ticket.external_identity_id
        )
        user = session.get(User, current_ticket.user_id)
        membership = session.exec(
            select(TenantMembership).where(
                TenantMembership.user_id == current_ticket.user_id,
                TenantMembership.tenant_id == current_ticket.tenant_id,
                TenantMembership.is_active,
            )
        ).first()
        binding = session.exec(
            select(ExternalObjectBinding).where(
                ExternalObjectBinding.connection_id == current_ticket.connection_id,
                ExternalObjectBinding.identity_id
                == current_ticket.external_identity_id,
                ExternalObjectBinding.internal_id == current_ticket.user_id,
                ExternalObjectBinding.object_type == "user",
                ExternalObjectBinding.status == "linked",
                ExternalObjectBinding.external_enabled,
            )
        ).first()
        if (
            connection is None
            or not connection.is_active
            or not connection.login_enabled
            or identity is None
            or identity.user_id != current_ticket.user_id
            or user is None
            or not user.is_active
            or membership is None
            or binding is None
            or get_active_tenant_membership(
                session=session,
                user_id=current_ticket.user_id,
                tenant_id=current_ticket.tenant_id,
            )
            is None
        ):
            session.rollback()
            raise HTTPException(status_code=403, detail="OIDC account is unavailable")
        return issue_oidc_session_token(
            session=session,
            request=request,
            user=user,
            tenant_id=current_ticket.tenant_id,
            identity_id=identity.id,
            connection_id=connection.id,
            now=now,
        )
