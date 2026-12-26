"""Run with a migrated isolated PostgreSQL database and app_runtime credentials."""

import hashlib
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import ProgrammingError
from sqlmodel import Session, select

from app.core.config import settings
from app.core.database import engine
from app.modules.agentscope.infrastructure.persistence.plugin_models import (
    PluginVersion,
)
from app.modules.agentscope.routes import plugins
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork


def test_member_cannot_import():
    with pytest.raises(HTTPException) as exc:
        plugins.admin(None, SimpleNamespace(workspace_role="member"), "x")
    assert exc.value.status_code == 403


def test_storage_failure_retry_and_scope(client, monkeypatch):
    auth = client.post(
        "/api/v1/login/access-token",
        data={
            "username": settings.FIRST_SUPERUSER,
            "password": settings.FIRST_SUPERUSER_PASSWORD,
        },
    ).json()
    headers = {"Authorization": "Bearer " + auth["access_token"]}
    actor = UUID(client.get("/api/v1/users/me", headers=headers).json()["id"])
    slug = "plugin-" + uuid4().hex[:10]
    row = client.post(
        "/api/v1/workspaces", headers=headers, json={"name": slug, "slug": slug}
    ).json()
    ws = WorkspaceContext(
        UUID(row["tenant_id"]), UUID(row["id"]), slug, "active", actor, "owner"
    )
    data = b"simulated artifact"
    result = {
        "sha256": hashlib.sha256(data).hexdigest(),
        "manifest": {
            "id": "example.pack",
            "version": "1.0.0",
            "plugin_type": "domain_pack",
            "display_name": "Test",
            "description": "",
            "compatibility": {
                "agentscope": "==2.0.13",
                "synapse_plugin_api": "==1.0.0",
            },
            "permissions": {},
        },
    }

    def offline(*_args):
        raise HTTPException(503, "offline")

    monkeypatch.setattr(plugins, "store_once", offline)
    with Session(engine) as session:
        with pytest.raises(HTTPException) as error:
            plugins.import_package(session, ws, "attempt-1", data, result)
        assert error.value.status_code == 503
        with WorkspaceUnitOfWork(session, ws.tenant_id, ws.workspace_id):
            assert not session.exec(select(PluginVersion)).all()
        monkeypatch.setattr(plugins, "store_once", lambda key, _: ("simulated", key))
        vid = plugins.import_package(session, ws, "attempt-2", data, result)["id"]
        assert plugins.import_package(session, ws, "attempt-3", data, result)[
            "existing"
        ]
        with WorkspaceUnitOfWork(session, ws.tenant_id, ws.workspace_id):
            assert session.exec(select(PluginVersion)).one().id == vid
        if session.execute(
            text(
                "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user"
            )
        ).scalar_one():
            pytest.skip("rerun RLS assertions as app_runtime")
        for tid, wid in [(uuid4(), ws.workspace_id), (ws.tenant_id, uuid4())]:
            with WorkspaceUnitOfWork(session, tid, wid):
                assert (
                    session.execute(
                        text(
                            "SELECT count(*) FROM agentscope.plugin_version WHERE id=:id"
                        ),
                        {"id": vid},
                    ).scalar_one()
                    == 0
                )
            with (
                pytest.raises(ProgrammingError, match="row-level security"),
                WorkspaceUnitOfWork(session, tid, wid),
                session.begin_nested(),
            ):
                session.execute(
                    text(
                        "INSERT INTO agentscope.plugin_audit_event(id,tenant_id,workspace_id,plugin_id,action,request_id) VALUES(:id,:t,:w,'example.pack','upload','wrong')"
                    ),
                    {"id": uuid4(), "t": ws.tenant_id, "w": ws.workspace_id},
                )
