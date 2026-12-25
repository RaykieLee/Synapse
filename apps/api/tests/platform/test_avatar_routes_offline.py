"""Offline SQLite tests for self-service avatar upload & removal routes."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path
import uuid

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.pool import StaticPool
from sqlmodel import Session, SQLModel, create_engine

from app.api import deps as api_deps
from app.core.config import settings
from app.main import http_exception_handler
from app.platform.core.configuration_models import SystemSetting
from app.platform.core.identity_models import User
from app.platform.core.tenancy_models import TenantMembership
from app.platform.infra.file_models import FileAsset, FileStorageChannel
from app.platform.infra.files_router import router as files_router


def _build_offline_avatar_client(monkeypatch, tmp_path: Path):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE tenant (id CHAR(32) PRIMARY KEY)"))
        conn.execute(
            text(
                "CREATE TABLE department ("
                "id CHAR(32) PRIMARY KEY, "
                "tenant_id CHAR(32) NOT NULL, "
                "UNIQUE (id, tenant_id))"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE tenantplan ("
                "id CHAR(32) PRIMARY KEY)"
            )
        )
    SQLModel.metadata.create_all(
        engine,
        tables=[
            User.__table__,
            TenantMembership.__table__,
            FileAsset.__table__,
            FileStorageChannel.__table__,
            SystemSetting.__table__,
        ],
    )

    tenant_id = uuid.uuid4()
    dept_id = uuid.uuid4()
    user_id = uuid.uuid4()
    with engine.begin() as conn:
        conn.execute(
            text("INSERT INTO tenant (id) VALUES (:tid)"),
            {"tid": tenant_id.hex},
        )
        conn.execute(
            text("INSERT INTO department (id, tenant_id) VALUES (:did, :tid)"),
            {"did": dept_id.hex, "tid": tenant_id.hex},
        )

    with Session(engine) as s:
        s.add(
            User(
                id=user_id,
                email="member@example.com",
                full_name="Test Member",
                hashed_password="hashed-password",
                is_active=True,
                is_superuser=False,
            )
        )
        s.add(
            TenantMembership(
                user_id=user_id,
                tenant_id=tenant_id,
                department_id=dept_id,
                is_active=True,
            )
        )
        s.commit()

    monkeypatch.setattr(
        "app.platform.infra.storage_impl.get_upload_root", lambda: tmp_path
    )
    monkeypatch.setattr(
        "app.platform.infra.files_router.ensure_file_quota",
        lambda **_kwargs: None,
    )

    app = FastAPI()
    app.add_exception_handler(HTTPException, http_exception_handler)
    app.include_router(files_router, prefix=settings.API_V1_STR)

    def _override_db():
        with Session(engine) as s:
            yield s

    def _override_current_user():
        with Session(engine) as s:
            user = s.get(User, user_id)
            assert user is not None
            return user

    app.dependency_overrides[api_deps.get_db] = _override_db
    app.dependency_overrides[api_deps.get_current_user] = _override_current_user
    app.dependency_overrides[api_deps.get_current_tenant_context] = lambda: type(
        "TenantCtx", (), {"tenant_id": tenant_id}
    )()
    app.dependency_overrides[api_deps.get_optional_current_user] = lambda: None
    app.dependency_overrides[api_deps.get_optional_tenant_id] = lambda: None

    return TestClient(app), engine, user_id, dept_id


def test_offline_avatar_upload_validation_download_and_delete(
    monkeypatch, tmp_path: Path
) -> None:
    client, _engine, _user_id, dept_id = _build_offline_avatar_client(
        monkeypatch, tmp_path
    )

    # Reject non-image extension
    bad_ext = client.post(
        f"{settings.API_V1_STR}/files/avatar",
        files={"file": ("notes.txt", BytesIO(b"hello"), "text/plain")},
    )
    assert bad_ext.status_code == 400

    # Reject spoofed MIME type
    bad_mime = client.post(
        f"{settings.API_V1_STR}/files/avatar",
        files={"file": ("spoof.png", BytesIO(b"hello"), "text/plain")},
    )
    assert bad_mime.status_code == 400

    # Reject empty file
    empty = client.post(
        f"{settings.API_V1_STR}/files/avatar",
        files={"file": ("empty.png", BytesIO(b""), "image/png")},
    )
    assert empty.status_code == 400

    # Reject oversized file (> 5 MB)
    oversized = client.post(
        f"{settings.API_V1_STR}/files/avatar",
        files={
            "file": (
                "huge.png",
                BytesIO(b"x" * (5 * 1024 * 1024 + 1)),
                "image/png",
            )
        },
    )
    assert oversized.status_code == 400

    # Valid upload updates user and returns complete UserPublic (including department_id)
    uploaded = client.post(
        f"{settings.API_V1_STR}/files/avatar",
        files={"file": ("portrait.webp", BytesIO(b"fake-webp-bytes"), "image/webp")},
    )
    assert uploaded.status_code == 200
    body = uploaded.json()
    assert body["avatar_url"].startswith(f"{settings.API_V1_STR}/files/")
    assert body["avatar_url"].endswith("/download")
    assert body["department_id"] == str(dept_id)
    assert body["tenant_membership_active"] is True
    assert body["is_protected"] is False

    # Public avatar download works without Authorization header
    dl = client.get(body["avatar_url"])
    assert dl.status_code == 200
    assert dl.content == b"fake-webp-bytes"

    # Delete avatar clears avatar_url while preserving membership projection
    cleared = client.delete(f"{settings.API_V1_STR}/files/avatar")
    assert cleared.status_code == 200
    cleared_body = cleared.json()
    assert cleared_body["avatar_url"] is None
    assert cleared_body["department_id"] == str(dept_id)
    assert cleared_body["tenant_membership_active"] is True
