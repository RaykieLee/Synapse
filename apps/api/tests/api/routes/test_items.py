import uuid

from fastapi.testclient import TestClient
from sqlmodel import Session, col, delete, select

from app import crud
from app.core.config import settings
from app.core.tenancy import DEFAULT_TENANT_ID
from app.models import (
    DataScope,
    Department,
    Menu,
    Role,
    RoleDataScopeDepartment,
    RoleMenu,
    Tenant,
    TenantMembership,
    User,
    UserCreate,
    UserRole,
    Workspace,
    WorkspaceMembership,
    WorkspaceMembershipStatus,
    WorkspaceRole,
    WorkspaceStatus,
)
from app.modules.items.infrastructure.models import Item
from app.platform.tenant_uow import PlatformTenantUnitOfWork
from app.platform.workspace_uow import WorkspaceUnitOfWork
from tests.utils.item import create_random_item, get_default_workspace_id
from tests.utils.user import user_authentication_headers
from tests.utils.utils import random_email, random_lower_string


def _with_workspace(
    headers: dict[str, str], workspace_id: uuid.UUID
) -> dict[str, str]:
    return {**headers, "X-Workspace-ID": str(workspace_id)}


def _ensure_workspace_member(
    db: Session,
    *,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    user_id: uuid.UUID,
    role: WorkspaceRole = WorkspaceRole.MEMBER,
) -> WorkspaceMembership:
    with PlatformTenantUnitOfWork(db, tenant_id, privileged=True):
        existing = db.exec(
            select(WorkspaceMembership).where(
                WorkspaceMembership.workspace_id == workspace_id,
                WorkspaceMembership.user_id == user_id,
            )
        ).first()
        if existing is None:
            existing = WorkspaceMembership(
                tenant_id=tenant_id,
                workspace_id=workspace_id,
                user_id=user_id,
                role=role,
                status=WorkspaceMembershipStatus.ACTIVE,
            )
        else:
            existing.role = role
            existing.status = WorkspaceMembershipStatus.ACTIVE
        db.add(existing)
        db.commit()
        db.refresh(existing)
        return existing


def test_build_manifest(client: TestClient) -> None:
    response = client.get(f"{settings.API_V1_STR}/platform/modules/manifest")

    assert response.status_code == 200
    content = response.json()
    assert content["edition"] == "items"
    assert [module["code"] for module in content["modules"]] == [
        "platform",
        "items",
    ]
    assert content["manifest_digest"].startswith("sha256:")


def test_items_require_workspace_context_header(
    client: TestClient, superuser_token_headers: dict[str, str]
) -> None:
    missing_response = client.get(
        f"{settings.API_V1_STR}/items",
        headers=superuser_token_headers,
    )
    assert missing_response.status_code == 400
    assert missing_response.json()["code"] == "WORKSPACE_CONTEXT_REQUIRED"

    malformed_response = client.get(
        f"{settings.API_V1_STR}/items",
        headers={**superuser_token_headers, "X-Workspace-ID": "not-a-uuid"},
    )
    assert malformed_response.status_code == 404
    assert malformed_response.json()["code"] == "WORKSPACE_NOT_FOUND"


def test_create_item(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    data = {"title": "Foo", "description": "Fighters"}
    response = client.post(
        f"{settings.API_V1_STR}/items",
        headers=_with_workspace(superuser_token_headers, ws_id),
        json=data,
    )
    assert response.status_code == 200
    content = response.json()
    assert content["title"] == data["title"]
    assert content["description"] == data["description"]
    assert content["workspace_id"] == str(ws_id)
    assert "id" in content
    assert "owner_id" in content
    assert "created_at" in content
    assert "updated_at" in content


def test_read_item(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    item = create_random_item(db, workspace_id=ws_id)
    response = client.get(
        f"{settings.API_V1_STR}/items/{item.id}",
        headers=_with_workspace(superuser_token_headers, ws_id),
    )
    assert response.status_code == 200
    content = response.json()
    assert content["title"] == item.title
    assert content["description"] == item.description
    assert content["id"] == str(item.id)
    assert content["owner_id"] == str(item.owner_id)
    assert content["workspace_id"] == str(ws_id)


def test_read_item_not_found(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    response = client.get(
        f"{settings.API_V1_STR}/items/{uuid.uuid4()}",
        headers=_with_workspace(superuser_token_headers, ws_id),
    )
    assert response.status_code == 404
    content = response.json()
    assert content["code"] == "NOT_FOUND"
    assert content["message"] == "Item not found"


def test_read_item_not_enough_permissions(
    client: TestClient, normal_user_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    normal_user = db.exec(
        select(User).where(User.email == settings.EMAIL_TEST_USER)
    ).one()
    _ensure_workspace_member(
        db,
        tenant_id=DEFAULT_TENANT_ID,
        workspace_id=ws_id,
        user_id=normal_user.id,
        role=WorkspaceRole.MEMBER,
    )
    item = create_random_item(db, workspace_id=ws_id)
    response = client.get(
        f"{settings.API_V1_STR}/items/{item.id}",
        headers=_with_workspace(normal_user_token_headers, ws_id),
    )
    assert response.status_code == 403
    content = response.json()
    assert content["code"] == "ITEM_FORBIDDEN"
    assert content["message"] == "Not enough permissions"


def test_read_items(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    create_random_item(db, workspace_id=ws_id)
    create_random_item(db, workspace_id=ws_id)
    response = client.get(
        f"{settings.API_V1_STR}/items",
        headers=_with_workspace(superuser_token_headers, ws_id),
    )
    assert response.status_code == 200
    content = response.json()
    assert len(content["items"]) >= 2
    assert "total" in content
    assert content["page"] == 1
    assert content["page_size"] == 20


def test_export_items(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    response = client.get(
        f"{settings.API_V1_STR}/items/export",
        headers=_with_workspace(superuser_token_headers, ws_id),
    )
    assert response.status_code == 200
    assert "text/csv" in response.headers["content-type"]
    assert "title" in response.text


def test_import_items(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    response = client.post(
        f"{settings.API_V1_STR}/items/import",
        headers=_with_workspace(superuser_token_headers, ws_id),
        files={"file": ("items.csv", "title,description\n导入资源,描述\n,缺少标题\n")},
    )
    assert response.status_code == 200
    content = response.json()
    assert content["success"] == 1
    assert content["failed"] == 1
    assert content["errors"][0]["row"] == 3


def test_update_item(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    item = create_random_item(db, workspace_id=ws_id)
    data = {"title": "Updated title", "description": "Updated description"}
    response = client.patch(
        f"{settings.API_V1_STR}/items/{item.id}",
        headers=_with_workspace(superuser_token_headers, ws_id),
        json=data,
    )
    assert response.status_code == 200
    content = response.json()
    assert content["title"] == data["title"]
    assert content["description"] == data["description"]
    assert content["id"] == str(item.id)
    assert content["owner_id"] == str(item.owner_id)


def test_update_item_not_found(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    data = {"title": "Updated title", "description": "Updated description"}
    response = client.patch(
        f"{settings.API_V1_STR}/items/{uuid.uuid4()}",
        headers=_with_workspace(superuser_token_headers, ws_id),
        json=data,
    )
    assert response.status_code == 404
    content = response.json()
    assert content["code"] == "NOT_FOUND"
    assert content["message"] == "Item not found"


def test_update_item_not_enough_permissions(
    client: TestClient, normal_user_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    normal_user = db.exec(
        select(User).where(User.email == settings.EMAIL_TEST_USER)
    ).one()
    _ensure_workspace_member(
        db,
        tenant_id=DEFAULT_TENANT_ID,
        workspace_id=ws_id,
        user_id=normal_user.id,
        role=WorkspaceRole.MEMBER,
    )
    item = create_random_item(db, workspace_id=ws_id)
    data = {"title": "Updated title", "description": "Updated description"}
    response = client.patch(
        f"{settings.API_V1_STR}/items/{item.id}",
        headers=_with_workspace(normal_user_token_headers, ws_id),
        json=data,
    )
    assert response.status_code == 403
    content = response.json()
    assert content["code"] == "ITEM_FORBIDDEN"
    assert content["message"] == "Not enough permissions"


def test_delete_item(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    item = create_random_item(db, workspace_id=ws_id)
    response = client.delete(
        f"{settings.API_V1_STR}/items/{item.id}",
        headers=_with_workspace(superuser_token_headers, ws_id),
    )
    assert response.status_code == 204
    assert not response.content


def test_delete_item_not_found(
    client: TestClient, superuser_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    response = client.delete(
        f"{settings.API_V1_STR}/items/{uuid.uuid4()}",
        headers=_with_workspace(superuser_token_headers, ws_id),
    )
    assert response.status_code == 404
    content = response.json()
    assert content["code"] == "NOT_FOUND"
    assert content["message"] == "Item not found"


def test_delete_item_not_enough_permissions(
    client: TestClient, normal_user_token_headers: dict[str, str], db: Session
) -> None:
    ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    normal_user = db.exec(
        select(User).where(User.email == settings.EMAIL_TEST_USER)
    ).one()
    _ensure_workspace_member(
        db,
        tenant_id=DEFAULT_TENANT_ID,
        workspace_id=ws_id,
        user_id=normal_user.id,
        role=WorkspaceRole.MEMBER,
    )
    item = create_random_item(db, workspace_id=ws_id)
    response = client.delete(
        f"{settings.API_V1_STR}/items/{item.id}",
        headers=_with_workspace(normal_user_token_headers, ws_id),
    )
    assert response.status_code == 403
    content = response.json()
    assert content["code"] == "ITEM_FORBIDDEN"
    assert content["message"] == "Not enough permissions"


def test_items_viewer_is_read_only_and_archived_workspace_blocks_writes(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    ws_create = client.post(
        f"{settings.API_V1_STR}/workspaces",
        headers=superuser_token_headers,
        json={"slug": f"ro-{random_lower_string()[:8]}", "name": "ReadOnly Test"},
    )
    assert ws_create.status_code == 200
    ws_id = uuid.UUID(ws_create.json()["id"])

    password = random_lower_string()
    viewer = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=password),
    )
    viewer_headers = _with_workspace(
        user_authentication_headers(client=client, email=viewer.email, password=password),
        ws_id,
    )
    owner_headers = _with_workspace(superuser_token_headers, ws_id)

    try:
        add_member = client.put(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{viewer.id}",
            headers=superuser_token_headers,
            json={"role": "viewer"},
        )
        assert add_member.status_code == 200

        created = client.post(
            f"{settings.API_V1_STR}/items",
            headers=owner_headers,
            json={"title": "Owned item", "description": "ok"},
        )
        assert created.status_code == 200
        item_id = created.json()["id"]

        # Viewer can read list & export, cannot write
        assert client.get(f"{settings.API_V1_STR}/items", headers=viewer_headers).status_code == 200
        assert client.get(f"{settings.API_V1_STR}/items/export", headers=viewer_headers).status_code == 200
        create_denied = client.post(
            f"{settings.API_V1_STR}/items",
            headers=viewer_headers,
            json={"title": "Nope"},
        )
        assert create_denied.status_code == 403
        assert create_denied.json()["code"] == "USER_FORBIDDEN"

        patch_denied = client.patch(
            f"{settings.API_V1_STR}/items/{item_id}",
            headers=viewer_headers,
            json={"title": "Nope"},
        )
        assert patch_denied.status_code == 403
        assert patch_denied.json()["code"] == "USER_FORBIDDEN"

        delete_denied = client.delete(
            f"{settings.API_V1_STR}/items/{item_id}",
            headers=viewer_headers,
        )
        assert delete_denied.status_code == 403
        assert delete_denied.json()["code"] == "USER_FORBIDDEN"

        import_denied = client.post(
            f"{settings.API_V1_STR}/items/import",
            headers=viewer_headers,
            files={"file": ("items.csv", "title,description\nA,B\n")},
        )
        assert import_denied.status_code == 403
        assert import_denied.json()["code"] == "USER_FORBIDDEN"

        # Archive workspace: owner can still read, all writes return 409 WORKSPACE_INACTIVE
        archived = client.patch(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=superuser_token_headers,
            json={"status": WorkspaceStatus.ARCHIVED},
        )
        assert archived.status_code == 200
        assert archived.json()["status"] == "archived"

        assert client.get(f"{settings.API_V1_STR}/items", headers=owner_headers).status_code == 200
        assert client.get(f"{settings.API_V1_STR}/items/{item_id}", headers=owner_headers).status_code == 200

        for resp in (
            client.post(f"{settings.API_V1_STR}/items", headers=owner_headers, json={"title": "Blocked"}),
            client.patch(f"{settings.API_V1_STR}/items/{item_id}", headers=owner_headers, json={"title": "Blocked"}),
            client.delete(f"{settings.API_V1_STR}/items/{item_id}", headers=owner_headers),
            client.post(
                f"{settings.API_V1_STR}/items/import",
                headers=owner_headers,
                files={"file": ("items.csv", "title,description\nA,B\n")},
            ),
        ):
            assert resp.status_code == 409
            assert resp.json()["code"] == "WORKSPACE_INACTIVE"
    finally:
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            ws = db.get(Workspace, ws_id)
            if ws is not None:
                db.delete(ws)
                db.commit()
        user_row = db.get(User, viewer.id)
        if user_row is not None:
            db.delete(user_row)
            db.commit()


def test_items_are_isolated_between_workspaces_in_same_tenant(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    ws_a_resp = client.post(
        f"{settings.API_V1_STR}/workspaces",
        headers=superuser_token_headers,
        json={"slug": f"ws-a-{random_lower_string()[:8]}", "name": "Workspace A"},
    )
    ws_b_resp = client.post(
        f"{settings.API_V1_STR}/workspaces",
        headers=superuser_token_headers,
        json={"slug": f"ws-b-{random_lower_string()[:8]}", "name": "Workspace B"},
    )
    assert ws_a_resp.status_code == 200
    assert ws_b_resp.status_code == 200
    ws_a_id = uuid.UUID(ws_a_resp.json()["id"])
    ws_b_id = uuid.UUID(ws_b_resp.json()["id"])
    headers_a = _with_workspace(superuser_token_headers, ws_a_id)
    headers_b = _with_workspace(superuser_token_headers, ws_b_id)

    try:
        item_a = client.post(
            f"{settings.API_V1_STR}/items",
            headers=headers_a,
            json={"title": f"only-in-a-{random_lower_string()}", "description": "ws A"},
        )
        assert item_a.status_code == 200
        item_a_id = item_a.json()["id"]
        item_a_title = item_a.json()["title"]

        assert client.get(f"{settings.API_V1_STR}/items/{item_a_id}", headers=headers_a).status_code == 200
        assert client.get(f"{settings.API_V1_STR}/items/{item_a_id}", headers=headers_b).status_code == 404
        list_b = client.get(f"{settings.API_V1_STR}/items", headers=headers_b)
        assert list_b.status_code == 200
        assert item_a_id not in {item["id"] for item in list_b.json()["items"]}
        export_b = client.get(f"{settings.API_V1_STR}/items/export", headers=headers_b)
        assert export_b.status_code == 200
        assert item_a_title not in export_b.text
        assert (
            client.patch(
                f"{settings.API_V1_STR}/items/{item_a_id}",
                headers=headers_b,
                json={"title": "cross-ws"},
            ).status_code
            == 404
        )
        assert (
            client.delete(
                f"{settings.API_V1_STR}/items/{item_a_id}",
                headers=headers_b,
            ).status_code
            == 404
        )
    finally:
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            for ws_id in (ws_a_id, ws_b_id):
                ws = db.get(Workspace, ws_id)
                if ws is not None:
                    db.delete(ws)
            db.commit()


def test_items_are_isolated_between_tenants(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    default_ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    tenant = Tenant(
        code=f"tenant-{random_lower_string()}",
        name="Isolation test tenant",
    )
    db.add(tenant)
    db.commit()
    db.refresh(tenant)

    password = random_lower_string()
    user = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=password),
    )
    memberships = db.exec(
        select(TenantMembership).where(TenantMembership.user_id == user.id)
    ).all()
    for membership in memberships:
        membership.is_default = False
        db.add(membership)
    db.add(
        TenantMembership(
            user_id=user.id,
            tenant_id=tenant.id,
            is_default=True,
        )
    )
    with PlatformTenantUnitOfWork(db, tenant.id, privileged=True):
        tenant_workspace = Workspace(
            tenant_id=tenant.id,
            slug="default",
            name="Isolation workspace",
            is_default=True,
        )
        db.add(tenant_workspace)
        db.flush()
        db.add(
            WorkspaceMembership(
                tenant_id=tenant.id,
                workspace_id=tenant_workspace.id,
                user_id=user.id,
                role=WorkspaceRole.OWNER,
                status=WorkspaceMembershipStatus.ACTIVE,
            )
        )
        tenant_role = Role(
            tenant_id=tenant.id,
            code=f"item-user-{random_lower_string()}",
            name="Tenant item user",
        )
        db.add(tenant_role)
        db.flush()
        item_menus = db.exec(
            select(Menu).where(
                Menu.permission_code.in_(
                    {
                        "business:item:create",
                        "business:item:delete",
                        "business:item:list",
                        "business:item:update",
                    }
                )
            )
        ).all()
        db.add(
            UserRole(
                user_id=user.id,
                role_id=tenant_role.id,
                tenant_id=tenant.id,
            )
        )
        for menu in item_menus:
            db.add(RoleMenu(role_id=tenant_role.id, menu_id=menu.id))
        db.commit()
        tenant_ws_id = tenant_workspace.id
        tenant_role_id = tenant_role.id

    tenant_headers = _with_workspace(
        user_authentication_headers(client=client, email=user.email, password=password),
        tenant_ws_id,
    )
    superuser_ws_headers = _with_workspace(superuser_token_headers, default_ws_id)

    title = f"isolated-{random_lower_string()}"
    create_response = client.post(
        f"{settings.API_V1_STR}/items",
        headers=tenant_headers,
        json={"title": title, "description": "tenant boundary"},
    )
    assert create_response.status_code == 200
    item_id = create_response.json()["id"]
    assert create_response.json()["tenant_id"] == str(tenant.id)
    assert create_response.json()["workspace_id"] == str(tenant_ws_id)

    try:
        # Cross-tenant X-Workspace-ID returns 404 WORKSPACE_NOT_FOUND
        cross_ws_resp = client.get(
            f"{settings.API_V1_STR}/items",
            headers=_with_workspace(superuser_token_headers, tenant_ws_id),
        )
        assert cross_ws_resp.status_code == 404
        assert cross_ws_resp.json()["code"] == "WORKSPACE_NOT_FOUND"

        read_response = client.get(
            f"{settings.API_V1_STR}/items/{item_id}",
            headers=superuser_ws_headers,
        )
        assert read_response.status_code == 404

        list_response = client.get(
            f"{settings.API_V1_STR}/items",
            headers=superuser_ws_headers,
        )
        assert list_response.status_code == 200
        assert item_id not in {item["id"] for item in list_response.json()["items"]}

        export_response = client.get(
            f"{settings.API_V1_STR}/items/export",
            headers=superuser_ws_headers,
        )
        assert export_response.status_code == 200
        assert title not in export_response.text

        update_response = client.patch(
            f"{settings.API_V1_STR}/items/{item_id}",
            headers=superuser_ws_headers,
            json={"title": "cross-tenant update"},
        )
        assert update_response.status_code == 404

        delete_response = client.delete(
            f"{settings.API_V1_STR}/items/{item_id}",
            headers=superuser_ws_headers,
        )
        assert delete_response.status_code == 404
    finally:
        with WorkspaceUnitOfWork(db, tenant.id, tenant_ws_id, privileged=True):
            item = db.get(Item, uuid.UUID(item_id))
            if item is not None:
                db.delete(item)
                db.commit()
        db.delete(user)
        db.commit()
        with PlatformTenantUnitOfWork(db, tenant.id, privileged=True):
            role_row = db.get(Role, tenant_role_id)
            if role_row is not None:
                db.delete(role_row)
            ws_row = db.get(Workspace, tenant_ws_id)
            if ws_row is not None:
                db.delete(ws_row)
            db.commit()
        tenant_row = db.get(Tenant, tenant.id)
        if tenant_row is not None:
            db.delete(tenant_row)
            db.commit()


def test_item_data_scopes_and_role_unions(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    tenant = db.exec(select(Tenant).where(Tenant.code == "default")).one()
    ws_id = get_default_workspace_id(db, tenant.id)
    suffix = random_lower_string()
    root = Department(
        tenant_id=tenant.id,
        code=f"scope-root-{suffix}",
        name="Scope root",
    )
    child = Department(
        tenant_id=tenant.id,
        code=f"scope-child-{suffix}",
        name="Scope child",
    )
    custom = Department(
        tenant_id=tenant.id,
        code=f"scope-custom-{suffix}",
        name="Scope custom",
    )
    other = Department(
        tenant_id=tenant.id,
        code=f"scope-other-{suffix}",
        name="Scope other",
    )
    db.add_all([root, custom, other])
    db.flush()
    child.parent_id = root.id
    db.add(child)
    db.commit()

    password = random_lower_string()

    def create_scoped_user(label: str, department: Department):
        return crud.create_user(
            session=db,
            user_create=UserCreate(
                email=random_email(),
                password=password,
                full_name=label,
                department_id=department.id,
            ),
            tenant_id=tenant.id,
        )

    manager = create_scoped_user("scope-manager", root)
    same_department_user = create_scoped_user("scope-same", root)
    child_user = create_scoped_user("scope-child", child)
    custom_user = create_scoped_user("scope-custom", custom)
    other_user = create_scoped_user("scope-other", other)

    _ensure_workspace_member(
        db,
        tenant_id=tenant.id,
        workspace_id=ws_id,
        user_id=manager.id,
        role=WorkspaceRole.MEMBER,
    )

    role = Role(
        tenant_id=tenant.id,
        code=f"scope-role-{suffix}",
        name="Scope test role",
        data_scope=DataScope.SELF,
    )
    db.add(role)
    db.flush()
    item_menus = db.exec(
        select(Menu).where(
            Menu.permission_code.in_(
                {
                    "business:item:create",
                    "business:item:delete",
                    "business:item:list",
                    "business:item:update",
                }
            )
        )
    ).all()
    db.add(UserRole(user_id=manager.id, role_id=role.id, tenant_id=tenant.id))
    for menu in item_menus:
        db.add(RoleMenu(role_id=role.id, menu_id=menu.id))

    owners = {
        "self": manager,
        "same": same_department_user,
        "child": child_user,
        "custom": custom_user,
        "other": other_user,
    }
    with WorkspaceUnitOfWork(db, tenant.id, ws_id, privileged=True):
        items = {
            label: Item(
                title=f"scope-{label}-{suffix}",
                owner_id=owner.id,
                tenant_id=tenant.id,
                workspace_id=ws_id,
            )
            for label, owner in owners.items()
        }
        db.add_all(items.values())
        db.commit()

    headers = _with_workspace(
        user_authentication_headers(
            client=client,
            email=manager.email,
            password=password,
        ),
        ws_id,
    )
    superuser_ws_headers = _with_workspace(superuser_token_headers, ws_id)
    expected_by_scope = {
        DataScope.SELF: {"self"},
        DataScope.DEPARTMENT: {"self", "same"},
        DataScope.DEPARTMENT_AND_CHILDREN: {"self", "same", "child"},
        DataScope.CUSTOM: {"self", "custom"},
        DataScope.ALL: set(items),
    }

    try:
        for data_scope, expected_labels in expected_by_scope.items():
            role.data_scope = data_scope
            db.add(role)
            db.exec(
                delete(RoleDataScopeDepartment).where(
                    RoleDataScopeDepartment.role_id == role.id
                )
            )
            if data_scope == DataScope.CUSTOM:
                db.add(
                    RoleDataScopeDepartment(
                        role_id=role.id,
                        department_id=custom.id,
                        tenant_id=tenant.id,
                    )
                )
            db.commit()

            response = client.get(
                f"{settings.API_V1_STR}/items",
                headers=headers,
                params={"page_size": 100},
            )
            assert response.status_code == 200
            visible_ids = {item["id"] for item in response.json()["items"]}
            assert {
                label for label, item in items.items() if str(item.id) in visible_ids
            } == expected_labels

            export_response = client.get(
                f"{settings.API_V1_STR}/items/export", headers=headers
            )
            assert export_response.status_code == 200
            assert {
                label
                for label, item in items.items()
                if item.title in export_response.text
            } == expected_labels

        role.data_scope = DataScope.DEPARTMENT_AND_CHILDREN
        db.add(role)
        db.commit()
        assert (
            client.get(
                f"{settings.API_V1_STR}/items/{items['child'].id}", headers=headers
            ).status_code
            == 200
        )
        assert (
            client.patch(
                f"{settings.API_V1_STR}/items/{items['other'].id}",
                headers=headers,
                json={"title": "must-not-update"},
            ).status_code
            == 403
        )
        assert (
            client.delete(
                f"{settings.API_V1_STR}/items/{items['other'].id}", headers=headers
            ).status_code
            == 403
        )

        union_role = Role(
            tenant_id=tenant.id,
            code=f"scope-union-{suffix}",
            name="Scope union role",
            data_scope=DataScope.CUSTOM,
        )
        db.add(union_role)
        db.flush()
        db.add(
            UserRole(
                user_id=manager.id,
                role_id=union_role.id,
                tenant_id=tenant.id,
            )
        )
        db.add(
            RoleDataScopeDepartment(
                role_id=union_role.id,
                department_id=custom.id,
                tenant_id=tenant.id,
            )
        )
        db.commit()
        union_response = client.get(
            f"{settings.API_V1_STR}/items",
            headers=headers,
            params={"page_size": 100},
        )
        union_ids = {item["id"] for item in union_response.json()["items"]}
        assert str(items["child"].id) in union_ids
        assert str(items["custom"].id) in union_ids
        assert str(items["other"].id) not in union_ids

        superuser_response = client.get(
            f"{settings.API_V1_STR}/items/{items['other'].id}",
            headers=superuser_ws_headers,
        )
        assert superuser_response.status_code == 200
    finally:
        for user in owners.values():
            db.delete(user)
        db.commit()
        for test_role in db.exec(
            select(Role).where(col(Role.code).in_({role.code, f"scope-union-{suffix}"}))
        ).all():
            db.delete(test_role)
        db.commit()
        for department in [child, custom, other, root]:
            db.exec(delete(Department).where(Department.id == department.id))
            db.commit()
