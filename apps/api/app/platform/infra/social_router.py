import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlmodel import col, func, or_, select
from starlette.concurrency import run_in_threadpool

from app.api.deps import (
    CurrentTenant,
    CurrentUser,
    SessionDep,
    normalize_pagination,
    require_permission,
)
from app.core.clock import get_datetime_utc
from app.core.security import verify_password
from app.platform.application.connections import (
    apply_connection_update,
    mask_connection,
    prepare_connection_create,
)
from app.platform.core.external_identity_contracts import ExternalIdentityError
from app.platform.core.external_identity_models import (
    DirectorySyncRun,
    ExternalObjectBinding,
)
from app.platform.core.identity_models import (
    SocialClient,
    SocialClientCreate,
    SocialClientPublic,
    SocialClientsPublic,
    SocialClientUpdate,
    SocialUser,
    SocialUserBind,
    SocialUserPublic,
    SocialUsersPublic,
    User,
)
from app.platform.core.tenancy_models import TenantMembership
from app.platform.infra.oidc_client import OIDCClient, OIDCProtocolError

router = APIRouter(prefix="/social", tags=["social"])


class ConnectionTestRequest(BaseModel):
    capability: Literal["login", "sync", "all"] = "all"


def _get_connection(
    session: SessionDep, tenant_id: uuid.UUID, client_id: uuid.UUID
) -> SocialClient:
    connection = session.exec(
        select(SocialClient).where(
            SocialClient.id == client_id,
            SocialClient.tenant_id == tenant_id,
        )
    ).first()
    if connection is None:
        raise HTTPException(status_code=404, detail="Social client not found")
    return connection


def _get_social_user(
    session: SessionDep, tenant_id: uuid.UUID, social_user_id: uuid.UUID
) -> SocialUser:
    social_user = session.exec(
        select(SocialUser).where(
            SocialUser.id == social_user_id,
            SocialUser.tenant_id == tenant_id,
        )
    ).first()
    if social_user is None:
        raise HTTPException(status_code=404, detail="Social user not found")
    return social_user


def _social_user_public(
    session: SessionDep, social_user: SocialUser
) -> SocialUserPublic:
    result = SocialUserPublic.model_validate(social_user)
    if social_user.user_id:
        user = session.get(User, social_user.user_id)
        if user:
            result.user_email = user.email
            result.user_full_name = user.full_name
    return result


def _connection_test_result(ok: bool, code: str, message: str) -> dict[str, Any]:
    return {"ok": ok, "code": code, "message": message}


async def _test_login_connection(connection: SocialClient) -> dict[str, Any]:
    if connection.protocol != "oidc":
        return _connection_test_result(
            False,
            "UNSUPPORTED_PROTOCOL",
            "Login test is available for OIDC connections",
        )
    client = OIDCClient(connection)
    try:
        await client.test_connection()
        return _connection_test_result(True, "OK", "OIDC discovery completed")
    except OIDCProtocolError as exc:
        return _connection_test_result(False, "OIDC_UNAVAILABLE", str(exc))
    finally:
        await client.close()


async def _test_sync_connection(connection: SocialClient) -> dict[str, Any]:
    if connection.protocol != "oidc":
        return _connection_test_result(
            False,
            "UNSUPPORTED_PROTOCOL",
            "Directory test is available for OIDC connections",
        )
    if not connection.sync_enabled:
        return _connection_test_result(
            False, "SYNC_DISABLED", "Directory synchronization is disabled"
        )
    try:
        from app.platform.infra.keycloak_directory import KeycloakAdminClient

        client = KeycloakAdminClient(connection)
        try:
            await run_in_threadpool(client.test_connection)
        finally:
            client.close()
        return _connection_test_result(
            True, "OK", "Directory credentials and access are valid"
        )
    except ExternalIdentityError as exc:
        return _connection_test_result(False, exc.code, exc.message)
    except Exception:
        return _connection_test_result(
            False,
            "DIRECTORY_UNAVAILABLE",
            "Directory credentials or access are unavailable",
        )


@router.get(
    "/clients",
    dependencies=[Depends(require_permission("system:social-client:list"))],
    response_model=SocialClientsPublic,
)
def read_social_clients(
    session: SessionDep,
    tenant_context: CurrentTenant,
    page: int = 1,
    page_size: int = 20,
    keyword: str | None = None,
    social_type: str | None = None,
    user_type: str | None = None,
    is_active: bool | None = None,
    login_enabled: bool | None = None,
    sync_enabled: bool | None = None,
    last_sync_status: str | None = None,
) -> Any:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    filters = [SocialClient.tenant_id == tenant_context.tenant_id]
    if keyword:
        pattern = f"%{keyword}%"
        filters.append(
            or_(
                col(SocialClient.name).ilike(pattern),
                col(SocialClient.client_id).ilike(pattern),
                col(SocialClient.remark).ilike(pattern),
            )
        )
    if social_type:
        filters.append(SocialClient.social_type == social_type)
    if user_type:
        filters.append(SocialClient.user_type == user_type)
    if is_active is not None:
        filters.append(SocialClient.is_active == is_active)
    if login_enabled is not None:
        filters.append(SocialClient.login_enabled == login_enabled)
    if sync_enabled is not None:
        filters.append(SocialClient.sync_enabled == sync_enabled)
    if last_sync_status:
        filters.append(SocialClient.last_sync_status == last_sync_status)
    total = session.exec(
        select(func.count()).select_from(SocialClient).where(*filters)
    ).one()
    clients = session.exec(
        select(SocialClient)
        .where(*filters)
        .order_by(col(SocialClient.updated_at).desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return SocialClientsPublic(
        items=[mask_connection(client) for client in clients],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/clients",
    dependencies=[Depends(require_permission("system:social-client:create"))],
    response_model=SocialClientPublic,
)
def create_social_client(
    *, session: SessionDep, tenant_context: CurrentTenant, client_in: SocialClientCreate
) -> SocialClientPublic:
    client = prepare_connection_create(
        session=session,
        tenant_id=tenant_context.tenant_id,
        data=client_in,
    )
    session.add(client)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="Social client conflicts with an existing connection",
        ) from exc
    session.refresh(client)
    return mask_connection(client)


@router.get(
    "/clients/{client_id}",
    dependencies=[Depends(require_permission("system:social-client:list"))],
    response_model=SocialClientPublic,
)
def read_social_client(
    tenant_context: CurrentTenant, session: SessionDep, client_id: uuid.UUID
) -> SocialClientPublic:
    return mask_connection(
        _get_connection(session, tenant_context.tenant_id, client_id)
    )


@router.patch(
    "/clients/{client_id}",
    dependencies=[Depends(require_permission("system:social-client:update"))],
    response_model=SocialClientPublic,
)
def update_social_client(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    current_user: CurrentUser,
    client_id: uuid.UUID,
    client_in: SocialClientUpdate,
) -> SocialClientPublic:
    connection = _get_connection(session, tenant_context.tenant_id, client_id)
    update_values = client_in.model_dump(exclude_unset=True)
    password = update_values.get("current_password")
    rotates_secret = any(
        value not in (None, "", "******")
        for value in (
            update_values.get("client_secret"),
            update_values.get("sync_client_secret"),
        )
    )
    if rotates_secret:
        if not password:
            raise HTTPException(status_code=400, detail="Current password is required")
        valid, _ = verify_password(password, current_user.hashed_password)
        if not valid:
            raise HTTPException(status_code=400, detail="Current password is incorrect")
    apply_connection_update(
        session=session,
        tenant_id=tenant_context.tenant_id,
        connection=connection,
        data=client_in,
    )
    connection.updated_at = get_datetime_utc()
    session.add(connection)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise HTTPException(
            status_code=409,
            detail="Social client conflicts with an existing connection",
        ) from exc
    session.refresh(connection)
    return mask_connection(connection)


@router.delete(
    "/clients/{client_id}",
    dependencies=[Depends(require_permission("system:social-client:delete"))],
    status_code=204,
)
def delete_social_client(
    tenant_context: CurrentTenant, session: SessionDep, client_id: uuid.UUID
) -> None:
    connection = _get_connection(session, tenant_context.tenant_id, client_id)
    if (
        session.exec(
            select(ExternalObjectBinding.id).where(
                ExternalObjectBinding.connection_id == client_id
            )
        ).first()
        or session.exec(
            select(DirectorySyncRun.id).where(
                DirectorySyncRun.connection_id == client_id
            )
        ).first()
    ):
        raise HTTPException(
            status_code=409,
            detail="Connection has directory records; disable it to preserve history",
        )
    if session.exec(
        select(SocialUser).where(
            SocialUser.tenant_id == tenant_context.tenant_id,
            SocialUser.social_client_id == client_id,
        )
    ).first():
        raise HTTPException(status_code=400, detail="Social client is used by users")
    session.delete(connection)
    session.commit()


@router.post(
    "/clients/{client_id}/test",
)
async def test_social_client(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    current_user: CurrentUser,
    client_id: uuid.UUID,
    body: ConnectionTestRequest,
) -> dict[str, Any]:
    from app.api.deps import user_has_permission

    permission = (
        "system:social-client:sync"
        if body.capability == "sync"
        else "system:social-client:update"
    )
    if not user_has_permission(
        session=session,
        current_user=current_user,
        tenant_id=tenant_context.tenant_id,
        permission_code=permission,
    ):
        raise HTTPException(
            status_code=403, detail="The user doesn't have enough privileges"
        )
    connection = _get_connection(session, tenant_context.tenant_id, client_id)
    connection = SocialClient.model_validate(connection.model_dump())
    session.commit()
    results: dict[str, Any] = {}
    if body.capability in {"login", "all"}:
        results["login"] = await _test_login_connection(connection)
    if body.capability in {"sync", "all"}:
        results["sync"] = await _test_sync_connection(connection)
    return results


@router.get(
    "/users",
    dependencies=[Depends(require_permission("system:social-user:list"))],
    response_model=SocialUsersPublic,
)
def read_social_users(
    session: SessionDep,
    tenant_context: CurrentTenant,
    page: int = 1,
    page_size: int = 20,
    keyword: str | None = None,
    type: str | None = None,
    openid: str | None = None,
    user_id: uuid.UUID | None = None,
) -> Any:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    filters = [SocialUser.tenant_id == tenant_context.tenant_id]
    if keyword:
        pattern = f"%{keyword}%"
        filters.append(
            or_(
                col(SocialUser.nickname).ilike(pattern),
                col(SocialUser.openid).ilike(pattern),
                col(SocialUser.unionid).ilike(pattern),
            )
        )
    if type:
        filters.append(SocialUser.type == type)
    if openid:
        filters.append(col(SocialUser.openid).ilike(f"%{openid}%"))
    if user_id:
        filters.append(SocialUser.user_id == user_id)
    total = session.exec(
        select(func.count()).select_from(SocialUser).where(*filters)
    ).one()
    users = session.exec(
        select(SocialUser)
        .where(*filters)
        .order_by(col(SocialUser.updated_at).desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return SocialUsersPublic(
        items=[_social_user_public(session, user) for user in users],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/users/{social_user_id}",
    dependencies=[Depends(require_permission("system:social-user:list"))],
    response_model=SocialUserPublic,
)
def read_social_user(
    tenant_context: CurrentTenant, session: SessionDep, social_user_id: uuid.UUID
) -> SocialUserPublic:
    return _social_user_public(
        session,
        _get_social_user(session, tenant_context.tenant_id, social_user_id),
    )


@router.post(
    "/users/{social_user_id}/bind",
    dependencies=[Depends(require_permission("system:social-user:list"))],
    response_model=SocialUserPublic,
)
def bind_social_user(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    social_user_id: uuid.UUID,
    body: SocialUserBind,
) -> SocialUserPublic:
    social_user = _get_social_user(session, tenant_context.tenant_id, social_user_id)
    membership = session.exec(
        select(TenantMembership)
        .join(User, User.id == TenantMembership.user_id)
        .where(
            TenantMembership.user_id == body.user_id,
            TenantMembership.tenant_id == tenant_context.tenant_id,
            TenantMembership.is_active,
            User.is_active,
        )
    ).first()
    if not membership:
        raise HTTPException(status_code=400, detail="Target user is invalid")
    conflict = session.exec(
        select(SocialUser).where(
            SocialUser.tenant_id == tenant_context.tenant_id,
            SocialUser.type == social_user.type,
            SocialUser.user_id == body.user_id,
            SocialUser.id != social_user.id,
        )
    ).first()
    if conflict:
        raise HTTPException(
            status_code=409,
            detail="Target user already has a social account for this platform",
        )
    social_user.user_id = body.user_id
    social_user.updated_at = get_datetime_utc()
    session.add(social_user)
    session.commit()
    session.refresh(social_user)
    return _social_user_public(session, social_user)


@router.post(
    "/users/{social_user_id}/unbind",
    dependencies=[Depends(require_permission("system:social-user:list"))],
    response_model=SocialUserPublic,
)
def unbind_social_user(
    *, session: SessionDep, tenant_context: CurrentTenant, social_user_id: uuid.UUID
) -> SocialUserPublic:
    social_user = _get_social_user(session, tenant_context.tenant_id, social_user_id)
    social_user.user_id = None
    social_user.updated_at = get_datetime_utc()
    session.add(social_user)
    session.commit()
    session.refresh(social_user)
    return _social_user_public(session, social_user)


class AiplusSyncRequest(BaseModel):
    base_url: str
    agent_id: str
    agent_secret: str
    aiplus_tenant_id: int = 1
    dry_run: bool = False


class AiplusSyncResponse(BaseModel):
    total: int
    linked: int
    already_linked: int
    not_found: int
    skipped: int
    failed: int
    details: list[dict[str, str]]
    dry_run: bool


@router.post(
    "/aiplus/sync-identities",
    response_model=AiplusSyncResponse,
    dependencies=[Depends(require_permission("system:social-client:sync"))],
)
def sync_aiplus_identities(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    body: AiplusSyncRequest,
) -> AiplusSyncResponse:
    """一次性把 OA 绑定按 username 对齐到 AI+ 19 位用户 ID。

    只补 `aiplus` binding，不建号、不改租户成员资格。凭据写入连接配置后
    可重复执行；已对齐的用户会被跳过。
    """
    from app.platform.application.aiplus_identity_sync import (
        ensure_aiplus_connection,
    )
    from app.platform.application.aiplus_identity_sync import (
        sync_aiplus_identities as run_sync,
    )
    from app.platform.infra.aiplus_directory import AiplusDirectoryClient

    if not body.base_url.startswith(("http://", "https://")):
        raise HTTPException(status_code=422, detail="Invalid AI+ base URL")
    connection = ensure_aiplus_connection(
        session,
        tenant_id=tenant_context.tenant_id,
        base_url=body.base_url,
        agent_id=body.agent_id,
        agent_secret=body.agent_secret,
        aiplus_tenant_id=body.aiplus_tenant_id,
    )
    client = AiplusDirectoryClient(connection)
    try:
        report = run_sync(
            session,
            tenant_id=tenant_context.tenant_id,
            aiplus_client=client,
            dry_run=body.dry_run,
        )
    finally:
        client.close()
    return AiplusSyncResponse(
        **report.as_dict(), dry_run=body.dry_run
    )


@router.get(
    "/aiplus/identities",
    dependencies=[Depends(require_permission("system:social-client:list"))],
)
def list_aiplus_identities(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    page: int = 1,
    page_size: int = 20,
) -> dict[str, object]:
    """列出 AI+ 绑定结果，便于核对落库情况。"""
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    connection = session.exec(
        select(SocialClient).where(
            SocialClient.code == "aiplus",
            SocialClient.tenant_id == tenant_context.tenant_id,
        )
    ).first()
    if connection is None:
        return {"items": [], "total": 0, "page": page, "page_size": page_size}
    filters = (
        ExternalObjectBinding.connection_id == connection.id,
        ExternalObjectBinding.tenant_id == tenant_context.tenant_id,
        ExternalObjectBinding.object_type == "user",
    )
    total = session.exec(
        select(func.count()).select_from(ExternalObjectBinding).where(*filters)
    ).one()
    rows = session.exec(
        select(ExternalObjectBinding)
        .where(*filters)
        .order_by(col(ExternalObjectBinding.status), ExternalObjectBinding.user_no)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [
            {
                "external_id": row.external_id,
                "internal_id": str(row.internal_id) if row.internal_id else None,
                "user_no": row.user_no,
                "external_username": row.external_username,
                "email": row.email,
                "display_name": row.display_name,
                "status": row.status,
                "reason_code": row.reason_code,
            }
            for row in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }
