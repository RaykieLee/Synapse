import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlmodel import Session, col, func, select

from app.api.deps import (
    CurrentTenant,
    CurrentUser,
    SessionDep,
    normalize_pagination,
    require_permission,
    user_has_permission,
)
from app.core.data_permissions import build_owner_data_scope_filter
from app.platform.application.directory_sync import (
    DirectorySyncRequestError,
    enqueue_directory_retry,
    enqueue_directory_sync,
)
from app.platform.core.directory_schemas import (
    DirectoryMetadataPublic,
    DirectorySourcePublic,
    DirectorySyncAccepted,
    DirectorySyncItemPublic,
    DirectorySyncItemsPublic,
    DirectorySyncRequest,
    DirectorySyncRunPublic,
    DirectorySyncRunsPublic,
    DirectoryUserDetailPublic,
)
from app.platform.core.external_identity_models import (
    DirectorySyncItem,
    DirectorySyncRun,
    ExternalDepartmentMembership,
    ExternalObjectBinding,
    ExternalPostMembership,
)
from app.platform.core.identity_models import SocialClient, User
from app.platform.core.tenancy_models import TenantMembership

router = APIRouter(prefix="/social", tags=["directory-sync"])


@router.get(
    "/directory/connections",
    dependencies=[Depends(require_permission("system:user:list"))],
)
def list_directory_connections(
    session: SessionDep, tenant_context: CurrentTenant
) -> list[dict[str, str]]:
    connections = session.exec(
        select(SocialClient)
        .where(
            SocialClient.tenant_id == tenant_context.tenant_id,
            SocialClient.protocol == "oidc",
        )
        .order_by(SocialClient.name)
    ).all()
    return [
        {"id": str(connection.id), "name": connection.name}
        for connection in connections
    ]


@router.post(
    "/clients/{connection_id}/sync-runs",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=DirectorySyncAccepted,
    dependencies=[Depends(require_permission("system:social-client:sync"))],
)
def create_directory_sync_run(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    current_user: CurrentUser,
    connection_id: uuid.UUID,
    request: DirectorySyncRequest,
) -> DirectorySyncAccepted:
    connection = _get_connection(session, tenant_context.tenant_id, connection_id)
    try:
        run = enqueue_directory_sync(
            session,
            connection,
            mode=request.mode,
            preview_id=request.preview_id,
            idempotency_key=request.idempotency_key,
            initiated_by=current_user.id,
        )
    except DirectorySyncRequestError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from None
    session.commit()
    return DirectorySyncAccepted.model_validate(run)


@router.get(
    "/clients/{connection_id}/sync-runs",
    response_model=DirectorySyncRunsPublic,
    dependencies=[Depends(require_permission("system:social-client:list"))],
)
def list_directory_sync_runs(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    connection_id: uuid.UUID,
    page: int = 1,
    page_size: int = 20,
) -> DirectorySyncRunsPublic:
    _get_connection(session, tenant_context.tenant_id, connection_id)
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    filters = (
        DirectorySyncRun.connection_id == connection_id,
        DirectorySyncRun.tenant_id == tenant_context.tenant_id,
    )
    total = session.exec(
        select(func.count()).select_from(DirectorySyncRun).where(*filters)
    ).one()
    runs = session.exec(
        select(DirectorySyncRun)
        .where(*filters)
        .order_by(col(DirectorySyncRun.created_at).desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return DirectorySyncRunsPublic(
        items=[DirectorySyncRunPublic.model_validate(run) for run in runs],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/clients/{connection_id}/sync-runs/{run_id}",
    response_model=DirectorySyncRunPublic,
    dependencies=[Depends(require_permission("system:social-client:list"))],
)
def read_directory_sync_run(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    connection_id: uuid.UUID,
    run_id: uuid.UUID,
) -> DirectorySyncRunPublic:
    run = _get_run(session, tenant_context.tenant_id, connection_id, run_id)
    return DirectorySyncRunPublic.model_validate(run)


@router.get(
    "/clients/{connection_id}/sync-runs/{run_id}/items",
    response_model=DirectorySyncItemsPublic,
    dependencies=[Depends(require_permission("system:social-client:list"))],
)
def list_directory_sync_items(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    connection_id: uuid.UUID,
    run_id: uuid.UUID,
    page: int = 1,
    page_size: int = 50,
) -> DirectorySyncItemsPublic:
    _get_run(session, tenant_context.tenant_id, connection_id, run_id)
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    filters = (
        DirectorySyncItem.run_id == run_id,
        DirectorySyncItem.tenant_id == tenant_context.tenant_id,
    )
    total = session.exec(
        select(func.count()).select_from(DirectorySyncItem).where(*filters)
    ).one()
    items = session.exec(
        select(DirectorySyncItem)
        .where(*filters)
        .order_by(DirectorySyncItem.object_type, DirectorySyncItem.external_id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return DirectorySyncItemsPublic(
        items=[DirectorySyncItemPublic.model_validate(item) for item in items],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/clients/{connection_id}/sync-runs/{run_id}/retry",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=DirectorySyncAccepted,
    dependencies=[Depends(require_permission("system:social-client:sync"))],
)
def retry_directory_sync_run(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    current_user: CurrentUser,
    connection_id: uuid.UUID,
    run_id: uuid.UUID,
    idempotency_key: str | None = None,
) -> DirectorySyncAccepted:
    connection = _get_connection(session, tenant_context.tenant_id, connection_id)
    original = _get_run(session, tenant_context.tenant_id, connection_id, run_id)
    failed_items = session.exec(
        select(DirectorySyncItem).where(
            DirectorySyncItem.run_id == original.id,
            DirectorySyncItem.tenant_id == tenant_context.tenant_id,
            DirectorySyncItem.status == "failed",
        )
    ).all()
    try:
        retry = enqueue_directory_retry(
            session,
            connection,
            original,
            failed_items=failed_items,
            idempotency_key=idempotency_key,
            initiated_by=current_user.id,
        )
    except DirectorySyncRequestError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from None
    session.commit()
    return DirectorySyncAccepted.model_validate(retry)


@router.get("/directory/metadata", response_model=DirectoryMetadataPublic)
def read_directory_metadata(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    current_user: CurrentUser,
    object_type: str,
    internal_ids: str,
) -> DirectoryMetadataPublic:
    permission_codes = {
        "user": "system:user:list",
        "department": "system:department:list",
        "post": "system:post:list",
    }
    permission = permission_codes.get(object_type)
    if permission is None:
        raise HTTPException(status_code=422, detail="Unsupported directory object type")
    if not user_has_permission(
        session=session,
        current_user=current_user,
        tenant_id=tenant_context.tenant_id,
        permission_code=permission,
    ):
        raise HTTPException(
            status_code=403, detail="The user doesn't have enough privileges"
        )
    ids = _parse_ids(internal_ids)
    if not ids:
        return DirectoryMetadataPublic(items=[])
    if object_type == "user":
        ids = list(
            session.exec(
                select(User.id)
                .join(
                    TenantMembership,
                    TenantMembership.user_id == User.id,
                )
                .where(
                    User.id.in_(ids),
                    TenantMembership.tenant_id == tenant_context.tenant_id,
                    build_owner_data_scope_filter(
                        session=session,
                        current_user=current_user,
                        tenant_id=tenant_context.tenant_id,
                        owner_id_column=User.id,
                    ),
                )
            ).all()
        )
    rows = session.exec(
        select(ExternalObjectBinding, SocialClient.name)
        .join(
            SocialClient,
            (SocialClient.id == ExternalObjectBinding.connection_id)
            & (SocialClient.tenant_id == ExternalObjectBinding.tenant_id),
        )
        .where(
            ExternalObjectBinding.tenant_id == tenant_context.tenant_id,
            ExternalObjectBinding.object_type == object_type,
            ExternalObjectBinding.internal_id.in_(ids),
        )
    ).all()
    return DirectoryMetadataPublic(
        items=[
            _source_public(binding, connection_name)
            for binding, connection_name in rows
        ]
    )


@router.get("/directory/users/{user_id}", response_model=DirectoryUserDetailPublic)
def read_directory_user_detail(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    user_id: uuid.UUID,
    current_user: User = Depends(require_permission("system:user:list")),
) -> DirectoryUserDetailPublic:
    membership = session.exec(
        select(TenantMembership).where(
            TenantMembership.user_id == user_id,
            TenantMembership.tenant_id == tenant_context.tenant_id,
        )
    ).first()
    if membership is None:
        raise HTTPException(status_code=404, detail="User not found")
    allowed = session.exec(
        select(User.id).where(
            User.id == user_id,
            build_owner_data_scope_filter(
                session=session,
                current_user=current_user,
                tenant_id=tenant_context.tenant_id,
                owner_id_column=User.id,
            ),
        )
    ).first()
    if allowed is None:
        raise HTTPException(
            status_code=403, detail="The user is outside the current data scope"
        )
    department_rows = session.exec(
        select(ExternalDepartmentMembership, ExternalObjectBinding, SocialClient.name)
        .join(
            ExternalObjectBinding,
            (
                ExternalObjectBinding.connection_id
                == ExternalDepartmentMembership.connection_id
            )
            & (
                ExternalObjectBinding.internal_id
                == ExternalDepartmentMembership.department_id
            )
            & (
                ExternalObjectBinding.tenant_id
                == ExternalDepartmentMembership.tenant_id
            )
            & (ExternalObjectBinding.object_type == "department"),
        )
        .join(
            SocialClient,
            (SocialClient.id == ExternalObjectBinding.connection_id)
            & (SocialClient.tenant_id == ExternalObjectBinding.tenant_id),
        )
        .where(
            ExternalDepartmentMembership.tenant_id == tenant_context.tenant_id,
            ExternalDepartmentMembership.user_id == user_id,
        )
    ).all()
    post_rows = session.exec(
        select(ExternalPostMembership, ExternalObjectBinding, SocialClient.name)
        .join(
            ExternalObjectBinding,
            (
                ExternalObjectBinding.connection_id
                == ExternalPostMembership.connection_id
            )
            & (ExternalObjectBinding.internal_id == ExternalPostMembership.post_id)
            & (ExternalObjectBinding.tenant_id == ExternalPostMembership.tenant_id)
            & (ExternalObjectBinding.object_type == "post"),
        )
        .join(
            SocialClient,
            (SocialClient.id == ExternalObjectBinding.connection_id)
            & (SocialClient.tenant_id == ExternalObjectBinding.tenant_id),
        )
        .where(
            ExternalPostMembership.tenant_id == tenant_context.tenant_id,
            ExternalPostMembership.user_id == user_id,
        )
    ).all()
    _ = current_user
    return DirectoryUserDetailPublic(
        user_id=user_id,
        departments=[
            _source_public(binding, name) for _, binding, name in department_rows
        ],
        posts=[_source_public(binding, name) for _, binding, name in post_rows],
    )


def _get_connection(
    session: Session, tenant_id: uuid.UUID, connection_id: uuid.UUID
) -> SocialClient:
    connection = session.exec(
        select(SocialClient).where(
            SocialClient.id == connection_id,
            SocialClient.tenant_id == tenant_id,
        )
    ).first()
    if connection is None:
        raise HTTPException(status_code=404, detail="Connection not found")
    return connection


def _get_run(
    session: Session,
    tenant_id: uuid.UUID,
    connection_id: uuid.UUID,
    run_id: uuid.UUID,
) -> DirectorySyncRun:
    run = session.exec(
        select(DirectorySyncRun).where(
            DirectorySyncRun.id == run_id,
            DirectorySyncRun.connection_id == connection_id,
            DirectorySyncRun.tenant_id == tenant_id,
        )
    ).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Sync run not found")
    return run


def _source_public(
    binding: ExternalObjectBinding, connection_name: str
) -> DirectorySourcePublic:
    return DirectorySourcePublic(
        id=binding.id,
        connection_id=binding.connection_id,
        connection_name=connection_name,
        object_type=binding.object_type,
        external_id=binding.external_id,
        internal_id=binding.internal_id,
        identity_id=binding.identity_id,
        user_no=binding.user_no,
        external_username=binding.external_username,
        email=binding.email,
        display_name=binding.display_name,
        external_enabled=binding.external_enabled,
        source_managed=binding.source_managed,
        status=binding.status,
        reason_code=binding.reason_code,
        last_seen_at=binding.last_seen_at,
    )


def _parse_ids(value: str) -> list[uuid.UUID]:
    result: list[uuid.UUID] = []
    for raw in value.split(",")[:200]:
        try:
            result.append(uuid.UUID(raw.strip()))
        except ValueError:
            raise HTTPException(
                status_code=422, detail="Invalid object identifier"
            ) from None
    return result
