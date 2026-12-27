"""P5 workspace channel contracts against the migrated PostgreSQL runtime role."""

from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlmodel import Session

from app.core.config import settings
from app.core.database import engine
from app.main import app
from app.modules.agentscope.domain.resource_scope import workspace_owner_id
from app.modules.agentscope.infrastructure.persistence.channel_models import RuntimeChannel
from app.modules.agentscope.infrastructure.persistence.runtime_models import RuntimeResource
from app.modules.agentscope.infrastructure.runtime.channel_client import ChannelWorkerClient
from app.modules.agentscope.infrastructure.runtime.signature import build_signed_headers
from app.modules.agentscope.routes import channels
from app.platform.web_api import WorkspaceContext, WorkspaceUnitOfWork

BASE = "/api/v1/ai/channels"


class WorkerFixture:
    """Simulated worker only. Platform signatures are checked by runtime contracts."""

    async def health(self, workspace, request_id, channel_id, platform, secrets):
        assert workspace.workspace_id and request_id and channel_id and platform == "feishu"
        assert secrets["app_secret"].get_secret_value() == self.expected


@pytest.fixture
def scope(monkeypatch):
    client = TestClient(app)
    auth = client.post("/api/v1/login/access-token", data={
        "username": settings.FIRST_SUPERUSER, "password": settings.FIRST_SUPERUSER_PASSWORD,
    })
    assert auth.status_code == 200
    headers = {"Authorization": "Bearer " + auth.json()["access_token"]}
    actor = client.get("/api/v1/users/me", headers=headers).json()["id"]

    def workspace():
        slug = "p5-tests-" + uuid4().hex[:12]
        result = client.post("/api/v1/workspaces", headers=headers, json={"name": slug, "slug": slug})
        assert result.status_code == 200, result.text
        return result.json()

    from uuid import UUID

    first, other = workspace(), workspace()
    tenant, ws, user = UUID(first["tenant_id"]), UUID(first["id"]), UUID(actor)
    with Session(engine) as session, WorkspaceUnitOfWork(session, tenant_id=tenant, workspace_id=ws):
        def add(scope):
            agent = RuntimeResource(
                tenant_id=tenant, workspace_id=ws, owner_user_id=user, resource_type="agent", resource_scope=scope,
                name="Channel test agent", runtime_owner_id=workspace_owner_id(tenant, ws),
                runtime_resource_id=uuid4().hex, config_json={"default_model": "test-gateway-route"},
            )
            session.add(agent)
            return str(agent.id)

        primary, secondary, private = add("workspace"), add("workspace"), add("personal")
        session.commit()
    fixture = WorkerFixture()
    fixture.expected = uuid4().hex
    monkeypatch.setitem(app.dependency_overrides, channels.channel_worker, lambda: fixture)
    context = WorkspaceContext(tenant, ws, first["slug"], "active", user, "owner")
    return client, {**headers, "X-Workspace-ID": first["id"]}, {**headers, "X-Workspace-ID": other["id"]}, context, primary, secondary, private, fixture.expected


def test_channel_secret_scope_routing_and_worker_sync(scope):
    client, headers, other, ctx, primary, secondary, private, secret = scope
    body = {"name": "P5 feishu", "platform": "feishu", "default_agent_id": primary,
            "credentials": {"app_id": "p5_fixture", "app_secret": secret, "verification_token": "fixture-callback"}}
    assert client.post(BASE, headers=headers, json={**body, "default_agent_id": private}).status_code == 404
    for platform in ("feishu", "dingtalk", "discord"):
        rejected = client.post(BASE, headers=headers, json={**body, "platform": platform, "credentials": {}})
        assert rejected.status_code in {400, 422}, rejected.text
    rejected = client.post(BASE, headers=headers, json={**body, "credentials": [secret]})
    assert rejected.status_code == 422 and secret not in rejected.text
    response = client.post(BASE, headers=headers, json=body)
    assert response.status_code == 201, response.text
    assert secret not in response.text
    row = response.json()
    assert set(row["configured_fields"]) == {"app_id", "app_secret", "verification_token"}
    path = BASE + "/" + row["id"]
    from uuid import UUID

    def ciphertext():
        with Session(engine) as session, WorkspaceUnitOfWork(session, tenant_id=ctx.tenant_id, workspace_id=ctx.workspace_id):
            return session.get(RuntimeChannel, UUID(row["id"])).credentials

    original = ciphertext()
    assert secret not in original and "fixture-callback" not in original
    update = client.patch(path, headers=headers, json={"name": "Renamed", "credentials": {"app_secret": " "}})
    assert update.status_code == 200 and secret not in update.text and ciphertext() == original
    assert client.get(path, headers=other).status_code == 404
    assert client.get(path + "/routes", headers=other).status_code == 404
    assert client.get(path + "/events", headers=other).status_code == 404
    with engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM agentscope.runtime_channel WHERE id=:id"), {"id": row["id"]}).scalar_one() == 0
    for priority, agent in [(200, primary), (10, secondary)]:
        rule = client.post(path + "/routes", headers=headers, json={"agent_id": agent, "priority": priority, "external_chat_id": "chat"})
        assert rule.status_code == 201, rule.text
    matched = client.post(path + "/simulate", headers=headers, json={"chat_id": "chat", "sender_id": "sender", "text": "fixture"})
    assert matched.json()["agent_id"] == secondary
    ignored = client.post(path + "/simulate", headers=headers, json={"chat_id": "chat", "sender_id": "sender", "text": "fixture", "group": True})
    assert ignored.json()["status"] == "ignored"
    health = client.post(path + "/sync", headers=headers)
    assert health.status_code == 200 and health.json()["sync_status"] == "healthy" and secret not in health.text


def test_channel_tables_force_rls():
    with engine.connect() as connection:
        flags = connection.execute(text("""
            SELECT nspname, relname, relrowsecurity, relforcerowsecurity FROM pg_class
            JOIN pg_namespace ON pg_namespace.oid=pg_class.relnamespace
            WHERE (nspname='agentscope' AND relname IN ('runtime_channel', 'runtime_channel_route', 'runtime_channel_event'))
               OR (nspname='public' AND relname IN ('workspace', 'workspacemembership'))
        """)).all()
    assert len(flags) == 5 and all(enabled and forced for _, _, enabled, forced in flags)


@pytest.mark.anyio
async def test_worker_request_is_signed(monkeypatch):
    from app.modules.agentscope.domain.resource_scope import actor_owner_id

    secret = uuid4().hex + uuid4().hex
    monkeypatch.setenv("AGENTSCOPE_CHANNEL_INTERNAL_TOKEN", secret)
    monkeypatch.setenv("AGENTSCOPE_CHANNEL_WORKER_URL", "http://127.0.0.1:12345")
    workspace = WorkspaceContext(uuid4(), uuid4(), "test", "active", uuid4(), "owner")
    origin = httpx.AsyncClient

    def check(request):
        t, w, u = workspace.tenant_id, workspace.workspace_id, workspace.user_id
        signature = build_signed_headers(
            secret=secret, method="POST", path=request.url.path, body_bytes=request.content,
            tenant_id=str(t), workspace_id=str(w), actor_user_id=str(u), workspace_owner_id=workspace_owner_id(t, w),
            runtime_owner_id=actor_owner_id(t, w, u), request_id="p5-test", timestamp=int(request.headers["x-synapse-timestamp"]),
        )
        assert request.headers["x-tenant-id"] == str(t)
        assert request.headers["x-user-id"] == signature["X-User-ID"]
        assert request.headers["x-synapse-signature"] == signature["X-Synapse-Signature"]
        return httpx.Response(200, json={"status": "healthy"})

    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: origin(transport=httpx.MockTransport(check), **kwargs))
    assert (await ChannelWorkerClient().health(workspace, "p5-test", uuid4(), "feishu", {})).status == "healthy"


def test_credentials_probe_and_epoch(scope,monkeypatch):
    import os
    from redis import Redis
    from uuid import UUID
    from app.modules.agentscope.routes.gateway_channels import Owner,fence
    from app.modules.agentscope.infrastructure.runtime.channel_client import WorkerUnavailable
    from fastapi import HTTPException
    client,h,_,ws,aid,_,_,secret=scope
    body={"name":"demo","platform":"feishu","default_agent_id":aid,"credentials":{"app_id":"id","app_secret":secret,"verification_token":"fixture"}}
    original=client.post(BASE,headers=h,json=body).json()
    path=BASE+"/"+original["id"]
    worker=app.dependency_overrides[channels.channel_worker]()
    async def fail(*_args):
        raise WorkerUnavailable
    monkeypatch.setattr(worker,"health",fail)
    update={"credentials":{"app_secret":"candidate"},"expected_revision":1}
    assert client.patch(path,headers=h,json=update).status_code==422
    assert client.get(path,headers=h).json()["revision"]==1
    async def success(*args):
        assert args[-1]["app_secret"].get_secret_value()=="candidate"
    monkeypatch.setattr(worker,"health",success)
    assert client.patch(path,headers=h,json=update).json()["revision"]==2
    assert client.patch(path,headers=h,json=update).status_code==409
    if not os.getenv("AGENTSCOPE_REDIS_HOST"):
        return
    with Session(engine) as db,WorkspaceUnitOfWork(db,tenant_id=ws.tenant_id,workspace_id=ws.workspace_id):
        row=db.get(RuntimeChannel,UUID(original["id"]))
        row.transport_mode="gateway"
        row.enabled=True
        row.lease_epoch=1
        row.lease_owner="a"
        old=Owner(channel_id=row.id,revision=2,pod="a",epoch=1)
        new=Owner(channel_id=row.id,revision=2,pod="b",epoch=2)
        key=f"synapse:{{{ws.tenant_id}:{ws.workspace_id}}}:im:gateway-lease:{row.id}"
        with Redis(host=os.environ["AGENTSCOPE_REDIS_HOST"],port=int(os.environ["AGENTSCOPE_REDIS_PORT"]),password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,db=int(os.getenv("AGENTSCOPE_REDIS_DB","0"))) as r:
            r.set(key,"a:1",ex=30)
            fence(row,ws,old)
            r.set(key,"b:2",ex=30)
            with pytest.raises(HTTPException):
                fence(row,ws,old)
            fence(row,ws,new,takeover=True)
            row.lease_epoch=2
            row.lease_owner="b"
            with pytest.raises(HTTPException):
                fence(row,ws,old,takeover=True)
            fence(row,ws,new)
