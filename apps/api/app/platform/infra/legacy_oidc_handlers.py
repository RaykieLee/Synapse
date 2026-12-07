import secrets
from datetime import timedelta
from urllib.parse import urlencode

from fastapi import HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import update
from sqlmodel import Session, select

from app.core.clock import get_datetime_utc
from app.core.config import settings
from app.core.tenancy import get_active_tenant_membership
from app.models import Token
from app.platform.core.identity_models import (
    EnterpriseOidcAuthorizationState,
    EnterpriseOidcIdentity,
    EnterpriseOidcLoginTicket,
    EnterpriseOidcStatus,
    EnterpriseOidcTicketExchange,
    SocialClient,
    User,
)
from app.platform.core.identity_schemas import OIDCExchangeRequest
from app.platform.core.tenancy_models import TenantMembership
from app.platform.infra.audit import create_login_log
from app.platform.infra.oidc_client import OIDCProtocolError
from app.platform.tenant_uow import PlatformTenantUnitOfWork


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
    from app.platform.infra import identity_router

    for public in identity_router._public_connections(session):
        with PlatformTenantUnitOfWork(session, public["tenant_id"]):
            configured = session.get(SocialClient, public["id"])
            matches_legacy = (
                configured
                and configured.client_id == settings.ENTERPRISE_OIDC_CLIENT_ID
                and configured.issuer == settings.ENTERPRISE_OIDC_ISSUER
            )
        if matches_legacy:
            return await identity_router.start_oidc_login(
                request=request, session=session, code=public["code"], return_path=None
            )
    connection = _legacy_oidc_connection()
    state_value = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    nonce = secrets.token_urlsafe(32)
    browser_binding = secrets.token_urlsafe(32)
    session.add(
        EnterpriseOidcAuthorizationState(
            state_hash=identity_router._hash_value(state_value),
            code_verifier=verifier,
            nonce=nonce,
            browser_binding_hash=identity_router._hash_value(browser_binding),
            expires_at=get_datetime_utc()
            + timedelta(seconds=identity_router.OIDC_STATE_TTL_SECONDS),
        )
    )
    session.commit()
    client = identity_router.OIDCClient(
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
        identity_router.OIDC_BROWSER_COOKIE,
        browser_binding,
        max_age=(
            identity_router.OIDC_STATE_TTL_SECONDS
            + identity_router.OIDC_TICKET_TTL_SECONDS
        ),
        httponly=True,
        secure=(settings.ENTERPRISE_OIDC_REDIRECT_URI or "").startswith("https://"),
        samesite="lax",
        path="/",
    )
    return response


async def legacy_complete_enterprise_oidc_login(
    *, request: Request, session: Session
) -> RedirectResponse:
    from app.platform.infra import identity_router

    state_value = request.query_params.get("state")
    if state_value:
        configured_state = session.exec(
            select(EnterpriseOidcAuthorizationState).where(
                EnterpriseOidcAuthorizationState.state_hash
                == identity_router._hash_value(state_value),
                EnterpriseOidcAuthorizationState.connection_id.is_not(None),
            )
        ).first()
        if configured_state:
            public = next(
                (
                    entry
                    for entry in identity_router._public_connections(session)
                    if entry["id"] == configured_state.connection_id
                ),
                None,
            )
            if public:
                return await identity_router.complete_oidc_login(
                    request=request,
                    session=session,
                    code=public["code"],
                    state=state_value,
                    error=request.query_params.get("error"),
                )
    connection = _legacy_oidc_connection()
    state_value = request.query_params.get("state")
    code = request.query_params.get("code")
    browser_binding = request.cookies.get(identity_router.OIDC_BROWSER_COOKIE)
    if not state_value or not browser_binding or request.query_params.get("error"):
        return identity_router._redirect_error(
            None, request, "AUTH_ENTERPRISE_OIDC_STATE_INVALID"
        )
    now = get_datetime_utc()
    state = (
        session.exec(
            update(EnterpriseOidcAuthorizationState)
            .where(
                EnterpriseOidcAuthorizationState.state_hash
                == identity_router._hash_value(state_value),
                EnterpriseOidcAuthorizationState.connection_id.is_(None),
                EnterpriseOidcAuthorizationState.tenant_id.is_(None),
                EnterpriseOidcAuthorizationState.browser_binding_hash
                == identity_router._hash_value(browser_binding),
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
        return identity_router._redirect_error(
            None, request, "AUTH_ENTERPRISE_OIDC_STATE_INVALID"
        )
    session.commit()
    if not code:
        return identity_router._redirect_error(
            None, request, "AUTH_ENTERPRISE_OIDC_TOKEN_INVALID"
        )
    client = identity_router.OIDCClient(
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
        return identity_router._redirect_error(
            None, request, "AUTH_ENTERPRISE_OIDC_TOKEN_INVALID"
        )
    finally:
        await client.close()
    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject:
        return identity_router._redirect_error(
            None, request, "AUTH_ENTERPRISE_OIDC_USER_INVALID"
        )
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
        return identity_router._redirect_error(
            None, request, "AUTH_ENTERPRISE_OIDC_USER_INVALID"
        )
    _membership, tenant = membership_and_tenant
    with PlatformTenantUnitOfWork(session, tenant.id):
        ticket_value = secrets.token_urlsafe(32)
        session.add(
            EnterpriseOidcLoginTicket(
                ticket_hash=identity_router._hash_value(ticket_value),
                user_id=user.id,
                tenant_id=tenant.id,
                external_identity_id=identity.id,
                browser_binding_hash=identity_router._hash_value(browser_binding),
                expires_at=get_datetime_utc()
                + timedelta(seconds=identity_router.OIDC_TICKET_TTL_SECONDS),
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
    from app.platform.infra import identity_router

    browser_binding = request.cookies.get(identity_router.OIDC_BROWSER_COOKIE)
    ticket = session.exec(
        select(EnterpriseOidcLoginTicket).where(
            EnterpriseOidcLoginTicket.ticket_hash
            == identity_router._hash_value(body.ticket)
        )
    ).first()
    if ticket and ticket.connection_id is not None:
        return identity_router.exchange_oidc_ticket(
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
        or ticket.browser_binding_hash != identity_router._hash_value(browser_binding)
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
                    == identity_router._hash_value(browser_binding),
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
        return identity_router.issue_oidc_session_token(
            session=session,
            request=request,
            user=user,
            tenant_id=consumed.tenant_id,
            identity_id=identity.id,
            connection_id=None,
            now=now,
        )
