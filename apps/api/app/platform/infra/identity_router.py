import secrets
import uuid
from datetime import timedelta
from typing import Any
from urllib.parse import urlencode, urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import func, or_, text, update
from sqlmodel import Session, select
from starlette.concurrency import run_in_threadpool

from app.api.deps import (
    CurrentTenant,
    CurrentUser,
    SessionDep,
    normalize_pagination,
    require_permission,
)
from app.core import security
from app.core.clock import get_datetime_utc
from app.core.config import settings
from app.core.security import verify_password
from app.core.tenancy import get_active_tenant_membership
from app.models import Token
from app.platform.application import external_accounts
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
    EnterpriseOidcStatus,
    EnterpriseOidcTicketExchange,
    SocialClient,
    User,
    UserSession,
)
from app.platform.core.identity_schemas import (
    ExternalAccountBindRequest,
    ExternalAccountProjection,
    ExternalAccountsPage,
    OIDCConnectionDiscovery,
    OIDCExchangeRequest,
)
from app.platform.core.tenancy_models import Tenant, TenantMembership
from app.platform.infra.audit import create_login_log
from app.platform.infra.oidc_client import OIDCClient, OIDCProtocolError, mapped_claim
from app.platform.tenant_uow import PlatformTenantUnitOfWork

router = APIRouter(tags=["identity"])
OIDC_BROWSER_COOKIE = "synapse_oidc_browser"
OIDC_STATE_TTL_SECONDS = 300
OIDC_TICKET_TTL_SECONDS = 60


def _hash_value(value: str) -> str:
    import hashlib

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
            "SELECT id, tenant_id, code, name, tenant_name FROM public.synapse_public_oidc_connections(:connection_code)"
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
        display_name = display_name or resolved.display_name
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
        token, claims = await client.exchange_code(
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
                display_name=_claim_value(claims, connection, "name")
                or binding.display_name,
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
        expires_delta = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
        token_id = str(uuid.uuid4())
        session.add(
            UserSession(
                user_id=user.id,
                tenant_id=current_ticket.tenant_id,
                token_jti=token_id,
                identity_connection_id=connection.id,
                external_identity_id=identity.id,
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
            tenant_id=current_ticket.tenant_id,
        )
        access_token = security.create_access_token(
            user.id,
            expires_delta=expires_delta,
            token_id=token_id,
            tenant_id=current_ticket.tenant_id,
        )
        return Token(access_token=access_token, tenant_id=current_ticket.tenant_id)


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
        conditions.append(ExternalObjectBinding.status == status)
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


def _legacy_oidc_connection() -> SocialClient:
    if not settings.ENTERPRISE_OIDC_ENABLED or not all(
        (
            settings.ENTERPRISE_OIDC_CLIENT_ID,
            settings.ENTERPRISE_OIDC_CLIENT_SECRET,
            settings.ENTERPRISE_OIDC_ISSUER,
            settings.ENTERPRISE_OIDC_REDIRECT_URI,
        )
    ):
        raise HTTPException(status_code=404, detail="Enterprise OIDC is disabled")
    return SocialClient(
        name="Enterprise OIDC",
        social_type="enterprise_oidc",
        user_type="legacy",
        client_id=settings.ENTERPRISE_OIDC_CLIENT_ID or "",
        client_secret=settings.ENTERPRISE_OIDC_CLIENT_SECRET,
        protocol="oidc",
        issuer=settings.ENTERPRISE_OIDC_ISSUER or "",
        discovery_url=settings.ENTERPRISE_OIDC_DISCOVERY_URL,
        redirect_uri=settings.ENTERPRISE_OIDC_REDIRECT_URI,
        scopes=settings.ENTERPRISE_OIDC_SCOPES,
        is_active=True,
        login_enabled=True,
    )


def legacy_enterprise_oidc_status() -> EnterpriseOidcStatus:
    try:
        _legacy_oidc_connection()
    except HTTPException:
        return EnterpriseOidcStatus(enabled=False, login_url=None)
    return EnterpriseOidcStatus(
        enabled=True,
        login_url=f"{settings.API_V1_STR}/login/enterprise-oidc",
    )


async def legacy_start_enterprise_oidc_login(
    request: Request, session: Session
) -> RedirectResponse:
    for public in _public_connections(session):
        with PlatformTenantUnitOfWork(session, public["tenant_id"]):
            configured = session.get(SocialClient, public["id"])
            matches_legacy = (
                configured
                and configured.client_id == settings.ENTERPRISE_OIDC_CLIENT_ID
                and configured.issuer == settings.ENTERPRISE_OIDC_ISSUER
            )
        if matches_legacy:
            return await start_oidc_login(
                request=request, session=session, code=public["code"], return_path=None
            )
    connection = _legacy_oidc_connection()
    state_value = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    nonce = secrets.token_urlsafe(32)
    browser_binding = secrets.token_urlsafe(32)
    session.add(
        EnterpriseOidcAuthorizationState(
            state_hash=_hash_value(state_value),
            code_verifier=verifier,
            nonce=nonce,
            browser_binding_hash=_hash_value(browser_binding),
            expires_at=get_datetime_utc() + timedelta(seconds=OIDC_STATE_TTL_SECONDS),
        )
    )
    session.commit()
    client = OIDCClient(
        connection,
        client_secret=settings.ENTERPRISE_OIDC_CLIENT_SECRET,
    )
    try:
        redirect = await client.authorization_url(
            redirect_uri=settings.ENTERPRISE_OIDC_REDIRECT_URI or "",
            state=state_value,
            nonce=nonce,
            code_verifier=verifier,
        )
    except OIDCProtocolError as exc:
        raise HTTPException(
            status_code=503, detail="Enterprise OIDC is not configured"
        ) from exc
    finally:
        await client.close()
    response = RedirectResponse(redirect, status_code=302)
    response.set_cookie(
        OIDC_BROWSER_COOKIE,
        browser_binding,
        max_age=OIDC_STATE_TTL_SECONDS + OIDC_TICKET_TTL_SECONDS,
        httponly=True,
        secure=(settings.ENTERPRISE_OIDC_REDIRECT_URI or "").startswith("https://"),
        samesite="lax",
        path="/",
    )
    return response


async def legacy_complete_enterprise_oidc_login(
    *, request: Request, session: Session
) -> RedirectResponse:
    state_value = request.query_params.get("state")
    if state_value:
        configured_state = session.exec(
            select(EnterpriseOidcAuthorizationState).where(
                EnterpriseOidcAuthorizationState.state_hash == _hash_value(state_value),
                EnterpriseOidcAuthorizationState.connection_id.is_not(None),
            )
        ).first()
        if configured_state:
            public = next(
                (
                    entry
                    for entry in _public_connections(session)
                    if entry["id"] == configured_state.connection_id
                ),
                None,
            )
            if public:
                return await complete_oidc_login(
                    request=request,
                    session=session,
                    code=public["code"],
                    state=state_value,
                    error=request.query_params.get("error"),
                )
    connection = _legacy_oidc_connection()
    state_value = request.query_params.get("state")
    code = request.query_params.get("code")
    browser_binding = request.cookies.get(OIDC_BROWSER_COOKIE)
    if not state_value or not browser_binding or request.query_params.get("error"):
        return _redirect_error(None, request, "AUTH_ENTERPRISE_OIDC_STATE_INVALID")
    now = get_datetime_utc()
    state = (
        session.exec(
            update(EnterpriseOidcAuthorizationState)
            .where(
                EnterpriseOidcAuthorizationState.state_hash == _hash_value(state_value),
                EnterpriseOidcAuthorizationState.connection_id.is_(None),
                EnterpriseOidcAuthorizationState.tenant_id.is_(None),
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
        return _redirect_error(None, request, "AUTH_ENTERPRISE_OIDC_STATE_INVALID")
    session.commit()
    if not code:
        return _redirect_error(None, request, "AUTH_ENTERPRISE_OIDC_TOKEN_INVALID")
    client = OIDCClient(
        connection,
        client_secret=settings.ENTERPRISE_OIDC_CLIENT_SECRET,
    )
    try:
        _, claims = await client.exchange_code(
            code=code,
            redirect_uri=settings.ENTERPRISE_OIDC_REDIRECT_URI or "",
            code_verifier=state.code_verifier,
            nonce=state.nonce,
        )
    except OIDCProtocolError:
        return _redirect_error(None, request, "AUTH_ENTERPRISE_OIDC_TOKEN_INVALID")
    finally:
        await client.close()
    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject:
        return _redirect_error(None, request, "AUTH_ENTERPRISE_OIDC_USER_INVALID")
    identity = session.exec(
        select(EnterpriseOidcIdentity).where(
            (EnterpriseOidcIdentity.issuer == connection.issuer)
            & (EnterpriseOidcIdentity.subject == subject)
        )
    ).first()
    if identity is None:
        identity = session.exec(
            select(EnterpriseOidcIdentity).where(
                EnterpriseOidcIdentity.provider == "enterprise_oidc",
                EnterpriseOidcIdentity.subject == subject,
            )
        ).first()
    user = session.get(User, identity.user_id) if identity else None
    membership_and_tenant = (
        get_active_tenant_membership(session=session, user_id=user.id)
        if user and user.is_active
        else None
    )
    if (
        user is None
        or not user.is_active
        or identity is None
        or membership_and_tenant is None
    ):
        create_login_log(
            session=session,
            request=request,
            email=str(claims.get("email") or ""),
            status="fail",
            failure_reason="IDENTITY_NOT_BOUND",
        )
        return _redirect_error(None, request, "AUTH_ENTERPRISE_OIDC_USER_INVALID")
    membership, tenant = membership_and_tenant
    with PlatformTenantUnitOfWork(session, tenant.id):
        ticket_value = secrets.token_urlsafe(32)
        session.add(
            EnterpriseOidcLoginTicket(
                ticket_hash=_hash_value(ticket_value),
                user_id=user.id,
                tenant_id=tenant.id,
                external_identity_id=identity.id,
                browser_binding_hash=_hash_value(browser_binding),
                expires_at=get_datetime_utc()
                + timedelta(seconds=OIDC_TICKET_TTL_SECONDS),
            )
        )
        session.commit()
    frontend_url = (
        settings.ENTERPRISE_OIDC_FRONTEND_LOGIN_URL
        or f"{settings.FRONTEND_HOST.rstrip('/')}/auth/login"
    )
    separator = "&" if "?" in frontend_url else "?"
    return RedirectResponse(
        f"{frontend_url}{separator}{urlencode({'enterprise_ticket': ticket_value})}",
        status_code=302,
    )


def legacy_exchange_enterprise_oidc_ticket(
    *, request: Request, session: Session, body: EnterpriseOidcTicketExchange
) -> Token:
    browser_binding = request.cookies.get(OIDC_BROWSER_COOKIE)
    ticket = session.exec(
        select(EnterpriseOidcLoginTicket).where(
            EnterpriseOidcLoginTicket.ticket_hash == _hash_value(body.ticket)
        )
    ).first()
    if ticket and ticket.connection_id is not None:
        return exchange_oidc_ticket(
            request=request,
            session=session,
            body=OIDCExchangeRequest(ticket=body.ticket),
        )
    if (
        ticket is None
        or ticket.tenant_id is None
        or ticket.connection_id is not None
        or ticket.external_identity_id is None
        or not browser_binding
        or ticket.browser_binding_hash != _hash_value(browser_binding)
    ):
        raise HTTPException(
            status_code=400, detail="Enterprise OIDC login ticket is invalid or expired"
        )
    with PlatformTenantUnitOfWork(session, ticket.tenant_id):
        now = get_datetime_utc()
        consumed = (
            session.exec(
                update(EnterpriseOidcLoginTicket)
                .where(
                    EnterpriseOidcLoginTicket.id == ticket.id,
                    EnterpriseOidcLoginTicket.tenant_id == ticket.tenant_id,
                    EnterpriseOidcLoginTicket.connection_id.is_(None),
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
        if consumed is None:
            raise HTTPException(
                status_code=400,
                detail="Enterprise OIDC login ticket is invalid or expired",
            )
        user = session.get(User, consumed.user_id)
        identity = session.get(EnterpriseOidcIdentity, consumed.external_identity_id)
        membership = session.exec(
            select(TenantMembership).where(
                TenantMembership.user_id == consumed.user_id,
                TenantMembership.tenant_id == consumed.tenant_id,
                TenantMembership.is_active,
            )
        ).first()
        if (
            user is None
            or not user.is_active
            or identity is None
            or identity.user_id != user.id
            or membership is None
        ):
            session.rollback()
            raise HTTPException(
                status_code=403, detail="Enterprise OIDC account is unavailable"
            )
        expires_delta = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
        token_id = str(uuid.uuid4())
        session.add(
            UserSession(
                user_id=user.id,
                tenant_id=consumed.tenant_id,
                token_jti=token_id,
                external_identity_id=identity.id,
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
            tenant_id=consumed.tenant_id,
        )
        return Token(
            access_token=security.create_access_token(
                user.id,
                expires_delta=expires_delta,
                token_id=token_id,
                tenant_id=consumed.tenant_id,
            ),
            tenant_id=consumed.tenant_id,
        )
