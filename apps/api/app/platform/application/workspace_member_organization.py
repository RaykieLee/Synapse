import uuid

from sqlalchemy import Uuid, any_, literal
from sqlalchemy.dialects.postgresql import ARRAY, insert
from sqlmodel import Session, and_, col, func, or_, select

from app.core.clock import get_datetime_utc
from app.platform.core.authorization_models import Department
from app.platform.core.external_identity_models import ExternalDepartmentMembership
from app.platform.core.identity_models import User
from app.platform.core.tenancy_models import Tenant, TenantMembership
from app.platform.core.workspace_models import (
    Workspace,
    WorkspaceMemberBatchAdd,
    WorkspaceMemberBatchResult,
    WorkspaceMemberOrganization,
    WorkspaceMembership,
    WorkspaceMembershipStatus,
    WorkspaceOrganizationDepartment,
    WorkspaceOrganizationMember,
    WorkspaceRole,
)


def _active_people(tenant_id: uuid.UUID):
    return (
        TenantMembership.tenant_id == tenant_id,
        col(TenantMembership.is_active).is_(True),
        col(User.is_active).is_(True),
    )


def _can_rejoin():
    return and_(
        WorkspaceMembership.status == WorkspaceMembershipStatus.REMOVED,
        WorkspaceMembership.role != WorkspaceRole.OWNER,
    )


def read_organization(
    session: Session, workspace: Workspace
) -> WorkspaceMemberOrganization:
    tenant_id = workspace.tenant_id
    name = session.exec(select(Tenant.name).where(Tenant.id == tenant_id)).one()
    departments = session.exec(
        select(Department.id, Department.parent_id, Department.name)
        .where(
            Department.tenant_id == tenant_id,
            col(Department.archived_at).is_(None),
        )
        .order_by(col(Department.sort), col(Department.name), col(Department.id))
    ).all()
    people = session.exec(
        select(User.id, User.email, User.full_name, TenantMembership.department_id)
        .select_from(TenantMembership)
        .join(User, User.id == TenantMembership.user_id)
        .outerjoin(
            WorkspaceMembership,
            and_(
                WorkspaceMembership.tenant_id == tenant_id,
                WorkspaceMembership.workspace_id == workspace.id,
                WorkspaceMembership.user_id == TenantMembership.user_id,
            ),
        )
        .where(
            *_active_people(tenant_id),
            or_(col(WorkspaceMembership.id).is_(None), _can_rejoin()),
        )
        .order_by(col(User.full_name), col(User.email), col(User.id))
    ).all()
    department_ids = {department_id for department_id, _, _ in departments}
    assignments: dict[uuid.UUID, set[uuid.UUID]] = {
        user_id: {primary_id}
        if primary_id is not None and primary_id in department_ids
        else set()
        for user_id, _, _, primary_id in people
    }
    if assignments and department_ids:
        secondary = session.exec(
            select(
                ExternalDepartmentMembership.user_id,
                ExternalDepartmentMembership.department_id,
            ).where(ExternalDepartmentMembership.tenant_id == tenant_id)
        ).all()
        for user_id, department_id in secondary:
            if user_id in assignments and department_id in department_ids:
                assignments[user_id].add(department_id)
    return WorkspaceMemberOrganization(
        name=name,
        departments=[
            WorkspaceOrganizationDepartment(
                id=department_id, parent_id=parent_id, name=label
            )
            for department_id, parent_id, label in departments
        ],
        members=[
            WorkspaceOrganizationMember(
                user_id=user_id,
                email=email,
                full_name=full_name,
                department_ids=sorted(assignments[user_id]),
            )
            for user_id, email, full_name, _ in people
        ],
    )


def add_organization_members(
    session: Session,
    workspace: Workspace,
    selection: WorkspaceMemberBatchAdd,
) -> WorkspaceMemberBatchResult:
    now = get_datetime_utc()
    status = WorkspaceMembershipStatus.ACTIVE.value
    user_ids = literal(list(selection.user_ids), type_=ARRAY(Uuid()))
    rows = (
        select(
            func.gen_random_uuid(),
            TenantMembership.tenant_id,
            literal(workspace.id),
            TenantMembership.user_id,
            literal(selection.role),
            literal(status),
            literal(now),
            literal(now),
            literal(now),
        )
        .select_from(TenantMembership)
        .join(User, User.id == TenantMembership.user_id)
        .where(
            *_active_people(workspace.tenant_id),
            TenantMembership.user_id == any_(user_ids),
        )
        .order_by(col(TenantMembership.user_id))
        .with_for_update(read=True, of=(TenantMembership, User))
    )
    statement = insert(WorkspaceMembership).from_select(
        (
            "id",
            "tenant_id",
            "workspace_id",
            "user_id",
            "role",
            "status",
            "joined_at",
            "created_at",
            "updated_at",
        ),
        rows,
    )
    statement = statement.on_conflict_do_update(
        constraint="uq_workspacemembership_workspace_user",
        set_={
            "role": selection.role,
            "status": status,
            "joined_at": now,
            "updated_at": now,
        },
        where=_can_rejoin(),
    ).returning(col(WorkspaceMembership.user_id))
    added = len(session.execute(statement).all())
    return WorkspaceMemberBatchResult(
        added=added, skipped=len(selection.user_ids) - added
    )
