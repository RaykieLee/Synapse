import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Header, HTTPException, Response
from sqlalchemy import text
from sqlmodel import Session, and_, col, func, or_, select

from app.api.deps import (
    CurrentTenant,
    CurrentUser,
    SessionDep,
    normalize_pagination,
)
from app.core.clock import get_datetime_utc
from app.core.tenancy import get_active_tenant_membership
from app.modules.access import evaluate_module_access
from app.modules.outbox import enqueue_event
from app.modules.platform_events import (
    WorkspaceArchivedV1,
    WorkspaceMemberRevokedV1,
)
from app.platform.application.workspace_member_organization import (
    add_organization_members,
    read_organization,
)
from app.platform.core.identity_models import User
from app.platform.core.tenancy_models import TenantMembership
from app.platform.core.workspace_models import (
    Workspace,
    WorkspaceCreate,
    WorkspaceMemberBatchAdd,
    WorkspaceMemberBatchResult,
    WorkspaceMemberCandidatePublic,
    WorkspaceMemberCandidatesPublic,
    WorkspaceMemberOrganization,
    WorkspaceMemberPublic,
    WorkspaceMembership,
    WorkspaceMembershipStatus,
    WorkspaceMembersPublic,
    WorkspaceMemberUpsert,
    WorkspacePublic,
    WorkspaceRole,
    WorkspacesPublic,
    WorkspaceStatus,
    WorkspaceTransferOwnershipRequest,
    WorkspaceUpdate,
)
from app.platform.workspace_uow import WorkspaceUnitOfWork

router = APIRouter(prefix="/workspaces", tags=["workspaces"])

OptionalWorkspaceHeader = Annotated[str | None, Header(alias="X-Workspace-ID")]


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _ensure_header_matches_path(
    *, x_workspace_id: str | None, workspace_id: uuid.UUID
) -> None:
    raw = (x_workspace_id or "").strip()
    if not raw:
        return
    try:
        header_uuid = uuid.UUID(raw)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Workspace context does not match request path",
        )
    if header_uuid != workspace_id:
        raise HTTPException(
            status_code=400,
            detail="Workspace context does not match request path",
        )


def _get_workspace_and_membership(
    *,
    session: Session,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    required_roles: set[WorkspaceRole] | None = None,
    lock_workspace: bool = False,
) -> tuple[Workspace, WorkspaceMembership]:
    statement = select(Workspace).where(
        Workspace.id == workspace_id,
        Workspace.tenant_id == tenant_id,
    )
    if lock_workspace:
        statement = statement.with_for_update()
    workspace = session.exec(statement).first()
    if workspace is None:
        raise HTTPException(status_code=404, detail="Workspace not found")

    membership = session.exec(
        select(WorkspaceMembership).where(
            WorkspaceMembership.workspace_id == workspace.id,
            WorkspaceMembership.tenant_id == tenant_id,
            WorkspaceMembership.user_id == user_id,
        )
    ).first()
    if membership is None or membership.status != WorkspaceMembershipStatus.ACTIVE:
        raise HTTPException(
            status_code=403,
            detail="Current user does not have active access to this workspace",
        )
    if required_roles is not None and membership.role not in required_roles:
        raise HTTPException(
            status_code=403,
            detail="The user doesn't have enough privileges",
        )
    return workspace, membership


def _count_active_owners(
    *, session: Session, tenant_id: uuid.UUID, workspace_id: uuid.UUID
) -> int:
    return int(
        session.exec(
            select(func.count())
            .select_from(WorkspaceMembership)
            .where(
                WorkspaceMembership.tenant_id == tenant_id,
                WorkspaceMembership.workspace_id == workspace_id,
                WorkspaceMembership.role == WorkspaceRole.OWNER,
                WorkspaceMembership.status == WorkspaceMembershipStatus.ACTIVE,
            )
        ).one()
    )


def _count_active_members(
    *, session: Session, tenant_id: uuid.UUID, workspace_id: uuid.UUID
) -> int:
    return int(
        session.exec(
            select(func.count())
            .select_from(WorkspaceMembership)
            .where(
                WorkspaceMembership.tenant_id == tenant_id,
                WorkspaceMembership.workspace_id == workspace_id,
                WorkspaceMembership.status == WorkspaceMembershipStatus.ACTIVE,
            )
        ).one()
    )


def _items_module_enabled(session: Session, tenant_id: uuid.UUID) -> bool:
    if not evaluate_module_access(
        session=session,
        tenant_id=tenant_id,
        module_code="items",
    ).allowed:
        return False
    exists = session.exec(text("SELECT to_regclass('items.item') IS NOT NULL")).one()
    return bool(exists[0])


def _count_workspace_items(
    *,
    session: Session,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    items_enabled: bool,
) -> int | None:
    if not items_enabled:
        return None
    with WorkspaceUnitOfWork(
        session=session,
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        privileged=True,
    ):
        row = session.connection().execute(
            text(
                "SELECT COUNT(*) FROM items.item "
                "WHERE tenant_id = :tenant_id AND workspace_id = :workspace_id"
            ),
            {
                "tenant_id": str(tenant_id),
                "workspace_id": str(workspace_id),
            },
        )
        return int(row.scalar_one())


def _build_workspace_public(
    *,
    session: Session,
    workspace: Workspace,
    my_role: WorkspaceRole,
    items_enabled: bool,
) -> WorkspacePublic:
    return WorkspacePublic(
        id=workspace.id,
        tenant_id=workspace.tenant_id,
        slug=workspace.slug,
        name=workspace.name,
        icon=workspace.icon,
        description=workspace.description,
        status=workspace.status,
        is_default=workspace.is_default,
        settings_json=workspace.settings_json or {},
        my_role=my_role,
        member_count=_count_active_members(
            session=session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.id,
        ),
        active_owner_count=_count_active_owners(
            session=session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.id,
        ),
        item_count=_count_workspace_items(
            session=session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.id,
            items_enabled=items_enabled,
        ),
        created_by=workspace.created_by,
        created_at=workspace.created_at,
        updated_at=workspace.updated_at,
    )


def _build_member_public(
    membership: WorkspaceMembership, user: User
) -> WorkspaceMemberPublic:
    return WorkspaceMemberPublic(
        id=membership.id,
        workspace_id=membership.workspace_id,
        tenant_id=membership.tenant_id,
        user_id=membership.user_id,
        email=user.email,
        full_name=user.full_name,
        role=membership.role,
        status=membership.status,
        joined_at=membership.joined_at,
        created_at=membership.created_at,
        updated_at=membership.updated_at,
    )


@router.get("", response_model=WorkspacesPublic)
def list_workspaces(
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    page: int = 1,
    page_size: int = 20,
    include_archived: bool = False,
    keyword: str | None = None,
) -> Any:
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    filters = [
        Workspace.tenant_id == tenant_context.tenant_id,
        WorkspaceMembership.tenant_id == tenant_context.tenant_id,
        WorkspaceMembership.user_id == current_user.id,
        WorkspaceMembership.status == WorkspaceMembershipStatus.ACTIVE,
    ]
    if include_archived:
        filters.append(
            or_(
                Workspace.status == WorkspaceStatus.ACTIVE,
                and_(
                    Workspace.status == WorkspaceStatus.ARCHIVED,
                    col(WorkspaceMembership.role).in_(
                        [WorkspaceRole.OWNER, WorkspaceRole.ADMIN]
                    ),
                ),
            )
        )
    else:
        filters.append(Workspace.status == WorkspaceStatus.ACTIVE)

    if keyword and keyword.strip():
        escaped = _escape_like(keyword.strip())
        pattern = f"%{escaped}%"
        filters.append(
            or_(
                col(Workspace.name).ilike(pattern, escape="\\"),
                col(Workspace.slug).ilike(pattern, escape="\\"),
            )
        )

    total = int(
        session.exec(
            select(func.count())
            .select_from(Workspace)
            .join(
                WorkspaceMembership,
                WorkspaceMembership.workspace_id == Workspace.id,
            )
            .where(*filters)
        ).one()
    )

    rows = session.exec(
        select(Workspace, WorkspaceMembership)
        .join(
            WorkspaceMembership,
            WorkspaceMembership.workspace_id == Workspace.id,
        )
        .where(*filters)
        .order_by(
            col(Workspace.is_default).desc(),
            col(Workspace.created_at).asc(),
            col(Workspace.id).asc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    items_enabled = _items_module_enabled(session, tenant_context.tenant_id)
    return WorkspacesPublic(
        items=[
            _build_workspace_public(
                session=session,
                workspace=workspace,
                my_role=membership.role,
                items_enabled=items_enabled,
            )
            for workspace, membership in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=WorkspacePublic)
def create_workspace(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    body: WorkspaceCreate,
) -> Any:
    existing = session.exec(
        select(Workspace).where(
            Workspace.tenant_id == tenant_context.tenant_id,
            Workspace.slug == body.slug,
        )
    ).first()
    if existing is not None:
        raise HTTPException(status_code=409, detail="Workspace slug already exists")

    now = get_datetime_utc()
    workspace = Workspace(
        tenant_id=tenant_context.tenant_id,
        slug=body.slug,
        name=body.name.strip(),
        icon=body.icon,
        description=body.description,
        status=WorkspaceStatus.ACTIVE,
        is_default=False,
        settings_json=dict(body.settings_json),
        created_by=current_user.id,
        created_at=now,
        updated_at=now,
    )
    session.add(workspace)
    session.flush()
    membership = WorkspaceMembership(
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace.id,
        user_id=current_user.id,
        role=WorkspaceRole.OWNER,
        status=WorkspaceMembershipStatus.ACTIVE,
        joined_at=now,
        created_at=now,
        updated_at=now,
    )
    session.add(membership)
    session.commit()
    session.refresh(workspace)
    items_enabled = _items_module_enabled(session, tenant_context.tenant_id)
    return _build_workspace_public(
        session=session,
        workspace=workspace,
        my_role=membership.role,
        items_enabled=items_enabled,
    )


@router.get("/{workspace_id}", response_model=WorkspacePublic)
def read_workspace(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> Any:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    workspace, membership = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
    )
    items_enabled = _items_module_enabled(session, tenant_context.tenant_id)
    return _build_workspace_public(
        session=session,
        workspace=workspace,
        my_role=membership.role,
        items_enabled=items_enabled,
    )


@router.patch("/{workspace_id}", response_model=WorkspacePublic)
def update_workspace(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    body: WorkspaceUpdate,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> Any:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    workspace, membership = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
        required_roles={WorkspaceRole.OWNER, WorkspaceRole.ADMIN},
    )
    update_data = body.model_dump(exclude_unset=True)
    if (
        workspace.status == WorkspaceStatus.ARCHIVED
        and update_data.get("status") != WorkspaceStatus.ACTIVE
    ):
        raise HTTPException(status_code=409, detail="Workspace is archived")

    if "name" in update_data and update_data["name"] is not None:
        update_data["name"] = update_data["name"].strip()
    previous_status = workspace.status
    workspace.sqlmodel_update(update_data)
    workspace.updated_at = get_datetime_utc()
    session.add(workspace)
    if (
        previous_status != WorkspaceStatus.ARCHIVED
        and workspace.status == WorkspaceStatus.ARCHIVED
    ):
        enqueue_event(
            session=session,
            module_code="platform",
            event_type="platform.workspace.archived",
            tenant_id=tenant_context.tenant_id,
            aggregate_id=str(workspace.id),
            payload=WorkspaceArchivedV1(
                workspace_id=workspace.id,
                tenant_id=tenant_context.tenant_id,
                slug=workspace.slug,
            ).model_dump(mode="json"),
            allow_zero_subscribers=True,
        )
    session.commit()
    session.refresh(workspace)
    items_enabled = _items_module_enabled(session, tenant_context.tenant_id)
    return _build_workspace_public(
        session=session,
        workspace=workspace,
        my_role=membership.role,
        items_enabled=items_enabled,
    )


@router.get("/{workspace_id}/members", response_model=WorkspaceMembersPublic)
def list_workspace_members(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    page: int = 1,
    page_size: int = 20,
    status: WorkspaceMembershipStatus | None = None,
    keyword: str | None = None,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> Any:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    workspace, _ = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
    )

    filters = [
        WorkspaceMembership.tenant_id == tenant_context.tenant_id,
        WorkspaceMembership.workspace_id == workspace.id,
    ]
    if status is not None:
        filters.append(WorkspaceMembership.status == status)
    else:
        filters.append(WorkspaceMembership.status != WorkspaceMembershipStatus.REMOVED)

    if keyword and keyword.strip():
        escaped = _escape_like(keyword.strip())
        pattern = f"%{escaped}%"
        filters.append(
            or_(
                col(User.email).ilike(pattern, escape="\\"),
                col(User.full_name).ilike(pattern, escape="\\"),
            )
        )

    total = int(
        session.exec(
            select(func.count())
            .select_from(WorkspaceMembership)
            .join(User, User.id == WorkspaceMembership.user_id)
            .where(*filters)
        ).one()
    )
    rows = session.exec(
        select(WorkspaceMembership, User)
        .join(User, User.id == WorkspaceMembership.user_id)
        .where(*filters)
        .order_by(
            col(WorkspaceMembership.created_at).asc(),
            col(WorkspaceMembership.id).asc(),
        )
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return WorkspaceMembersPublic(
        items=[_build_member_public(member, user) for member, user in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/{workspace_id}/member-candidates",
    response_model=WorkspaceMemberCandidatesPublic,
)
def list_workspace_member_candidates(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    page: int = 1,
    page_size: int = 20,
    keyword: str | None = None,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> Any:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    page, page_size = normalize_pagination(page=page, page_size=page_size)
    workspace, _ = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
        required_roles={WorkspaceRole.OWNER, WorkspaceRole.ADMIN},
    )

    filters = [
        TenantMembership.tenant_id == tenant_context.tenant_id,
        TenantMembership.is_active,
        User.is_active,
    ]
    if keyword and keyword.strip():
        escaped = _escape_like(keyword.strip())
        pattern = f"%{escaped}%"
        filters.append(
            or_(
                col(User.email).ilike(pattern, escape="\\"),
                col(User.full_name).ilike(pattern, escape="\\"),
            )
        )

    total = int(
        session.exec(
            select(func.count())
            .select_from(User)
            .join(TenantMembership, TenantMembership.user_id == User.id)
            .where(*filters)
        ).one()
    )

    rows = session.exec(
        select(User, WorkspaceMembership)
        .join(TenantMembership, TenantMembership.user_id == User.id)
        .outerjoin(
            WorkspaceMembership,
            and_(
                WorkspaceMembership.user_id == User.id,
                WorkspaceMembership.workspace_id == workspace.id,
                WorkspaceMembership.tenant_id == tenant_context.tenant_id,
            ),
        )
        .where(*filters)
        .order_by(col(User.email).asc(), col(User.id).asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()

    return WorkspaceMemberCandidatesPublic(
        items=[
            WorkspaceMemberCandidatePublic(
                user_id=user.id,
                email=user.email,
                full_name=user.full_name,
                avatar_url=user.avatar_url,
                existing_role=membership.role if membership is not None else None,
                existing_status=membership.status if membership is not None else None,
            )
            for user, membership in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/{workspace_id}/member-organization", response_model=WorkspaceMemberOrganization
)
def read_workspace_member_organization(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> WorkspaceMemberOrganization:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    workspace, _ = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
        required_roles={WorkspaceRole.OWNER, WorkspaceRole.ADMIN},
    )
    if workspace.status != WorkspaceStatus.ACTIVE:
        raise HTTPException(status_code=409, detail="Workspace is archived")
    return read_organization(session, workspace)


@router.post("/{workspace_id}/members/batch", response_model=WorkspaceMemberBatchResult)
def batch_add_workspace_members(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    body: WorkspaceMemberBatchAdd,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> WorkspaceMemberBatchResult:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    workspace, _ = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
        required_roles={WorkspaceRole.OWNER, WorkspaceRole.ADMIN},
        lock_workspace=True,
    )
    if workspace.status != WorkspaceStatus.ACTIVE:
        raise HTTPException(status_code=409, detail="Workspace is archived")
    result = add_organization_members(session, workspace, body)
    session.commit()
    return result


@router.put("/{workspace_id}/members/{user_id}", response_model=WorkspaceMemberPublic)
def upsert_workspace_member(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    body: WorkspaceMemberUpsert,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> Any:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    workspace, actor_membership = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
        required_roles={WorkspaceRole.OWNER, WorkspaceRole.ADMIN},
        lock_workspace=True,
    )
    if workspace.status != WorkspaceStatus.ACTIVE:
        raise HTTPException(status_code=409, detail="Workspace is archived")

    target_user = session.get(User, user_id)
    if target_user is None or not target_user.is_active:
        raise HTTPException(
            status_code=409,
            detail="Target user does not have an active tenant membership",
        )
    target_tenant_membership = get_active_tenant_membership(
        session=session,
        user_id=user_id,
        tenant_id=tenant_context.tenant_id,
    )
    if target_tenant_membership is None:
        raise HTTPException(
            status_code=409,
            detail="Target user does not have an active tenant membership",
        )

    existing = session.exec(
        select(WorkspaceMembership).where(
            WorkspaceMembership.workspace_id == workspace.id,
            WorkspaceMembership.tenant_id == tenant_context.tenant_id,
            WorkspaceMembership.user_id == user_id,
        )
    ).first()

    target_status = body.status or WorkspaceMembershipStatus.ACTIVE
    if actor_membership.role != WorkspaceRole.OWNER:
        if body.role == WorkspaceRole.OWNER or (
            existing is not None and existing.role == WorkspaceRole.OWNER
        ):
            raise HTTPException(
                status_code=403,
                detail="The user doesn't have enough privileges",
            )

    if (
        existing is not None
        and existing.role == WorkspaceRole.OWNER
        and existing.status == WorkspaceMembershipStatus.ACTIVE
        and (
            body.role != WorkspaceRole.OWNER
            or target_status != WorkspaceMembershipStatus.ACTIVE
        )
    ):
        if (
            _count_active_owners(
                session=session,
                tenant_id=tenant_context.tenant_id,
                workspace_id=workspace.id,
            )
            <= 1
        ):
            raise HTTPException(
                status_code=409,
                detail="Workspace must retain at least one active owner",
            )

    now = get_datetime_utc()
    was_active_non_viewer = (
        existing is not None
        and existing.status == WorkspaceMembershipStatus.ACTIVE
        and existing.role != WorkspaceRole.VIEWER
    )
    if existing is None:
        existing = WorkspaceMembership(
            tenant_id=tenant_context.tenant_id,
            workspace_id=workspace.id,
            user_id=user_id,
            role=body.role,
            status=target_status,
            joined_at=now,
            created_at=now,
            updated_at=now,
        )
    else:
        if (
            existing.status == WorkspaceMembershipStatus.REMOVED
            and target_status == WorkspaceMembershipStatus.ACTIVE
        ):
            existing.joined_at = now
        existing.role = body.role
        existing.status = target_status
        existing.updated_at = now
    session.add(existing)
    if was_active_non_viewer and (
        target_status != WorkspaceMembershipStatus.ACTIVE
        or body.role == WorkspaceRole.VIEWER
    ):
        enqueue_event(
            session=session,
            module_code="platform",
            event_type="platform.workspace_member.revoked",
            tenant_id=tenant_context.tenant_id,
            aggregate_id=f"{workspace.id}:{user_id}",
            payload=WorkspaceMemberRevokedV1(
                workspace_id=workspace.id,
                tenant_id=tenant_context.tenant_id,
                user_id=user_id,
                reason="role_downgraded_or_deactivated",
            ).model_dump(mode="json"),
            allow_zero_subscribers=True,
        )
    session.commit()
    session.refresh(existing)
    return _build_member_public(existing, target_user)


@router.delete("/{workspace_id}/members/{user_id}", status_code=204)
def remove_workspace_member(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> Response:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    workspace, actor_membership = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
        required_roles={WorkspaceRole.OWNER, WorkspaceRole.ADMIN},
        lock_workspace=True,
    )
    if workspace.status != WorkspaceStatus.ACTIVE:
        raise HTTPException(status_code=409, detail="Workspace is archived")

    membership = session.exec(
        select(WorkspaceMembership).where(
            WorkspaceMembership.workspace_id == workspace.id,
            WorkspaceMembership.tenant_id == tenant_context.tenant_id,
            WorkspaceMembership.user_id == user_id,
            WorkspaceMembership.status != WorkspaceMembershipStatus.REMOVED,
        )
    ).first()
    if membership is None:
        raise HTTPException(status_code=404, detail="Workspace member not found")

    if (
        membership.role == WorkspaceRole.OWNER
        and actor_membership.role != WorkspaceRole.OWNER
    ):
        raise HTTPException(
            status_code=403,
            detail="The user doesn't have enough privileges",
        )

    if (
        membership.role == WorkspaceRole.OWNER
        and membership.status == WorkspaceMembershipStatus.ACTIVE
        and _count_active_owners(
            session=session,
            tenant_id=tenant_context.tenant_id,
            workspace_id=workspace.id,
        )
        <= 1
    ):
        raise HTTPException(
            status_code=409,
            detail="Workspace must retain at least one active owner",
        )

    membership.status = WorkspaceMembershipStatus.REMOVED
    membership.updated_at = get_datetime_utc()
    session.add(membership)
    enqueue_event(
        session=session,
        module_code="platform",
        event_type="platform.workspace_member.revoked",
        tenant_id=tenant_context.tenant_id,
        aggregate_id=f"{workspace.id}:{user_id}",
        payload=WorkspaceMemberRevokedV1(
            workspace_id=workspace.id,
            tenant_id=tenant_context.tenant_id,
            user_id=user_id,
            reason="member_removed",
        ).model_dump(mode="json"),
        allow_zero_subscribers=True,
    )
    session.commit()
    return Response(status_code=204)


@router.post("/{workspace_id}/transfer-ownership", response_model=WorkspacePublic)
def transfer_workspace_ownership(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    tenant_context: CurrentTenant,
    workspace_id: uuid.UUID,
    body: WorkspaceTransferOwnershipRequest,
    x_workspace_id: OptionalWorkspaceHeader = None,
) -> Any:
    _ensure_header_matches_path(
        x_workspace_id=x_workspace_id, workspace_id=workspace_id
    )
    workspace, actor_membership = _get_workspace_and_membership(
        session=session,
        tenant_id=tenant_context.tenant_id,
        workspace_id=workspace_id,
        user_id=current_user.id,
        required_roles={WorkspaceRole.OWNER},
        lock_workspace=True,
    )
    if workspace.status != WorkspaceStatus.ACTIVE:
        raise HTTPException(status_code=409, detail="Workspace is archived")
    if body.new_owner_user_id == current_user.id:
        raise HTTPException(
            status_code=400,
            detail="New owner must be a different active member",
        )

    target_user = session.get(User, body.new_owner_user_id)
    if target_user is None or not target_user.is_active:
        raise HTTPException(
            status_code=409,
            detail="Target user does not have an active tenant membership",
        )
    if (
        get_active_tenant_membership(
            session=session,
            user_id=body.new_owner_user_id,
            tenant_id=tenant_context.tenant_id,
        )
        is None
    ):
        raise HTTPException(
            status_code=409,
            detail="Target user does not have an active tenant membership",
        )

    target_membership = session.exec(
        select(WorkspaceMembership).where(
            WorkspaceMembership.workspace_id == workspace.id,
            WorkspaceMembership.tenant_id == tenant_context.tenant_id,
            WorkspaceMembership.user_id == body.new_owner_user_id,
            WorkspaceMembership.status == WorkspaceMembershipStatus.ACTIVE,
        )
    ).first()
    if target_membership is None:
        raise HTTPException(
            status_code=400,
            detail="Target user must be an active member of this workspace",
        )

    now = get_datetime_utc()
    target_membership.role = WorkspaceRole.OWNER
    target_membership.updated_at = now
    actor_membership.role = WorkspaceRole.ADMIN
    actor_membership.updated_at = now
    session.add(target_membership)
    session.add(actor_membership)
    session.commit()
    session.refresh(workspace)
    items_enabled = _items_module_enabled(session, tenant_context.tenant_id)
    return _build_workspace_public(
        session=session,
        workspace=workspace,
        my_role=actor_membership.role,
        items_enabled=items_enabled,
    )
