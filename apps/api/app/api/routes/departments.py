import uuid
from collections.abc import Sequence
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlmodel import col, func, select

from app.api.deps import (
    CurrentTenant,
    SessionDep,
    normalize_pagination,
    require_permission,
)
from app.core.clock import get_datetime_utc
from app.modules.outbox import enqueue_event
from app.modules.platform_events import DepartmentArchivedV1
from app.platform.core.authorization_models import (
    Department,
    DepartmentCreate,
    DepartmentPublic,
    DepartmentsPublic,
    DepartmentUpdate,
)
from app.platform.core.identity_models import User
from app.platform.core.tenancy_models import TenantMembership

router = APIRouter(prefix="/departments", tags=["departments"])


def is_descendant_department(
    *,
    session: SessionDep,
    tenant_id: uuid.UUID,
    department_id: uuid.UUID,
    possible_descendant_id: uuid.UUID,
) -> bool:
    current_id: uuid.UUID | None = possible_descendant_id
    visited: set[uuid.UUID] = set()
    while current_id:
        if current_id == department_id:
            return True
        if current_id in visited:
            return True
        visited.add(current_id)
        current = session.exec(
            select(Department).where(
                Department.id == current_id,
                Department.tenant_id == tenant_id,
            )
        ).first()
        current_id = current.parent_id if current else None
    return False


def build_departments_public(
    *, session: SessionDep, departments: Sequence[Department]
) -> list[DepartmentPublic]:
    leader_ids = {
        department.leader_user_id
        for department in departments
        if department.leader_user_id is not None
    }
    leaders_by_id: dict[uuid.UUID, User] = {}
    if leader_ids:
        leaders = session.exec(select(User).where(col(User.id).in_(leader_ids))).all()
        leaders_by_id = {leader.id: leader for leader in leaders}

    result: list[DepartmentPublic] = []
    for department in departments:
        leader = (
            leaders_by_id.get(department.leader_user_id)
            if department.leader_user_id is not None
            else None
        )
        result.append(
            DepartmentPublic.model_validate(
                department,
                update={
                    "leader_name": leader.full_name if leader else None,
                    "leader_email": leader.email if leader else None,
                },
            )
        )
    return result


def build_department_public(
    *, session: SessionDep, department: Department
) -> DepartmentPublic:
    return build_departments_public(session=session, departments=[department])[0]


def ensure_active_department_leader(
    *, session: SessionDep, tenant_id: uuid.UUID, leader_user_id: uuid.UUID
) -> None:
    membership = session.exec(
        select(TenantMembership)
        .join(User, User.id == TenantMembership.user_id)
        .where(
            TenantMembership.user_id == leader_user_id,
            TenantMembership.tenant_id == tenant_id,
            TenantMembership.is_active,
            User.is_active,
        )
    ).first()
    if membership is None:
        raise HTTPException(status_code=400, detail="Leader user does not exist")


def get_department_or_404(
    *, session: SessionDep, tenant_id: uuid.UUID, department_id: uuid.UUID
) -> Department:
    department = session.exec(
        select(Department).where(
            Department.id == department_id,
            Department.tenant_id == tenant_id,
            Department.archived_at.is_(None),
        )
    ).first()
    if department is None:
        raise HTTPException(status_code=404, detail="Department not found")
    return department


@router.get(
    "",
    dependencies=[Depends(require_permission("system:department:list"))],
    response_model=DepartmentsPublic,
)
def read_departments(
    session: SessionDep,
    tenant_context: CurrentTenant,
    page: int = 1,
    page_size: int = 200,
    keyword: str | None = None,
) -> Any:
    page, page_size = normalize_pagination(
        page=page, page_size=page_size, max_page_size=500
    )
    filters = [
        Department.tenant_id == tenant_context.tenant_id,
        Department.archived_at.is_(None),
    ]
    if keyword:
        pattern = f"%{keyword}%"
        filters.append(
            (col(Department.name).ilike(pattern))
            | (col(Department.code).ilike(pattern))
            | (col(Department.remark).ilike(pattern))
        )

    count_statement = select(func.count()).select_from(Department)
    if filters:
        count_statement = count_statement.where(*filters)
    count = session.exec(count_statement).one()

    statement = select(Department)
    if filters:
        statement = statement.where(*filters)
    statement = (
        statement.order_by(col(Department.sort), col(Department.created_at).desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    departments = session.exec(statement).all()
    return DepartmentsPublic(
        items=build_departments_public(session=session, departments=departments),
        total=count,
        page=page,
        page_size=page_size,
    )


@router.post(
    "",
    dependencies=[Depends(require_permission("system:department:create"))],
    response_model=DepartmentPublic,
)
def create_department(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    department_in: DepartmentCreate,
) -> Any:
    if department_in.parent_id:
        get_department_or_404(
            session=session,
            tenant_id=tenant_context.tenant_id,
            department_id=department_in.parent_id,
        )
    if department_in.leader_user_id:
        ensure_active_department_leader(
            session=session,
            tenant_id=tenant_context.tenant_id,
            leader_user_id=department_in.leader_user_id,
        )

    existing_department = session.exec(
        select(Department).where(
            Department.tenant_id == tenant_context.tenant_id,
            Department.code == department_in.code,
        )
    ).first()
    if existing_department:
        raise HTTPException(status_code=409, detail="Department code already exists")

    department = Department.model_validate(
        department_in,
        update={"tenant_id": tenant_context.tenant_id},
    )
    session.add(department)
    session.commit()
    session.refresh(department)
    return build_department_public(session=session, department=department)


@router.patch(
    "/{department_id}",
    dependencies=[Depends(require_permission("system:department:update"))],
    response_model=DepartmentPublic,
)
def update_department(
    *,
    session: SessionDep,
    department_id: uuid.UUID,
    department_in: DepartmentUpdate,
    tenant_context: CurrentTenant,
) -> Any:
    department = get_department_or_404(
        session=session,
        tenant_id=tenant_context.tenant_id,
        department_id=department_id,
    )
    from app.platform.application.directory_ownership import (
        ensure_directory_fields_writable,
        record_directory_local_state,
    )

    ensure_directory_fields_writable(
        session, tenant_context.tenant_id, "department", department_id,
        department_in.model_dump(exclude_unset=True), department.model_dump(),
    )
    record_directory_local_state(
        session, tenant_context.tenant_id, "department", department_id,
        department_in.model_dump(exclude_unset=True),
    )
    if department_in.parent_id == department_id:
        raise HTTPException(
            status_code=400, detail="Department cannot be its own parent"
        )
    if department_in.parent_id:
        get_department_or_404(
            session=session,
            tenant_id=tenant_context.tenant_id,
            department_id=department_in.parent_id,
        )
    if department_in.parent_id and is_descendant_department(
        session=session,
        tenant_id=tenant_context.tenant_id,
        department_id=department_id,
        possible_descendant_id=department_in.parent_id,
    ):
        raise HTTPException(
            status_code=400, detail="Department parent cannot be a child"
        )
    if department_in.leader_user_id:
        ensure_active_department_leader(
            session=session,
            tenant_id=tenant_context.tenant_id,
            leader_user_id=department_in.leader_user_id,
        )
    if department_in.code and department_in.code != department.code:
        existing_department = session.exec(
            select(Department).where(
                Department.tenant_id == tenant_context.tenant_id,
                Department.code == department_in.code,
            )
        ).first()
        if existing_department:
            raise HTTPException(
                status_code=409, detail="Department code already exists"
            )

    department.sqlmodel_update(department_in.model_dump(exclude_unset=True))
    department.updated_at = get_datetime_utc()
    session.add(department)
    session.commit()
    session.refresh(department)
    return build_department_public(session=session, department=department)


@router.delete(
    "/{department_id}",
    dependencies=[Depends(require_permission("system:department:delete"))],
    status_code=204,
)
def delete_department(
    *,
    session: SessionDep,
    tenant_context: CurrentTenant,
    department_id: uuid.UUID,
) -> Response:
    department = get_department_or_404(
        session=session,
        tenant_id=tenant_context.tenant_id,
        department_id=department_id,
    )
    from app.platform.application.directory_ownership import (
        ensure_directory_object_not_managed,
    )

    ensure_directory_object_not_managed(
        session, tenant_context.tenant_id, "department", department_id,
    )

    child_department = session.exec(
        select(Department).where(
            Department.tenant_id == tenant_context.tenant_id,
            Department.parent_id == department_id,
            Department.archived_at.is_(None),
        )
    ).first()
    if child_department:
        raise HTTPException(status_code=400, detail="Department has child departments")

    bound_user = session.exec(
        select(TenantMembership).where(
            TenantMembership.tenant_id == tenant_context.tenant_id,
            TenantMembership.department_id == department_id,
            TenantMembership.is_active,
        )
    ).first()
    if bound_user:
        raise HTTPException(status_code=400, detail="Department has users")

    now = get_datetime_utc()
    department.is_active = False
    department.archived_at = now
    department.updated_at = now
    session.add(department)
    enqueue_event(
        session=session,
        module_code="platform",
        event_type="platform.department.archived",
        tenant_id=tenant_context.tenant_id,
        aggregate_id=str(department.id),
        payload=DepartmentArchivedV1(
            department_id=department.id,
            tenant_id=tenant_context.tenant_id,
            name=department.name,
        ).model_dump(mode="json"),
        allow_zero_subscribers=True,
    )
    session.commit()
    return Response(status_code=204)
