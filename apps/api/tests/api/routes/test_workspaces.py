import json
import os
import uuid
from unittest.mock import patch

import pyotp
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlmodel import Session, select

from app import crud
from app.api.routes.login import _aes_encrypt, _slider_get
from app.core.config import settings
from app.core.mfa import encrypt_totp_secret, generate_totp_secret
from app.core.tenancy import DEFAULT_TENANT_CODE, DEFAULT_TENANT_ID
from app.models import (
    Tenant,
    TenantInitializationTemplate,
    TenantMembership,
    TenantPlan,
    TenantPlanModule,
    User,
    UserCreate,
    Workspace,
    WorkspaceMembership,
    WorkspaceMembershipStatus,
    WorkspaceStatus,
)
from app.modules.items.infrastructure.models import Item
from app.platform.bootstrap import init_db
from app.platform.tenant_uow import PlatformTenantUnitOfWork
from app.platform.workspace_uow import WorkspaceUnitOfWork
from tests.utils.item import get_default_workspace_id
from tests.utils.user import user_authentication_headers
from tests.utils.utils import random_email, random_lower_string


def _solve_slider(client: TestClient) -> str:
    challenge = client.post(
        f"{settings.API_V1_STR}/system/captcha/get",
        json={"captchaType": "blockPuzzle"},
    )
    assert challenge.status_code == 200
    rep_data = challenge.json()["repData"]
    token = rep_data["token"]
    secret_key = rep_data["secretKey"]
    stored = _slider_get(token)
    assert stored is not None
    point_text = json.dumps({"x": stored["expected_x"], "y": 5})
    point_json = _aes_encrypt(point_text, secret_key)
    checked = client.post(
        f"{settings.API_V1_STR}/system/captcha/check",
        json={"token": token, "pointJson": point_json},
    )
    assert checked.status_code == 200
    assert checked.json()["repCode"] == "0000"
    return _aes_encrypt(f"{token}---{point_text}", secret_key)


def test_default_workspace_seeded_for_default_and_new_tenants(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    list_resp = client.get(
        f"{settings.API_V1_STR}/workspaces",
        headers=superuser_token_headers,
    )
    assert list_resp.status_code == 200
    payload = list_resp.json()
    assert payload["total"] >= 1
    default_ws = next(item for item in payload["items"] if item["is_default"])
    assert default_ws["slug"] == "default"
    assert default_ws["name"] == "默认空间"
    assert default_ws["my_role"] == "owner"
    assert default_ws["member_count"] >= 1
    assert isinstance(default_ws["item_count"], int)

    # New tenant with default template automatically creates a default workspace
    tenant_code = f"ws-seed-{random_lower_string()[:8]}"
    admin_email = random_email()
    admin_password = random_lower_string()
    created_tenant = client.post(
        f"{settings.API_V1_STR}/tenants",
        headers=superuser_token_headers,
        json={
            "code": tenant_code,
            "name": "Seeded Workspace Tenant",
            "username": admin_email,
            "password": admin_password,
        },
    )
    assert created_tenant.status_code == 200
    tenant_id = uuid.UUID(created_tenant.json()["id"])

    # Template with seed_default_workspace=False creates tenant without default workspace
    no_ws_template_code = f"no-ws-tpl-{random_lower_string()[:8]}"
    tpl_resp = client.post(
        f"{settings.API_V1_STR}/tenants/templates",
        headers=superuser_token_headers,
        json={
            "code": no_ws_template_code,
            "name": "No Workspace Template",
            "seed_default_workspace": False,
        },
    )
    assert tpl_resp.status_code == 200
    tpl_id = uuid.UUID(tpl_resp.json()["id"])

    no_ws_tenant_code = f"no-ws-{random_lower_string()[:8]}"
    no_ws_admin_email = random_email()
    no_ws_admin_password = random_lower_string()
    no_ws_tenant = client.post(
        f"{settings.API_V1_STR}/tenants",
        headers=superuser_token_headers,
        json={
            "code": no_ws_tenant_code,
            "name": "No Workspace Tenant",
            "initialization_template_id": str(tpl_id),
            "username": no_ws_admin_email,
            "password": no_ws_admin_password,
        },
    )
    assert no_ws_tenant.status_code == 200
    no_ws_tenant_id = uuid.UUID(no_ws_tenant.json()["id"])

    try:
        admin_headers = user_authentication_headers(
            client=client, email=admin_email, password=admin_password
        )
        admin_ws = client.get(
            f"{settings.API_V1_STR}/workspaces",
            headers=admin_headers,
        )
        assert admin_ws.status_code == 200
        assert admin_ws.json()["total"] == 1
        assert admin_ws.json()["items"][0]["slug"] == "default"
        assert admin_ws.json()["items"][0]["is_default"] is True
        assert admin_ws.json()["items"][0]["my_role"] == "owner"

        no_ws_admin_headers = user_authentication_headers(
            client=client, email=no_ws_admin_email, password=no_ws_admin_password
        )
        empty_ws = client.get(
            f"{settings.API_V1_STR}/workspaces",
            headers=no_ws_admin_headers,
        )
        assert empty_ws.status_code == 200
        assert empty_ws.json()["total"] == 0
    finally:
        for email in (admin_email, no_ws_admin_email):
            u = crud.get_user_by_email(session=db, email=email)
            if u is not None:
                db.delete(u)
        db.commit()
        for tid in (tenant_id, no_ws_tenant_id):
            t = db.get(Tenant, tid)
            if t is not None:
                db.delete(t)
        db.commit()
        tpl = db.get(TenantInitializationTemplate, tpl_id)
        if tpl is not None:
            db.delete(tpl)
            db.commit()


def test_workspace_crud_members_last_owner_transfer_and_superuser_boundary(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    owner_password = random_lower_string()
    member_password = random_lower_string()
    outsider_password = random_lower_string()

    owner = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=owner_password),
    )
    member = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=member_password),
    )
    outsider_tenant = Tenant(
        code=f"other-t-{random_lower_string()[:8]}",
        name="Outsider Tenant",
    )
    db.add(outsider_tenant)
    db.commit()
    db.refresh(outsider_tenant)
    outsider = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=outsider_password),
        tenant_id=outsider_tenant.id,
    )

    owner_headers = user_authentication_headers(
        client=client, email=owner.email, password=owner_password
    )
    member_headers = user_authentication_headers(
        client=client, email=member.email, password=member_password
    )

    slug = f"team-{random_lower_string()[:8]}"
    created = client.post(
        f"{settings.API_V1_STR}/workspaces",
        headers=owner_headers,
        json={
            "slug": slug,
            "name": "Alpha Space",
            "icon": "lucide:rocket",
            "description": "Primary collaboration space",
            "settings_json": {"theme": "slate"},
        },
    )
    assert created.status_code == 200
    ws = created.json()
    ws_id = uuid.UUID(ws["id"])
    assert ws["slug"] == slug
    assert ws["my_role"] == "owner"
    assert ws["member_count"] == 1

    try:
        # Duplicate slug within same tenant -> 409 SLUG_CONFLICT
        dup = client.post(
            f"{settings.API_V1_STR}/workspaces",
            headers=owner_headers,
            json={"slug": slug, "name": "Duplicate"},
        )
        assert dup.status_code == 409
        assert dup.json()["code"] == "SLUG_CONFLICT"

        # Superuser is NOT automatically a member of owner's workspace
        su_detail = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=superuser_token_headers,
        )
        assert su_detail.status_code == 403
        assert su_detail.json()["code"] == "WORKSPACE_MEMBERSHIP_REQUIRED"

        # Header vs path mismatch -> 400 CONTEXT_MISMATCH
        mismatch = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers={**owner_headers, "X-Workspace-ID": str(uuid.uuid4())},
        )
        assert mismatch.status_code == 400
        assert mismatch.json()["code"] == "CONTEXT_MISMATCH"

        # Cannot add user from another tenant -> 409 TARGET_TENANT_MEMBERSHIP_INACTIVE
        add_outsider = client.put(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{outsider.id}",
            headers=owner_headers,
            json={"role": "member"},
        )
        assert add_outsider.status_code == 409
        assert add_outsider.json()["code"] == "TARGET_TENANT_MEMBERSHIP_INACTIVE"

        # Cannot demote, suspend, or remove last active owner -> 409 LAST_OWNER_REQUIRED
        demote_last = client.put(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{owner.id}",
            headers=owner_headers,
            json={"role": "admin"},
        )
        assert demote_last.status_code == 409
        assert demote_last.json()["code"] == "LAST_OWNER_REQUIRED"

        suspend_last = client.put(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{owner.id}",
            headers=owner_headers,
            json={"role": "owner", "status": "suspended"},
        )
        assert suspend_last.status_code == 409
        assert suspend_last.json()["code"] == "LAST_OWNER_REQUIRED"

        remove_last = client.delete(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{owner.id}",
            headers=owner_headers,
        )
        assert remove_last.status_code == 409
        assert remove_last.json()["code"] == "LAST_OWNER_REQUIRED"

        # Add active tenant member idempotently
        added = client.put(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{member.id}",
            headers=owner_headers,
            json={"role": "member"},
        )
        assert added.status_code == 200
        assert added.json()["role"] == "member"
        assert added.json()["email"] == member.email

        # Member can list workspace members, cannot patch workspace or transfer ownership
        members_list = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members",
            headers=member_headers,
        )
        assert members_list.status_code == 200
        assert members_list.json()["total"] == 2

        member_patch = client.patch(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=member_headers,
            json={"name": "Hijacked"},
        )
        assert member_patch.status_code == 403
        assert member_patch.json()["code"] == "USER_FORBIDDEN"

        member_transfer = client.post(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/transfer-ownership",
            headers=member_headers,
            json={"new_owner_user_id": str(member.id)},
        )
        assert member_transfer.status_code == 403
        assert member_transfer.json()["code"] == "USER_FORBIDDEN"

        # Atomic ownership transfer: owner -> admin, member -> owner
        transferred = client.post(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/transfer-ownership",
            headers=owner_headers,
            json={"new_owner_user_id": str(member.id)},
        )
        assert transferred.status_code == 200
        assert transferred.json()["my_role"] == "admin"

        member_detail = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=member_headers,
        )
        assert member_detail.status_code == 200
        assert member_detail.json()["my_role"] == "owner"

        # Archive workspace: hidden by default, shown to owner/admin with include_archived=true
        archived = client.patch(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=member_headers,
            json={"status": WorkspaceStatus.ARCHIVED, "name": "Archived Alpha"},
        )
        assert archived.status_code == 200
        assert archived.json()["status"] == "archived"

        default_list = client.get(
            f"{settings.API_V1_STR}/workspaces", headers=member_headers
        )
        assert str(ws_id) not in {w["id"] for w in default_list.json()["items"]}

        archived_list = client.get(
            f"{settings.API_V1_STR}/workspaces",
            headers=member_headers,
            params={"include_archived": "true"},
        )
        assert str(ws_id) in {w["id"] for w in archived_list.json()["items"]}

        # Re-activate workspace and soft-remove previous owner (now admin)
        restored = client.patch(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=member_headers,
            json={"status": WorkspaceStatus.ACTIVE},
        )
        assert restored.status_code == 200

        removed = client.delete(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{owner.id}",
            headers=member_headers,
        )
        assert removed.status_code == 204

        owner_denied = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=owner_headers,
        )
        assert owner_denied.status_code == 403
        assert owner_denied.json()["code"] == "WORKSPACE_MEMBERSHIP_REQUIRED"
    finally:
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            ws_row = db.get(Workspace, ws_id)
            if ws_row is not None:
                db.delete(ws_row)
                db.commit()
        for uid in (owner.id, member.id, outsider.id):
            u = db.get(User, uid)
            if u is not None:
                db.delete(u)
        db.commit()
        ot = db.get(Tenant, outsider_tenant.id)
        if ot is not None:
            db.delete(ot)
            db.commit()


def test_tenant_suspension_revokes_workspace_access_and_rejoin_does_not_auto_restore(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    default_ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    password = random_lower_string()
    with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
        user = crud.create_user(
            session=db,
            user_create=UserCreate(email=random_email(), password=password),
            tenant_id=DEFAULT_TENANT_ID,
        )
    try:
        # Add user to default workspace
        added = client.put(
            f"{settings.API_V1_STR}/workspaces/{default_ws_id}/members/{user.id}",
            headers=superuser_token_headers,
            json={"role": "member"},
        )
        assert added.status_code == 200

        user_headers = user_authentication_headers(
            client=client, email=user.email, password=password
        )
        assert (
            client.get(
                f"{settings.API_V1_STR}/items",
                headers={**user_headers, "X-Workspace-ID": str(default_ws_id)},
            ).status_code
            == 200
        )

        # Case 1: Deactivate tenant membership directly -> immediate denial with MEMBERSHIP_INACTIVE
        tm = db.exec(
            select(TenantMembership).where(
                TenantMembership.user_id == user.id,
                TenantMembership.tenant_id == DEFAULT_TENANT_ID,
            )
        ).one()
        tm.is_active = False
        db.add(tm)
        db.commit()

        denied_immediately = client.get(
            f"{settings.API_V1_STR}/items",
            headers={**user_headers, "X-Workspace-ID": str(default_ws_id)},
        )
        assert denied_immediately.status_code == 403
        assert denied_immediately.json()["code"] == "MEMBERSHIP_INACTIVE"

        # Restore tenant membership and test API-level suspension via PATCH /users/{id}
        tm.is_active = True
        db.add(tm)
        db.commit()

        deactivated = client.patch(
            f"{settings.API_V1_STR}/users/{user.id}",
            headers=superuser_token_headers,
            json={"is_active": False},
        )
        assert deactivated.status_code == 200

        # WorkspaceMembership must have been suspended so re-activating user does NOT restore access
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            wm = db.exec(
                select(WorkspaceMembership).where(
                    WorkspaceMembership.workspace_id == default_ws_id,
                    WorkspaceMembership.user_id == user.id,
                )
            ).one()
            assert wm.status == WorkspaceMembershipStatus.SUSPENDED

        reactivated = client.patch(
            f"{settings.API_V1_STR}/users/{user.id}",
            headers=superuser_token_headers,
            json={"is_active": True},
        )
        assert reactivated.status_code == 200

        fresh_headers = user_authentication_headers(
            client=client, email=user.email, password=password
        )
        after_rejoin = client.get(
            f"{settings.API_V1_STR}/items",
            headers={**fresh_headers, "X-Workspace-ID": str(default_ws_id)},
        )
        assert after_rejoin.status_code == 403
        assert after_rejoin.json()["code"] == "WORKSPACE_MEMBERSHIP_REQUIRED"
    finally:
        u = db.get(User, user.id)
        if u is not None:
            db.delete(u)
            db.commit()


def test_real_pg_dual_scope_rls_enforced_under_app_runtime(db: Session) -> None:
    runtime_user = os.environ.get("APP_RUNTIME_DB_USER")
    runtime_password = os.environ.get("APP_RUNTIME_DB_PASSWORD")
    if not runtime_user or not runtime_password:
        # Fallback to current DB URL if running tests directly as app_runtime
        runtime_url = str(settings.SQLALCHEMY_DATABASE_URI)
    else:
        runtime_url = (
            f"postgresql+psycopg://{runtime_user}:{runtime_password}"
            f"@{settings.POSTGRES_SERVER}:{settings.POSTGRES_PORT}/{settings.POSTGRES_DB}"
        )

    other_tenant = Tenant(
        code=f"rls-t-{random_lower_string()[:8]}", name="RLS Tenant B"
    )
    db.add(other_tenant)
    db.commit()
    db.refresh(other_tenant)

    with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
        ws_a = Workspace(
            tenant_id=DEFAULT_TENANT_ID,
            slug=f"rls-a-{random_lower_string()[:6]}",
            name="RLS WS A",
        )
        ws_b = Workspace(
            tenant_id=DEFAULT_TENANT_ID,
            slug=f"rls-b-{random_lower_string()[:6]}",
            name="RLS WS B",
        )
        db.add_all([ws_a, ws_b])
        db.commit()
        ws_a_id, ws_b_id = ws_a.id, ws_b.id

    with PlatformTenantUnitOfWork(db, other_tenant.id, privileged=True):
        ws_t2 = Workspace(
            tenant_id=other_tenant.id,
            slug="default",
            name="RLS Tenant2 WS",
            is_default=True,
        )
        db.add(ws_t2)
        db.commit()
        ws_t2_id = ws_t2.id

    with WorkspaceUnitOfWork(db, DEFAULT_TENANT_ID, ws_a_id, privileged=True):
        item_a = Item(
            title="RLS Item A",
            owner_id=uuid.uuid4(),
            tenant_id=DEFAULT_TENANT_ID,
            workspace_id=ws_a_id,
        )
        db.add(item_a)
        db.commit()
        item_a_id = item_a.id

    with WorkspaceUnitOfWork(db, DEFAULT_TENANT_ID, ws_b_id, privileged=True):
        item_b = Item(
            title="RLS Item B",
            owner_id=uuid.uuid4(),
            tenant_id=DEFAULT_TENANT_ID,
            workspace_id=ws_b_id,
        )
        db.add(item_b)
        db.commit()
        item_b_id = item_b.id

    with WorkspaceUnitOfWork(db, other_tenant.id, ws_t2_id, privileged=True):
        item_t2 = Item(
            title="RLS Item T2",
            owner_id=uuid.uuid4(),
            tenant_id=other_tenant.id,
            workspace_id=ws_t2_id,
        )
        db.add(item_t2)
        db.commit()
        item_t2_id = item_t2.id

    runtime_engine = create_engine(runtime_url)
    try:
        with runtime_engine.connect() as conn:
            # Verify this connection is genuinely non-superuser without BYPASSRLS
            role_flags = conn.execute(
                text(
                    "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user"
                )
            ).one()
            assert role_flags == (False, False)
            conn.commit()

            # Without app.workspace_id, even with app.tenant_id set, 0 rows visible
            with conn.begin():
                conn.execute(
                    text("SELECT set_config('app.tenant_id', :tid, true)"),
                    {"tid": str(DEFAULT_TENANT_ID)},
                )
                conn.execute(text("SELECT set_config('app.workspace_id', '', true)"))
                rows = conn.execute(text("SELECT id FROM items.item")).scalars().all()
                assert rows == []

            # Scoped to (Tenant 1, WS A): only item_a visible (item_b and item_t2 hidden by PG RLS!)
            with conn.begin():
                conn.execute(
                    text("SELECT set_config('app.tenant_id', :tid, true)"),
                    {"tid": str(DEFAULT_TENANT_ID)},
                )
                conn.execute(
                    text("SELECT set_config('app.workspace_id', :wid, true)"),
                    {"wid": str(ws_a_id)},
                )
                rows_a = set(
                    conn.execute(text("SELECT id FROM items.item")).scalars().all()
                )
                assert item_a_id in rows_a
                assert item_b_id not in rows_a
                assert item_t2_id not in rows_a

            # Scoped to (Tenant 1, WS B): only item_b visible
            with conn.begin():
                conn.execute(
                    text("SELECT set_config('app.tenant_id', :tid, true)"),
                    {"tid": str(DEFAULT_TENANT_ID)},
                )
                conn.execute(
                    text("SELECT set_config('app.workspace_id', :wid, true)"),
                    {"wid": str(ws_b_id)},
                )
                rows_b = set(
                    conn.execute(text("SELECT id FROM items.item")).scalars().all()
                )
                assert item_b_id in rows_b
                assert item_a_id not in rows_b
                assert item_t2_id not in rows_b

            # Scoped to (Tenant 2, WS T2): only item_t2 visible
            with conn.begin():
                conn.execute(
                    text("SELECT set_config('app.tenant_id', :tid, true)"),
                    {"tid": str(other_tenant.id)},
                )
                conn.execute(
                    text("SELECT set_config('app.workspace_id', :wid, true)"),
                    {"wid": str(ws_t2_id)},
                )
                rows_t2 = set(
                    conn.execute(text("SELECT id FROM items.item")).scalars().all()
                )
                assert item_t2_id in rows_t2
                assert item_a_id not in rows_t2
                assert item_b_id not in rows_t2
    finally:
        runtime_engine.dispose()
        with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
            for wid in (ws_a_id, ws_b_id):
                w = db.get(Workspace, wid)
                if w is not None:
                    db.delete(w)
            db.commit()
        with PlatformTenantUnitOfWork(db, other_tenant.id, privileged=True):
            w2 = db.get(Workspace, ws_t2_id)
            if w2 is not None:
                db.delete(w2)
            db.commit()
        ot = db.get(Tenant, other_tenant.id)
        if ot is not None:
            db.delete(ot)
            db.commit()


def test_wave1_gaps_g1_g2_g3_g4_g5_g7_g9_g10(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    # G2: GET /api/v1/login/config
    cfg_resp = client.get(f"{settings.API_V1_STR}/login/config")
    assert cfg_resp.status_code == 200
    cfg = cfg_resp.json()
    assert set(cfg.keys()) == {
        "slider_captcha_enabled",
        "math_captcha_enabled",
        "registration_enabled",
        "emails_enabled",
        "mfa_enabled",
        "default_tenant_code",
    }
    assert cfg["default_tenant_code"] == DEFAULT_TENANT_CODE

    # G3: Invalid JWT returns 401 AUTH_TOKEN_INVALID
    bad_jwt = client.get(
        f"{settings.API_V1_STR}/users/me",
        headers={"Authorization": "Bearer not-a-valid-jwt"},
    )
    assert bad_jwt.status_code == 401
    assert bad_jwt.json()["code"] == "AUTH_TOKEN_INVALID"

    # G10: recover_password returns 503 EMAIL_DELIVERY_UNAVAILABLE when SMTP disabled
    with patch("app.core.config.settings.SMTP_HOST", None):
        rec_resp = client.post(
            f"{settings.API_V1_STR}/password-recovery/nobody@example.com"
        )
        assert rec_resp.status_code == 503
        assert rec_resp.json()["code"] == "EMAIL_DELIVERY_UNAVAILABLE"

    # Create user for G1, G4, G7, G9 tests
    password = random_lower_string()
    user = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=password),
    )
    other_user = crud.create_user(
        session=db,
        user_create=UserCreate(
            email=random_email(),
            password=random_lower_string(),
            mobile="13800138991",
        ),
    )
    tenant_b = Tenant(
        code=f"dash-b-{random_lower_string()[:8]}",
        name="Dashboard Tenant B",
    )
    db.add(tenant_b)
    db.commit()
    db.refresh(tenant_b)
    tenant_b_user = crud.create_user(
        session=db,
        user_create=UserCreate(email=random_email(), password=random_lower_string()),
        tenant_id=tenant_b.id,
    )

    try:
        # G5: Dashboard user_total counts ONLY active members in current tenant
        dash_before = client.get(
            f"{settings.API_V1_STR}/dashboard/analytics",
            headers=superuser_token_headers,
        )
        assert dash_before.status_code == 200
        dash_data = dash_before.json()
        tenant_default_count = db.exec(
            select(TenantMembership).where(
                TenantMembership.tenant_id == DEFAULT_TENANT_ID,
                TenantMembership.is_active,
            )
        ).all()
        assert dash_data["overview"]["user_total"] == len(tenant_default_count)
        assert all(
            entry["name"] != "暂无数据"
            for entry in [
                *dash_data["login_sources"],
                *dash_data["module_distribution"],
            ]
        )

        # G4: Idempotent logout revokes UserSession -> subsequent call returns 401
        user_headers = user_authentication_headers(
            client=client, email=user.email, password=password
        )
        assert (
            client.get(
                f"{settings.API_V1_STR}/users/me", headers=user_headers
            ).status_code
            == 200
        )
        logout1 = client.post(
            f"{settings.API_V1_STR}/login/logout", headers=user_headers
        )
        assert logout1.status_code == 204
        logout2 = client.post(
            f"{settings.API_V1_STR}/login/logout", headers=user_headers
        )
        assert logout2.status_code == 204
        after_logout = client.get(
            f"{settings.API_V1_STR}/users/me", headers=user_headers
        )
        assert after_logout.status_code == 401
        assert after_logout.json()["code"] == "AUTH_TOKEN_INVALID"

        # G7 & G9: mobile update + conflict + password error codes
        fresh_headers = user_authentication_headers(
            client=client, email=user.email, password=password
        )
        mobile_ok = client.patch(
            f"{settings.API_V1_STR}/users/me",
            headers=fresh_headers,
            json={"mobile": "13800138992"},
        )
        assert mobile_ok.status_code == 200
        assert mobile_ok.json()["mobile"] == "13800138992"

        mobile_conflict = client.patch(
            f"{settings.API_V1_STR}/users/me",
            headers=fresh_headers,
            json={"mobile": "13800138991"},
        )
        assert mobile_conflict.status_code == 409
        assert mobile_conflict.json()["code"] == "USER_MOBILE_CONFLICT"

        wrong_pwd = client.patch(
            f"{settings.API_V1_STR}/users/me/password",
            headers=fresh_headers,
            json={"current_password": "wrong-password-123", "new_password": "new-password-123"},
        )
        assert wrong_pwd.status_code == 400
        assert wrong_pwd.json()["code"] == "AUTH_CURRENT_PASSWORD_INVALID"

        same_pwd = client.patch(
            f"{settings.API_V1_STR}/users/me/password",
            headers=fresh_headers,
            json={"current_password": password, "new_password": password},
        )
        assert same_pwd.status_code == 400
        assert same_pwd.json()["code"] == "AUTH_PASSWORD_UNCHANGED"

        # G1: MFA challenge token skips slider re-check on Step 2 and is single-use
        totp_secret = generate_totp_secret()
        user.mfa_enabled = True
        user.mfa_secret_encrypted = encrypt_totp_secret(totp_secret)
        db.add(user)
        db.commit()

        with patch("app.core.config.settings.LOGIN_SLIDER_CAPTCHA_ENABLED", True):
            verification = _solve_slider(client)
            step1 = client.post(
                f"{settings.API_V1_STR}/login/access-token",
                data={
                    "username": user.email,
                    "password": password,
                    "captcha_verification": verification,
                },
            )
            assert step1.status_code == 400
            step1_body = step1.json()
            assert step1_body["code"] == "AUTH_MFA_REQUIRED"
            challenge_token = step1_body["details"]["mfa_challenge_token"]
            assert isinstance(challenge_token, str) and len(challenge_token) >= 20

            # Step 2 succeeds WITHOUT captcha_verification using mfa_challenge_token
            totp_code = pyotp.TOTP(totp_secret).now()
            step2 = client.post(
                f"{settings.API_V1_STR}/login/access-token",
                data={
                    "username": user.email,
                    "password": password,
                    "mfa_code": totp_code,
                    "mfa_challenge_token": challenge_token,
                },
            )
            assert step2.status_code == 200
            assert "access_token" in step2.json()

            # Replaying consumed mfa_challenge_token fails slider check
            replay = client.post(
                f"{settings.API_V1_STR}/login/access-token",
                data={
                    "username": user.email,
                    "password": password,
                    "mfa_code": totp_code,
                    "mfa_challenge_token": challenge_token,
                },
            )
            assert replay.status_code == 400
            assert replay.json()["code"] == "AUTH_SLIDER_CAPTCHA_INVALID"

        # G1: Math-captcha threshold failure must NOT consume a valid slider token
        math_user_password = random_lower_string()
        math_user = crud.create_user(
            session=db,
            user_create=UserCreate(email=random_email(), password=math_user_password),
        )
        try:
            with patch("app.core.config.settings.LOGIN_SLIDER_CAPTCHA_ENABLED", True):
                for _ in range(settings.LOGIN_CAPTCHA_THRESHOLD):
                    v = _solve_slider(client)
                    bad_attempt = client.post(
                        f"{settings.API_V1_STR}/login/access-token",
                        data={
                            "username": math_user.email,
                            "password": "wrong-password-123",
                            "captcha_verification": v,
                        },
                    )
                    assert bad_attempt.status_code == 401

                # Now math captcha is required; submitting valid slider WITHOUT math captcha fails AUTH_CAPTCHA_REQUIRED
                preserved_slider = _solve_slider(client)
                missing_math = client.post(
                    f"{settings.API_V1_STR}/login/access-token",
                    data={
                        "username": math_user.email,
                        "password": math_user_password,
                        "captcha_verification": preserved_slider,
                    },
                )
                assert missing_math.status_code == 400
                assert missing_math.json()["code"] == "AUTH_CAPTCHA_REQUIRED"

                # Solve math captcha and REUSE the same preserved_slider -> must succeed!
                math_challenge = client.get(
                    f"{settings.API_V1_STR}/login/captcha",
                    params={"username": math_user.email},
                )
                assert math_challenge.status_code == 200
                challenge_data = math_challenge.json()
                left, right = (
                    challenge_data["challenge_text"].replace("= ?", "").split("+")
                )
                answer = str(int(left.strip()) + int(right.strip()))

                success_with_preserved_slider = client.post(
                    f"{settings.API_V1_STR}/login/access-token",
                    data={
                        "username": math_user.email,
                        "password": math_user_password,
                        "captcha_verification": preserved_slider,
                        "captcha_id": challenge_data["captcha_id"],
                        "captcha_code": answer,
                    },
                )
                assert success_with_preserved_slider.status_code == 200
                assert "access_token" in success_with_preserved_slider.json()
        finally:
            mu = db.get(User, math_user.id)
            if mu is not None:
                db.delete(mu)
                db.commit()
    finally:
        for uid in (user.id, other_user.id, tenant_b_user.id):
            u = db.get(User, uid)
            if u is not None:
                db.delete(u)
        db.commit()
        tb = db.get(Tenant, tenant_b.id)
        if tb is not None:
            db.delete(tb)
            db.commit()


def test_bootstrap_default_plan_items_entitlement_and_workspace_item_count(
    client: TestClient,
    superuser_token_headers: dict[str, str],
    db: Session,
) -> None:
    plan = db.exec(select(TenantPlan).where(TenantPlan.code == "standard")).one()
    default_ws_id = get_default_workspace_id(db, DEFAULT_TENANT_ID)
    original = db.get(TenantPlanModule, (plan.id, "items"))
    original_enabled = original.is_enabled if original is not None else None

    try:
        # Fresh bootstrap (no row yet) seeds items entitlement as enabled
        if original is not None:
            db.delete(original)
            db.commit()
        assert db.get(TenantPlanModule, (plan.id, "items")) is None

        init_db(db)
        seeded = db.get(TenantPlanModule, (plan.id, "items"))
        assert seeded is not None
        assert seeded.is_enabled is True

        enabled_ws = client.get(
            f"{settings.API_V1_STR}/workspaces/{default_ws_id}",
            headers=superuser_token_headers,
        )
        assert enabled_ws.status_code == 200
        assert isinstance(enabled_ws.json()["item_count"], int)

        # Explicit admin disable must be preserved across subsequent init_db runs
        disable_resp = client.put(
            f"{settings.API_V1_STR}/platform/modules/plans/{plan.id}/items",
            headers=superuser_token_headers,
            json={"is_enabled": False},
        )
        assert disable_resp.status_code == 200

        init_db(db)
        db.expire_all()
        preserved = db.get(TenantPlanModule, (plan.id, "items"))
        assert preserved is not None
        assert preserved.is_enabled is False

        # When items is not entitled, workspace detail exposes item_count=None so UI hides CTA
        disabled_ws = client.get(
            f"{settings.API_V1_STR}/workspaces/{default_ws_id}",
            headers=superuser_token_headers,
        )
        assert disabled_ws.status_code == 200
        assert disabled_ws.json()["item_count"] is None
    finally:
        client.put(
            f"{settings.API_V1_STR}/platform/modules/plans/{plan.id}/items",
            headers=superuser_token_headers,
            json={"is_enabled": True if original_enabled is None else original_enabled},
        )


def test_workspace_w2_2_gaps_g1_to_g5(
    client: TestClient,
    db: Session,
) -> None:
    owner_password = random_lower_string()
    admin_password = random_lower_string()
    member_password = random_lower_string()
    candidate_password = random_lower_string()
    inactive_password = random_lower_string()
    outsider_password = random_lower_string()

    # Non-superuser, non-system-admin users (do NOT have system:user:list)
    owner = crud.create_user(
        session=db,
        user_create=UserCreate(
            email=random_email(),
            password=owner_password,
            full_name="Workspace Owner",
        ),
    )
    ws_admin = crud.create_user(
        session=db,
        user_create=UserCreate(
            email=random_email(),
            password=admin_password,
            full_name="Workspace Admin",
        ),
    )
    member = crud.create_user(
        session=db,
        user_create=UserCreate(
            email=random_email(),
            password=member_password,
            full_name="Regular Member",
        ),
    )
    candidate_tag = random_lower_string()[:8]
    candidate = crud.create_user(
        session=db,
        user_create=UserCreate(
            email=f"cand-{candidate_tag}@example.com",
            password=candidate_password,
            full_name=f"Candidate {candidate_tag}",
        ),
    )
    inactive_tm_user = crud.create_user(
        session=db,
        user_create=UserCreate(
            email=f"inact-{candidate_tag}@example.com",
            password=inactive_password,
            full_name=f"Inactive {candidate_tag}",
        ),
    )
    outsider_tenant = Tenant(
        code=f"g1-other-{random_lower_string()[:8]}",
        name="Other Tenant G1",
    )
    db.add(outsider_tenant)
    db.commit()
    db.refresh(outsider_tenant)
    outsider = crud.create_user(
        session=db,
        user_create=UserCreate(
            email=f"out-{candidate_tag}@example.com",
            password=outsider_password,
            full_name=f"Outsider {candidate_tag}",
        ),
        tenant_id=outsider_tenant.id,
    )

    # Deactivate inactive_tm_user's TenantMembership in DEFAULT_TENANT_ID
    inact_tm = db.exec(
        select(TenantMembership).where(
            TenantMembership.user_id == inactive_tm_user.id,
            TenantMembership.tenant_id == DEFAULT_TENANT_ID,
        )
    ).one()
    inact_tm.is_active = False
    db.add(inact_tm)
    db.commit()

    owner_headers = user_authentication_headers(
        client=client, email=owner.email, password=owner_password
    )
    admin_headers = user_authentication_headers(
        client=client, email=ws_admin.email, password=admin_password
    )
    member_headers = user_authentication_headers(
        client=client, email=member.email, password=member_password
    )

    ws_id: uuid.UUID | None = None
    try:
        # G5: Whitespace-only name rejected on create (422 VALIDATION_ERROR)
        blank_create = client.post(
            f"{settings.API_V1_STR}/workspaces",
            headers=owner_headers,
            json={"slug": f"ws-g5-{random_lower_string()[:6]}", "name": "    "},
        )
        assert blank_create.status_code == 422
        assert blank_create.json()["code"] == "VALIDATION_ERROR"

        # Valid create trims surrounding whitespace and sets active_owner_count = 1 (G2)
        slug = f"ws-g2-{random_lower_string()[:6]}"
        created = client.post(
            f"{settings.API_V1_STR}/workspaces",
            headers=owner_headers,
            json={"slug": slug, "name": "  Trimmed Space  "},
        )
        assert created.status_code == 200
        ws_payload = created.json()
        ws_id = uuid.UUID(ws_payload["id"])
        assert ws_payload["name"] == "Trimmed Space"
        assert ws_payload["active_owner_count"] == 1

        ws_owner_headers = {**owner_headers, "X-Workspace-ID": str(ws_id)}
        ws_admin_headers = {**admin_headers, "X-Workspace-ID": str(ws_id)}
        ws_member_headers = {**member_headers, "X-Workspace-ID": str(ws_id)}

        # G5: Whitespace-only name rejected on update (422 VALIDATION_ERROR)
        blank_update = client.patch(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=ws_owner_headers,
            json={"name": "  \t  "},
        )
        assert blank_update.status_code == 422
        assert blank_update.json()["code"] == "VALIDATION_ERROR"

        # Add ws_admin as admin, member as member (then suspend member later)
        assert (
            client.put(
                f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{ws_admin.id}",
                headers=ws_owner_headers,
                json={"role": "admin"},
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{member.id}",
                headers=ws_owner_headers,
                json={"role": "member"},
            ).status_code
            == 200
        )

        # G2: Promote ws_admin to second active owner -> active_owner_count == 2
        assert (
            client.put(
                f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{ws_admin.id}",
                headers=ws_owner_headers,
                json={"role": "owner"},
            ).status_code
            == 200
        )
        detail_two = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=ws_owner_headers,
        )
        assert detail_two.status_code == 200
        assert detail_two.json()["active_owner_count"] == 2

        list_resp = client.get(
            f"{settings.API_V1_STR}/workspaces",
            headers=owner_headers,
            params={"keyword": slug},
        )
        assert list_resp.status_code == 200
        assert list_resp.json()["items"][0]["active_owner_count"] == 2

        # Demote ws_admin back to admin -> active_owner_count == 1
        assert (
            client.put(
                f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{ws_admin.id}",
                headers=ws_owner_headers,
                json={"role": "admin"},
            ).status_code
            == 200
        )
        detail_one = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}",
            headers=ws_owner_headers,
        )
        assert detail_one.status_code == 200
        assert detail_one.json()["active_owner_count"] == 1

        # G1: Non-system-admin owner & admin can search member-candidates without system:user:list
        owner_sys_users = client.get(
            f"{settings.API_V1_STR}/users",
            headers=owner_headers,
        )
        assert owner_sys_users.status_code == 403

        cands_resp = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/member-candidates",
            headers=ws_owner_headers,
            params={"keyword": candidate_tag},
        )
        assert cands_resp.status_code == 200
        cands_data = cands_resp.json()
        cand_ids = {item["user_id"] for item in cands_data["items"]}
        assert str(candidate.id) in cand_ids
        assert str(inactive_tm_user.id) not in cand_ids
        assert str(outsider.id) not in cand_ids
        cand_entry = next(
            item for item in cands_data["items"] if item["user_id"] == str(candidate.id)
        )
        assert cand_entry["email"] == candidate.email
        assert cand_entry["full_name"] == candidate.full_name
        assert cand_entry["existing_role"] is None
        assert cand_entry["existing_status"] is None

        # Existing member shows existing_role and existing_status in candidates
        member_cand = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/member-candidates",
            headers=ws_admin_headers,
            params={"keyword": member.email},
        )
        assert member_cand.status_code == 200
        assert member_cand.json()["items"][0]["existing_role"] == "member"
        assert member_cand.json()["items"][0]["existing_status"] == "active"

        # Regular member cannot list member-candidates -> 403 USER_FORBIDDEN
        member_forbidden = client.get(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/member-candidates",
            headers=ws_member_headers,
        )
        assert member_forbidden.status_code == 403
        assert member_forbidden.json()["code"] == "USER_FORBIDDEN"

        # G3: Removing non-member -> 404 WORKSPACE_MEMBER_NOT_FOUND
        remove_missing = client.delete(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{candidate.id}",
            headers=ws_owner_headers,
        )
        assert remove_missing.status_code == 404
        assert remove_missing.json()["code"] == "WORKSPACE_MEMBER_NOT_FOUND"

        # G3: Transferring ownership to self -> 400 WORKSPACE_TRANSFER_SELF_NOT_ALLOWED
        transfer_self = client.post(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/transfer-ownership",
            headers=ws_owner_headers,
            json={"new_owner_user_id": str(owner.id)},
        )
        assert transfer_self.status_code == 400
        assert transfer_self.json()["code"] == "WORKSPACE_TRANSFER_SELF_NOT_ALLOWED"

        # G3: Transferring ownership to non-member in same tenant -> 400 WORKSPACE_MEMBER_NOT_ACTIVE
        transfer_non_member = client.post(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/transfer-ownership",
            headers=ws_owner_headers,
            json={"new_owner_user_id": str(candidate.id)},
        )
        assert transfer_non_member.status_code == 400
        assert transfer_non_member.json()["code"] == "WORKSPACE_MEMBER_NOT_ACTIVE"

        # G4: Adding or transferring to inactive-tenant-membership target -> 409 TARGET_TENANT_MEMBERSHIP_INACTIVE
        add_inactive = client.put(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/members/{inactive_tm_user.id}",
            headers=ws_owner_headers,
            json={"role": "member"},
        )
        assert add_inactive.status_code == 409
        assert add_inactive.json()["code"] == "TARGET_TENANT_MEMBERSHIP_INACTIVE"

        transfer_inactive = client.post(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/transfer-ownership",
            headers=ws_owner_headers,
            json={"new_owner_user_id": str(inactive_tm_user.id)},
        )
        assert transfer_inactive.status_code == 409
        assert transfer_inactive.json()["code"] == "TARGET_TENANT_MEMBERSHIP_INACTIVE"

        # Transfer ownership succeeds and preserves active_owner_count == 1
        transfer_ok = client.post(
            f"{settings.API_V1_STR}/workspaces/{ws_id}/transfer-ownership",
            headers=ws_owner_headers,
            json={"new_owner_user_id": str(ws_admin.id)},
        )
        assert transfer_ok.status_code == 200
        assert transfer_ok.json()["my_role"] == "admin"
        assert transfer_ok.json()["active_owner_count"] == 1
    finally:
        if ws_id is not None:
            with PlatformTenantUnitOfWork(db, DEFAULT_TENANT_ID, privileged=True):
                ws_row = db.get(Workspace, ws_id)
                if ws_row is not None:
                    db.delete(ws_row)
                    db.commit()
        for uid in (
            owner.id,
            ws_admin.id,
            member.id,
            candidate.id,
            inactive_tm_user.id,
            outsider.id,
        ):
            u = db.get(User, uid)
            if u is not None:
                db.delete(u)
        db.commit()
        ot = db.get(Tenant, outsider_tenant.id)
        if ot is not None:
            db.delete(ot)
            db.commit()
