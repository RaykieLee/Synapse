import uuid

from fastapi.testclient import TestClient
from sqlmodel import Session, col, select

from app import crud
from app.core.config import settings
from app.core.tenancy import DEFAULT_TENANT_ID
from app.platform.core.authorization_models import Department
from app.platform.core.external_identity_models import ExternalDepartmentMembership
from app.platform.core.identity_models import SocialClient, User, UserCreate
from app.platform.core.tenancy_models import Tenant, TenantMembership
from app.platform.core.workspace_models import (
    Workspace,
    WorkspaceMembership,
    WorkspaceMembershipStatus,
    WorkspaceRole,
)
from tests.utils.user import user_authentication_headers
from tests.utils.utils import random_email, random_lower_string


def test_workspace_organization_adds_all_selected_eligible_people(
    client: TestClient, db: Session, superuser_token_headers: dict[str, str]
) -> None:
    suffix = uuid.uuid4().hex[:10]
    workspaces = f"{settings.API_V1_STR}/workspaces"
    created = client.post(
        workspaces,
        headers=superuser_token_headers,
        json={"name": "Organization import", "slug": f"org-{suffix}"},
    )
    assert created.status_code == 200, created.text
    workspace_id = uuid.UUID(created.json()["id"])
    path = f"{workspaces}/{workspace_id}"
    parent = Department(name="Test company", code=f"company-{suffix}")
    other_tenant = Tenant(name="Another company", code=f"other-{suffix}")
    source = SocialClient(
        name="Organization fixture",
        code=f"org-{suffix}",
        protocol="oidc",
        social_type="keycloak",
        client_id="fixture",
        user_type="system",
    )
    db.add_all([parent, other_tenant, source])
    db.flush()
    child = Department(
        name="Child department", code=f"child-{suffix}", parent_id=parent.id
    )
    foreign = Department(
        name="Outside the tenant", code=f"foreign-{suffix}", tenant_id=other_tenant.id
    )
    db.add_all([child, foreign])
    db.flush()

    people = [
        User(
            email=f"org-{suffix}-{index}@example.com",
            full_name=f"Person {index}",
            hashed_password="!",
        )
        for index in range(653)
    ]
    suspended, inactive, tenant_inactive, outsider = [
        User(email=random_email(), hashed_password="!") for _ in range(4)
    ]
    inactive.is_active = False
    db.add_all([*people, suspended, inactive, tenant_inactive, outsider])
    db.flush()
    people_ids = {person.id for person in people}
    db.add_all(
        [
            TenantMembership(
                user_id=person.id,
                tenant_id=DEFAULT_TENANT_ID,
                department_id=child.id if index != 0 else None,
            )
            for index, person in enumerate(people)
        ]
    )
    db.add_all(
        [
            TenantMembership(user_id=suspended.id, tenant_id=DEFAULT_TENANT_ID),
            TenantMembership(user_id=inactive.id, tenant_id=DEFAULT_TENANT_ID),
            TenantMembership(
                user_id=tenant_inactive.id, tenant_id=DEFAULT_TENANT_ID, is_active=False
            ),
            TenantMembership(
                user_id=outsider.id, tenant_id=other_tenant.id, department_id=foreign.id
            ),
        ]
    )
    db.flush()
    secondary = ExternalDepartmentMembership(
        connection_id=source.id,
        department_id=parent.id,
        user_id=people[1].id,
        tenant_id=DEFAULT_TENANT_ID,
    )
    db.add(secondary)
    db.add_all(
        [
            WorkspaceMembership(
                workspace_id=workspace_id,
                user_id=suspended.id,
                status=WorkspaceMembershipStatus.SUSPENDED,
            ),
            WorkspaceMembership(
                workspace_id=workspace_id,
                user_id=people[-1].id,
                status=WorkspaceMembershipStatus.REMOVED,
            ),
        ]
    )
    db.commit()
    membership_path = f"{path}/members/batch"
    viewer_password = random_lower_string()
    viewer = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=viewer_password),
    )
    owner_id = db.exec(
        select(WorkspaceMembership.user_id).where(
            WorkspaceMembership.workspace_id == workspace_id,
            WorkspaceMembership.role == WorkspaceRole.OWNER,
        )
    ).one()
    db.add(
        WorkspaceMembership(
            workspace_id=workspace_id, user_id=viewer.id, role=WorkspaceRole.VIEWER
        )
    )
    db.commit()
    viewer_headers = user_authentication_headers(
        client=client, email=viewer.email, password=viewer_password
    )
    try:
        read = client.get(
            f"{path}/member-organization", headers=superuser_token_headers
        )
        assert read.status_code == 200, read.text
        tree = read.json()
        assert str(foreign.id) not in {
            department["id"] for department in tree["departments"]
        }
        assert next(
            dept for dept in tree["departments"] if dept["id"] == str(child.id)
        )["parent_id"] == str(parent.id)
        candidates = {item["user_id"]: item for item in tree["members"]}
        assert {str(user_id) for user_id in people_ids} <= candidates.keys()
        assert candidates[str(people[0].id)]["department_ids"] == []
        assert set(candidates[str(people[1].id)]["department_ids"]) == {
            str(parent.id),
            str(child.id),
        }
        excluded = [
            owner_id,
            viewer.id,
            suspended.id,
            inactive.id,
            tenant_inactive.id,
            outsider.id,
        ]
        assert not set(map(str, excluded)).intersection(candidates)

        assert (
            client.get(
                f"{path}/member-organization", headers=viewer_headers
            ).status_code
            == 403
        )
        selection = {
            "user_ids": [*map(str, people_ids), *map(str, excluded), str(people[0].id)],
            "role": "viewer",
        }
        assert (
            client.post(
                membership_path, headers=viewer_headers, json=selection
            ).status_code
            == 403
        )
        forbidden_role = client.post(
            membership_path,
            headers=superuser_token_headers,
            json={**selection, "role": "owner"},
        )
        assert forbidden_role.status_code == 422
        mismatch = client.post(
            membership_path,
            headers={**superuser_token_headers, "X-Workspace-ID": str(uuid.uuid4())},
            json=selection,
        )
        assert mismatch.status_code == 400

        added = client.post(
            membership_path, headers=superuser_token_headers, json=selection
        )
        assert added.status_code == 200, added.text
        assert added.json() == {"added": 653, "skipped": len(excluded)}
        repeat = client.post(
            membership_path,
            headers=superuser_token_headers,
            json={**selection, "role": "admin"},
        )
        assert repeat.status_code == 200, repeat.text
        assert repeat.json() == {"added": 0, "skipped": 653 + len(excluded)}
        db.expire_all()
        members = db.exec(
            select(WorkspaceMembership).where(
                WorkspaceMembership.workspace_id == workspace_id
            )
        ).all()
        actual = {row.user_id: (row.role, row.status) for row in members}
        assert all(
            actual[user_id] == (WorkspaceRole.VIEWER, WorkspaceMembershipStatus.ACTIVE)
            for user_id in people_ids
        )
        assert actual[owner_id] == (
            WorkspaceRole.OWNER,
            WorkspaceMembershipStatus.ACTIVE,
        )
        assert actual[suspended.id] == (
            WorkspaceRole.MEMBER,
            WorkspaceMembershipStatus.SUSPENDED,
        )
        assert (
            outsider.id not in actual
            and inactive.id not in actual
            and tenant_inactive.id not in actual
        )
    finally:
        db.rollback()
        workspace = db.get(Workspace, workspace_id)
        if workspace is not None:
            db.delete(workspace)
        db.delete(secondary)
        db.flush()
        people_to_remove = people_ids | {
            viewer.id,
            suspended.id,
            inactive.id,
            tenant_inactive.id,
            outsider.id,
        }
        for user in db.exec(
            select(User).where(col(User.id).in_(people_to_remove))
        ).all():
            db.delete(user)
        db.flush()
        db.delete(child)
        db.delete(foreign)
        db.delete(source)
        db.flush()
        db.delete(parent)
        db.delete(other_tenant)
        db.commit()
