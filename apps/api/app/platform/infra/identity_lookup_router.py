import uuid
from collections.abc import Generator
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlmodel import Session, select

from app.api.deps import SessionDep
from app.platform.application.identity_lookup import (
    ALLOWLIST_ENABLED_KEY,
    ALLOWLIST_KEY,
    IdentityConversionQuery,
    IdentityConversionResult,
    IdentityLookupError,
    IdentityQuery,
    IdentityUserSearchQuery,
    IdentityUserSearchResult,
    PersonLookupResult,
    convert_identity,
    ip_allowlist_enabled,
    ip_is_allowed,
    lookup_person,
    search_users,
)
from app.platform.core.configuration_models import SystemSetting
from app.platform.tenant_uow import PlatformTenantUnitOfWork

router = APIRouter(
    prefix="/integrations/identity/{tenant_id}", tags=["identity-lookup"]
)


def allowed_session(
    tenant_id: uuid.UUID, request: Request, response: Response, session: SessionDep
) -> Generator[Session]:
    with PlatformTenantUnitOfWork(session, tenant_id):
        enabled_setting = session.exec(
            select(SystemSetting).where(
                SystemSetting.tenant_id == tenant_id,
                SystemSetting.key == ALLOWLIST_ENABLED_KEY,
            )
        ).first()
        if ip_allowlist_enabled(
            enabled_setting.value if enabled_setting is not None else None
        ):
            if any(
                header in request.headers
                for header in ("forwarded", "x-forwarded-for", "x-real-ip")
            ):
                raise HTTPException(
                    status_code=403,
                    detail={
                        "code": "IDENTITY_IP_DENIED",
                        "message": "来源 IP 不允许调用身份接口",
                    },
                )
            setting = session.exec(
                select(SystemSetting).where(
                    SystemSetting.tenant_id == tenant_id,
                    SystemSetting.key == ALLOWLIST_KEY,
                )
            ).first()
            peer = request.client.host if request.client else None
            if setting is None or not ip_is_allowed(peer, setting.value):
                raise HTTPException(
                    status_code=403,
                    detail={
                        "code": "IDENTITY_IP_DENIED",
                        "message": "来源 IP 不允许调用身份接口",
                    },
                )
        response.headers["Cache-Control"] = "no-store"
        request.state.identity_lookup_tenant_id = tenant_id
        try:
            yield session
        except IdentityLookupError as exc:
            raise HTTPException(
                status_code=exc.status,
                detail={
                    "code": exc.code,
                    "message": "人员或目标身份不存在、不可用或存在歧义",
                },
                headers={"Cache-Control": "no-store"},
            ) from None


AllowedSession = Annotated[Session, Depends(allowed_session)]


@router.post("/convert", response_model=IdentityConversionResult)
def convert(
    tenant_id: uuid.UUID, body: IdentityConversionQuery, session: AllowedSession
) -> IdentityConversionResult:
    return convert_identity(session, tenant_id, body)


@router.post("/person", response_model=PersonLookupResult)
def person(
    tenant_id: uuid.UUID, body: IdentityQuery, session: AllowedSession
) -> PersonLookupResult:
    return lookup_person(session, tenant_id, body)


@router.post("/users/search", response_model=IdentityUserSearchResult)
def search(
    tenant_id: uuid.UUID, body: IdentityUserSearchQuery, session: AllowedSession
) -> IdentityUserSearchResult:
    return search_users(session, tenant_id, body)
