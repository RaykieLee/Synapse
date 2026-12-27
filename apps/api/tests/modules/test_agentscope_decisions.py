"""Migrated PostgreSQL and authenticated API, simulated remote MCP only."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import httpx
import pytest
from sqlmodel import Session, select

from app.core.config import settings
from app.core.database import engine
from app.modules.agentscope.application import action_plans as plans
from app.modules.agentscope.application.resource_service import _encrypt_auth_header
from app.modules.agentscope.application.workspace_assembly import (
    runtime_context,
    scoped,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.infrastructure.runtime.decision_mcp import McpService
from app.modules.agentscope.infrastructure.runtime.signature import build_signed_headers
from app.platform.web_api import WorkspaceContext

MCP = "http://127.0.0.1:58794/todo/mcp"
SECRET = "test-only-authentication-" * 3


def setup_workspace(client):
    auth = client.post(
        "/api/v1/login/access-token",
        data={
            "username": settings.FIRST_SUPERUSER,
            "password": settings.FIRST_SUPERUSER_PASSWORD,
        },
    ).json()
    headers = {"Authorization": "Bearer " + auth["access_token"]}
    actor = UUID(client.get("/api/v1/users/me", headers=headers).json()["id"])
    slug = "decision-" + uuid4().hex[:10]
    row = client.post(
        "/api/v1/workspaces", headers=headers, json={"name": slug, "slug": slug}
    ).json()
    ws = WorkspaceContext(
        UUID(row["tenant_id"]), UUID(row["id"]), slug, "active", actor, "owner"
    )
    headers["X-Workspace-ID"] = str(ws.workspace_id)
    ctx = runtime_context(ws, uuid4().hex)
    mid = uuid4()
    header = _encrypt_auth_header(
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        resource_id=mid,
        auth_header="Bearer mcp-test",
    )
    aid, sid = uuid4(), uuid4()

    def resource(rid, kind, config):
        return RuntimeResource(
            id=rid,
            tenant_id=ws.tenant_id,
            workspace_id=ws.workspace_id,
            owner_user_id=actor,
            resource_type=kind,
            resource_scope="personal",
            name=kind,
            runtime_owner_id=ctx.runtime_owner_id,
            runtime_resource_id=rid.hex,
            config_json=config,
        )

    with Session(engine) as session, scoped(session, ws):
        session.add(
            resource(
                mid,
                "mcp",
                {"transport": "http", "url": MCP, "encrypted_auth_header": header},
            )
        )
        session.add(
            resource(
                aid,
                "agent",
                {
                    "engine": "builtin.harness.structured_decision",
                    "decision_services": {
                        "todo": {
                            "resource_id": str(mid),
                            "prepare_tool": "prepare",
                            "allowed_domains": ["task"],
                            "direct_tools": ["mark"],
                        }
                    },
                },
            )
        )
        session.add(
            resource(
                sid, "session", {"runtime_agent_id": aid.hex, "agent_id": str(aid)}
            )
        )
        session.commit()
    return ws, ctx, headers, aid, sid


def signed(client, ctx, sid, operation, name, arguments, turn=None, **extra):
    path = "/api/v1/ai/internal/decisions/turn"
    raw = json.dumps(
        {
            **extra,
            "session_id": sid.hex,
            "operation": operation,
            "name": name,
            "arguments": arguments,
        }
    ).encode()
    headers = build_signed_headers(
        secret=SECRET,
        method="POST",
        path=path,
        body_bytes=raw,
        runtime_owner_id=ctx.runtime_owner_id,
        workspace_owner_id=ctx.workspace_owner_id,
        tenant_id=str(ctx.tenant_id),
        workspace_id=str(ctx.workspace_id),
        actor_user_id=str(ctx.actor_user_id),
        request_id=turn or uuid4().hex,
    )
    response = client.post(
        path, content=raw, headers={**headers, "Content-Type": "application/json"}
    )
    return response


def prepare(client, ctx, sid):
    response = signed(client, ctx, sid, "prepare", "add", {"title": "draft"})
    assert response.status_code == 200, response.text
    plan = response.json()
    return {
        "plan_id": plan["id"],
        "snapshot": plan["snapshot"],
        "digest": plan["digest"],
        "verdict": "confirm",
        "decision_turn_id": uuid4().hex,
    }


class Fixture:
    def __init__(self):
        self.paths = []
        self.fail = False

    def __call__(self, request):
        assert request.headers["authorization"] == "Bearer mcp-test"
        self.paths.append(request.url.path)
        if request.method == "GET":
            return httpx.Response(
                200,
                json={
                    "payload": {
                        "composition_rules": [
                            {
                                "rule_id": "two",
                                "composition": "independent",
                                "any_single_step": True,
                            }
                        ],
                        "tools": [
                            {
                                "name": "mark",
                                "level": "direct",
                                "require_confirm": False,
                                "audience": "model-and-server",
                            },
                            {"name": "prepare", "level": "prepare"},
                            {
                                "name": "submit",
                                "level": "execute",
                                "audience": "server-only",
                            },
                        ],
                        "prepare_actions": [
                            {
                                "action_type": "add",
                                "domain": "task",
                                "level": "execute",
                                "require_confirm": True,
                                "params_schema": {"type": "object"},
                            }
                        ],
                    }
                },
            )
        raw = json.loads(request.content)
        result = {}
        if raw["method"] == "tools/list":
            result = {
                "tools": [
                    {"name": n, "inputSchema": {"type": "object"}}
                    for n in ["prepare", "submit", "mark"]
                ]
            }
        if raw["method"] == "tools/call":
            if raw["params"]["name"] == "prepare":
                payload = {
                    "action_result": "pending",
                    "payload": {
                        "action_id": uuid4().hex,
                        "action_type": "add",
                        "params": {"title": "draft"},
                        "presentation": {"title": "Create task"},
                    },
                }
            else:
                if self.fail:
                    raise httpx.ReadTimeout("simulated timeout")
                payload = {"action_result": "succeeded"}
            result = {"structuredContent": payload}
        return httpx.Response(
            200, json={"jsonrpc": "2.0", "id": raw["id"], "result": result}
        )


@pytest.fixture
def scenario(client, monkeypatch):
    monkeypatch.setenv("AGENTSCOPE_TRUSTED_LOCAL", "true")
    monkeypatch.setenv("AGENTSCOPE_DEV_MCP_URL", MCP)
    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", SECRET)
    fixture = Fixture()
    original = McpService.request

    async def request(self, *args, **kwargs):
        self.transport = httpx.MockTransport(fixture)
        return await original(self, *args, **kwargs)

    monkeypatch.setattr(McpService, "request", request)
    ws, ctx, h, aid, sid = setup_workspace(client)
    return ws, ctx, h, aid, sid, fixture, f"/api/v1/ai/sessions/{sid}/plan"


def test_concurrent_single_rtt(client, scenario):
    ws, ctx, h, aid, sid, fixture, path = scenario
    body = prepare(client, ctx, sid)
    assert fixture.paths == [
        "/todo/mcp",
        "/todo/mcp",
        "/todo/mcp/model-tools",
        "/todo/mcp",
    ]
    assert (
        client.post(path, headers=h, json={**body, "digest": "0" * 64}).status_code
        == 409
    )
    assert (
        client.post(
            path.replace(str(sid), str(uuid4())), headers=h, json=body
        ).status_code
        == 404
    )
    with ThreadPoolExecutor(2) as pool:
        results = list(
            pool.map(lambda _: client.post(path, headers=h, json=body), range(2))
        )
    assert all(r.status_code == 200 for r in results), [r.text for r in results]
    assert fixture.paths[4:] == ["/todo/mcp"]
    assert client.get(path, headers=h).json()["state"] == "succeeded"
    with Session(engine) as session, scoped(session, ws):
        assert len(session.exec(select(plans.Grant)).all()) == 1


def test_cancel_expiry_and_timeout(client, scenario):
    ws, ctx, h, aid, sid, fixture, path = scenario
    first = prepare(client, ctx, sid)
    assert (
        client.post(path, headers=h, json={**first, "verdict": "cancel"}).json()[
            "state"
        ]
        == "cancelled"
    )
    second = prepare(client, ctx, sid)
    assert client.post(path, headers=h, json=first).status_code == 409
    with Session(engine) as session, scoped(session, ws):
        p = plans.current(session, ws, sid, aid)
        p.created_at = datetime.now(UTC) - timedelta(minutes=2)
        p.expires_at = datetime.now(UTC) - timedelta(minutes=1)
        p.plan_sha256 = plans.fingerprint(p)
        second["digest"] = p.plan_sha256
        session.commit()
    assert client.post(path, headers=h, json=second).json()["state"] == "expired"
    fixture.fail = True
    third = prepare(client, ctx, sid)
    assert client.post(path, headers=h, json=third).json()["state"] == "unknown"
    after = len(fixture.paths)
    assert client.get(path, headers=h).json()["state"] == "unknown"
    assert client.post(path, headers=h, json=third).json()["state"] == "unknown"
    assert len(fixture.paths) == after
    with Session(engine) as session:
        with scoped(session, ws):
            grant = session.exec(select(plans.Grant)).one()
        plans.finish(
            session, ws, grant.plan_id, grant.execution_request_id, "succeeded"
        )
    assert client.get(path, headers=h).json()["state"] == "succeeded"


def test_direct_budget(client, scenario):
    ws, ctx, h, aid, sid, fixture, path = scenario
    turn = uuid4().hex
    for v, status in [(1, 200), (1, 409), (2, 200), (3, 409)]:
        r = signed(client, ctx, sid, "direct", "mark", {"v": v}, turn)
        assert r.status_code == status, r.text
    assert len(fixture.paths) == 5
    fixture.fail = True
    assert (
        signed(client, ctx, sid, "direct", "mark", {}).json()["action_result"]
        == "unknown"
    )
    assert signed(client, ctx, sid, "direct", "mark", {}).status_code == 409


def test_workflow_resume(client, scenario):
    ws, ctx, h, aid, sid, fixture, path = scenario
    r = signed(
        client,
        ctx,
        sid,
        "workflow",
        "two",
        {
            "actions": [
                {"name": "add", "arguments": {"v": v}, "targets": [str(v)]}
                for v in [1, 2]
            ]
        },
    )
    assert r.status_code == 200, r.text

    def confirm(p):
        return client.post(
            path,
            headers=h,
            json={
                "plan_id": p["id"],
                "snapshot": p["snapshot"],
                "digest": p["digest"],
                "verdict": "confirm",
                "decision_turn_id": uuid4().hex,
            },
        )

    first = r.json()
    second = confirm(first)
    assert second.status_code == 200, second.text
    assert confirm(first).status_code == 409
    restored = client.get(path, headers=h).json()
    assert restored == second.json()
    assert restored["presentation"]["index"] == 1
    assert restored["presentation"]["targets"] == ["2"]
    assert confirm(restored).json()["state"] == "succeeded"
    assert len(fixture.paths) == 7


def test_two_existing_conversations(client, scenario):
    ws, ctx, h, aid, sid, fixture, path = scenario
    sid2 = uuid4()
    with Session(engine) as session, scoped(session, ws):
        session.add(
            RuntimeResource(
                id=sid2,
                tenant_id=ws.tenant_id,
                workspace_id=ws.workspace_id,
                owner_user_id=ws.user_id,
                resource_type="session",
                resource_scope="personal",
                name="second",
                runtime_owner_id=ctx.runtime_owner_id,
                runtime_resource_id=sid2.hex,
                config_json={"runtime_agent_id": aid.hex, "agent_id": str(aid)},
            )
        )
        session.commit()
    a = prepare(client, ctx, sid)
    b = prepare(client, ctx, sid2)
    path2 = path.replace(str(sid), str(sid2))
    assert client.post(path2, headers=h, json=a).status_code == 409
    assert client.post(path, headers=h, json=b).status_code == 409
    assert len(fixture.paths) == 8
    assert client.post(path2, headers=h, json=b).json()["state"] == "succeeded"
    assert client.get(path, headers=h).json()["state"] == "awaiting_confirmation"


def test_workspace_peer_cannot_confirm(client, scenario, db):
    from app import crud
    from app.models import UserCreate
    from tests.utils.user import user_authentication_headers

    ws, ctx, h, aid, sid, fixture, path = scenario
    password = uuid4().hex
    peer = crud.create_user(
        session=db,
        tenant_id=ws.tenant_id,
        user_create=UserCreate(email=uuid4().hex + "@example.com", password=password),
    )
    added = client.put(
        f"/api/v1/workspaces/{ws.workspace_id}/members/{peer.id}",
        headers=h,
        json={"role": "admin"},
    )
    assert added.status_code == 200, added.text
    headers = user_authentication_headers(
        client=client, email=peer.email, password=password
    )
    headers["X-Workspace-ID"] = str(ws.workspace_id)
    assert (
        client.get(f"/api/v1/workspaces/{ws.workspace_id}", headers=headers).json()[
            "my_role"
        ]
        == "admin"
    )
    body = prepare(client, ctx, sid)
    n = len(fixture.paths)
    for response in [
        client.get(path, headers=headers),
        client.post(path, headers=headers, json=body),
    ]:
        assert response.status_code in {403, 404}, response.text
        assert body["digest"] not in response.text
    assert len(fixture.paths) == n
    assert client.post(path, headers=h, json=body).json()["state"] == "succeeded"
    assert len(fixture.paths) == n + 1


@pytest.mark.parametrize("timeout", [True,False])
def test_persisted_dm_card(client, scenario, timeout, monkeypatch):
    platform="feishu"
    import asyncio
    from types import SimpleNamespace

    from fastapi import HTTPException
    from pydantic import SecretStr

    from app.modules.agentscope.application.channel_cards import bind, click, preview
    from app.modules.agentscope.application.channel_service import update_credentials
    from app.modules.agentscope.domain.channel_contracts import CardClick
    from app.modules.agentscope.infrastructure.persistence.channel_models import (
        RuntimeChannel,
    )

    ws, ctx, h, aid, sid, fixture, path = scenario
    prepare(client, ctx, sid)
    cid = uuid4()
    secrets = {
        k: SecretStr(v)
        for k, v in {
            "app_id": "id",
            "app_secret": "sample",
            "owner_open_id": "owner",
            "encrypt_key": "key",
        }.items()
    }
    pending = SimpleNamespace(
        channel_id=cid, agent_id=aid, revision=1, platform=platform
    )
    with Session(engine) as db:
        with scoped(db, ws):
            agent = db.get(RuntimeResource, aid)
            agent.resource_scope = "workspace"
            channel = RuntimeChannel(
                id=cid,
                tenant_id=ws.tenant_id,
                workspace_id=ws.workspace_id,
                created_by=ws.user_id,
                name="demo",
                default_agent_id=aid,
                session_strategy="sender",
                mention_required=True,
                enabled=True,
                platform=platform,
                credentials="{}",
                configured_fields="[]",
            )
            update_credentials(channel, secrets)
            db.add(channel)
            db.commit()
        event = SimpleNamespace(sender_id="owner", chat_id="dm", group=True)
        assert not preview(db, ws, pending, event, sid, secrets)
        event.group = False
        view = preview(db, ws, pending, event, sid, secrets)
        assert bind(db, ws, pending, event, sid, view, "msg")
    action = CardClick(
        sender="owner",
        chat="dm",
        event_id="click",
        message="msg",
        action="confirm",
        version=2,
    )

    def invoke(change):
        with Session(engine) as db:
            try:
                return asyncio.run(
                    click(db, ws, cid, 1, action.model_copy(update=change), uuid4().hex)
                )["state"]
            except HTTPException as exc:
                return exc.status_code

    before = len(fixture.paths)
    assert invoke({"sender": "peer"}) == 403 and invoke({"chat": "group"}) == 403
    assert len(fixture.paths) == before
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(invoke, [{}, {}]))
    assert set(results) == {"succeeded", 403}
    assert invoke({}) == 403 and len(fixture.paths) == before + 1
    assert client.get(path, headers=h).json()["state"] == "succeeded"

    from app.modules.agentscope.application.notifications import consume

    with Session(engine) as db:
        assert len(consume(db, ws, sid)) == 1
        assert consume(db, ws, sid) == []

    import hashlib
    import hmac

    from sqlalchemy import text

    from app.platform.public_api import get_sensitive_value_protector

    code = uuid4().hex
    url = "https://callback.invalid/form"
    key = uuid4().hex
    encrypted = get_sensitive_value_protector().encrypt(
        json.dumps(
            [[str(ws.tenant_id), str(ws.workspace_id), code, url, "synapse_hmac"], key]
        )
    )
    with Session(engine) as db, scoped(db, ws):
        db.execute(
            text("""INSERT INTO agentscope.runtime_card_callback_profiles
        (id,tenant_id,workspace_id,profile_code,encrypted_secrets,card_action_url)
        VALUES(:id,:tid,:wid,:code,:secret,:url)"""),
            {
                "id": uuid4(),
                "tid": ws.tenant_id,
                "wid": ws.workspace_id,
                "code": code,
                "secret": encrypted,
                "url": url,
            },
        )
        db.execute(
            text("""INSERT INTO agentscope.runtime_card_bindings
        (id,tenant_id,workspace_id,channel_id,card_codec_id,binding_kind,card_message_id,conversation_id,recipient_id,session_id,owner_user_id,channel_revision,expires_at,card_context_json,callback_profile_code,external_ref)
        SELECT :id,tenant_id,workspace_id,channel_id,card_codec_id,'form','form',conversation_id,recipient_id,session_id,owner_user_id,channel_revision,expires_at,cast(:context as jsonb),:code,'r1'
        FROM agentscope.runtime_card_bindings WHERE channel_id=:cid AND card_message_id='msg'"""),
            {
                "id": uuid4(),
                "code": code,
                "cid": cid,
                "context": json.dumps(
                    {
                        "profile_revision": 1,
                        "version": 2,
                        "inputs": [{"id": "note", "required": True, "maxLength": 12}],
                    }
                ),
            },
        )
        db.commit()
    web_path = f"/api/v1/ai/sessions/{sid}/cards"
    listing = client.get(web_path, headers=h)
    assert listing.status_code == 200
    web = listing.json()[0]
    assert web["kind"] == "form" and web["state"] == "pending"
    assert "callback" not in listing.text and "encrypted" not in listing.text
    submit_path = web_path + "/" + web["id"] + "/submit"
    assert (
        client.post(
            submit_path, headers=h, json={"inputs": {"note": "确认"}, "version": 1}
        ).status_code
        == 422
    )
    submits = []

    async def callback(self, target, *, content, headers):
        assert target == url and json.loads(content)["inputs"] == {"note": "确认"}
        assert hmac.compare_digest(
            headers["X-Synapse-Signature"],
            hmac.new(
                key.encode(),
                headers["X-Synapse-Timestamp"].encode() + b"." + content,
                hashlib.sha256,
            ).hexdigest(),
        )
        submits.append(headers["Idempotency-Key"])
        if timeout:
            raise httpx.ReadTimeout("simulated unknown")
        return httpx.Response(204)

    monkeypatch.setattr(httpx.AsyncClient, "post", callback)
    form = {
        "action": "submit",
        "message": "form",
        "event_id": "submit",
        "inputs": {"note": "确认"},
    }
    assert invoke(form) == 409
    monkeypatch.setenv("SYNAPSE_CARD_CALLBACK_URLS", url)
    assert invoke({**form, "inputs": {}}) == 422
    assert invoke({**form, "sender": "other"}) == 403
    with ThreadPoolExecutor(2) as pool:
        im = pool.submit(invoke, form)
        web_result = client.post(
            submit_path, headers=h, json={"inputs": form["inputs"], "version": 2}
        )
        outcomes = [
            im.result(),
            web_result.json()["state"]
            if web_result.status_code == 200
            else web_result.status_code,
        ]
    assert set(outcomes) == {403, "unknown" if timeout else "succeeded"}
    assert invoke(form) == 403 and len(submits) == 1
    web = client.get(web_path, headers=h).json()[0]
    assert web["state"] == ("unknown" if timeout else "succeeded")
    assert (
        client.post(
            submit_path, headers=h, json={"inputs": {"note": "确认"}, "version": 2}
        ).status_code
        == 403
    )
    assert len(submits) == 1
    with Session(engine) as db:
        assert len(consume(db, ws, sid)) == 1 and not consume(db, ws, sid)


def test_mcp_slot_and_digest(scenario, monkeypatch):
    import asyncio

    from fastapi import HTTPException

    from app.modules.agentscope.routes.plugin_bindings import check_services

    ws, _, _, aid, *_ = scenario
    spec = {
        "slot": "todo",
        "prepare_tool": "prepare",
        "auth_credential_ref": {"slot": "token"},
        "endpoint_param": "ENDPOINT",
    }
    manifest = {
        "id": "demo",
        "version": "1.0.0",
        "domain_pack": {
            "integrity": {"content_sha256": "a" * 64},
            "mcp_services": [spec],
        },
    }
    bundle = {
        "name": "demo",
        "version": "1.0.0",
        "sha256": "a" * 64,
        "policy": "pin_exact",
    }

    async def catalog(_self, *, refresh):
        assert refresh
        return {
            "content_bundles": [bundle],
            "tools": [{"name": "prepare", "level": "prepare"}],
            "schemas": {"prepare": {}},
        }

    monkeypatch.setattr(McpService, "discover", catalog)
    with Session(engine) as db, scoped(db, ws):
        agent = db.get(RuntimeResource, aid)
        agent.resource_scope = "workspace"
        db.flush()
        with pytest.raises(HTTPException):
            asyncio.run(check_services(db, ws, aid, manifest))
        mcp = db.exec(
            select(RuntimeResource).where(RuntimeResource.resource_type == "mcp")
        ).one()
        mcp.resource_scope = "workspace"
        db.flush()
        assert asyncio.run(check_services(db, ws, aid, manifest)) == [
            "ENDPOINT",
            "token",
        ]
        bundle["sha256"] = "b" * 64
        with pytest.raises(HTTPException):
            asyncio.run(check_services(db, ws, aid, manifest))


@pytest.mark.parametrize("code", [0, 230020, 500])
def test_signed_im_peer(client, scenario, code):
    import asyncio
    import hashlib
    import os
    import threading
    import time
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from types import SimpleNamespace

    from pydantic import SecretStr
    from sqlalchemy import text

    from app.modules.agentscope.application import notifications as n
    from app.modules.agentscope.application.channel_cards import bind, preview
    from app.modules.agentscope.application.channel_service import update_credentials
    from app.modules.agentscope.infrastructure.persistence.channel_models import (
        RuntimeChannel,
    )

    if (
        os.getenv("AGENTSCOPE_CHANNEL_WORKER_URL") != "http://127.0.0.1:58175"
        or os.getenv("LOCAL_IM_PEER") != "1"
    ):
        pytest.skip("requires disposable loopback channel worker")
    platform = "feishu"
    ws, ctx, h, aid, sid, fixture, path = scenario
    verdict = prepare(client, ctx, sid)
    cid = uuid4()
    secrets = {
        k: SecretStr(v)
        for k, v in {
            "app_id": "id",
            "app_secret": "sample",
            "owner_open_id": "owner",
            "encrypt_key": "key",
        }.items()
    }
    pending = SimpleNamespace(
        channel_id=cid, agent_id=aid, revision=1, platform=platform
    )
    with Session(engine) as db:
        with scoped(db, ws):
            agent = db.get(RuntimeResource, aid)
            agent.resource_scope = "workspace"
            channel = RuntimeChannel(
                id=cid,
                tenant_id=ws.tenant_id,
                workspace_id=ws.workspace_id,
                created_by=ws.user_id,
                name="demo",
                default_agent_id=aid,
                session_strategy="sender",
                mention_required=True,
                enabled=True,
                platform=platform,
                credentials="{}",
                configured_fields="[]",
            )
            update_credentials(channel, secrets)
            db.add(channel)
            db.commit()
        event = SimpleNamespace(sender_id="owner", chat_id="dm", group=True)
        assert not preview(db, ws, pending, event, sid, secrets)
        event.group = False
        view = preview(db, ws, pending, event, sid, secrets)
        assert bind(db, ws, pending, event, sid, view, "msg")

        assert bind(db, ws, pending, event, sid, view, "other")
    calls = []

    class Peer(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            status = 200
            if self.path.endswith("/internal"):
                result = {"tenant_access_token": "fixture"}
            else:
                assert self.headers["authorization"] == "Bearer fixture"
                calls.append((self.command, self.path, body))
                patch = self.command == "PATCH"
                status = 500 if patch and code == 500 else 200
                result = {"code": code if patch else 0}
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(result).encode())

        do_PATCH = do_POST

    with ThreadingHTTPServer(("127.0.0.1", 58174), Peer) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            raw = json.dumps(
                {
                    "header": {
                        "app_id": "id",
                        "event_type": "card.action.trigger",
                        "event_id": "click",
                    },
                    "event": {
                        "operator": {"open_id": "owner"},
                        "context": {"open_chat_id": "dm", "open_message_id": "msg"},
                        "action": {
                            "value": {"button_id": "cancel", "action": "cancel", "v": 2}
                        },
                    },
                }
            ).encode()
            ts = str(int(time.time()))
            headers = {
                "x-lark-request-timestamp": ts,
                "x-lark-request-nonce": "nonce",
                "x-lark-signature": hashlib.sha256(
                    (ts + "noncekey").encode() + raw
                ).hexdigest(),
            }
            url = f"/api/v1/ai/channels/webhooks/feishu/{cid}?tenant={ws.tenant_id}&workspace={ws.workspace_id}"
            response = client.post(url, content=raw, headers=headers)
            assert response.status_code == 200, response.text
            assert client.post(url, content=raw, headers=headers).status_code == 403
            assert client.get(path, headers=h).json()["state"] == "cancelled"
            assert {item[1] for item in calls if item[0] == "PATCH"} == {
                "/open-apis/im/v1/messages/msg",
                "/open-apis/im/v1/messages/other",
            }
            assert "已取消" in calls[0][2]["content"]
            assert len(calls) == (4 if code == 230020 else 2)
            if code == 230020:
                assert (
                    calls[1][1].endswith("/reply")
                    and "原卡片已失效" in calls[1][2]["content"]
                )
            from app.modules.agentscope.application import card_outbox

            with Session(engine) as db, scoped(db, ws):
                states = db.execute(
                    text(
                        "SELECT state,card_context_json->>'sync' FROM agentscope.runtime_card_bindings"
                    )
                ).all()
                assert states == [("done", "unknown" if code == 500 else "sent")] * 2
            with Session(engine) as db:
                assert len(n.consume(db, ws, sid)) == 1
                assert n.consume(db, ws, sid) == []
            if code == 0:
                verdict = prepare(client, ctx, sid)
                with Session(engine) as db:
                    view = preview(db, ws, pending, event, sid, secrets)
                    for name in ("web1", "web2"):
                        assert bind(db, ws, pending, event, sid, view, name)
                assert (
                    client.post(path, headers=h, json=verdict).json()["state"]
                    == "succeeded"
                )
                assert {item[1].split("/")[-1] for item in calls[2:]} == {
                    "web1",
                    "web2",
                }
                assert all("已执行" in item[2]["content"] for item in calls[2:])
                with Session(engine) as db, scoped(db, ws):
                    db.execute(
                        text("""UPDATE agentscope.runtime_card_bindings SET updated_at=now()-interval '2 minutes',
                     card_context_json=card_context_json || '{"sync":"claimed","sync_token":"stale"}'::jsonb WHERE card_message_id='web2'""")
                    )
                    db.commit()
                with ThreadPoolExecutor(2) as pool:
                    list(
                        pool.map(
                            lambda _: asyncio.run(card_outbox.drain(engine, ws)),
                            range(2),
                        )
                    )
                assert len(calls) == 5 and calls[-1][1].endswith("/web2")
                with Session(engine) as db:
                    assert n.consume(db, ws, sid) == []
            with Session(engine) as db:

                async def unavailable(*args):
                    raise TimeoutError

                with scoped(db, ws):
                    assert not n.notice_target(db, cid, [uuid4()], aid)
                n.queue(
                    db,
                    ws,
                    aid,
                    "demo",
                    "1.0.0",
                    "event",
                    "alert",
                    ws.user_id,
                    sid,
                    {"facts": {"name": "青山"}},
                    {"fields": [{"key": "name", "required": True}], "max_chars": 32},
                    "青山待处理",
                    channel=f"{cid}:1",
                )
                db.commit()

                def compete(_):
                    with Session(engine) as contender:
                        return asyncio.run(n.process(contender, ws, model=unavailable))

                with ThreadPoolExecutor(3) as pool:
                    assert any(list(pool.map(compete, range(3))))
                assert sum("?receive_id_type=open_id" in req[1] for req in calls) == 1
                with scoped(db, ws):
                    assert (
                        db.execute(
                            text(
                                "select status from agentscope.runtime_notification_deliveries"
                            )
                        ).scalar_one()
                        == "sent"
                    )
                assert not asyncio.run(n.process(db, ws, model=unavailable))
                if os.getenv("LOCAL_NOTICE_RECEIPTS") == "1":
                    with scoped(db, ws):
                        db.execute(
                            text(
                                "UPDATE agentscope.runtime_notification_deliveries SET status='unknown',next_attempt_at=now()"
                            )
                        )
                        db.commit()
                    with scoped(db, ws):
                        row = db.execute(
                            text(
                                "select id,channel_id from agentscope.runtime_notification_deliveries"
                            )
                        ).one()
                    key = f"synapse:{{{ws.tenant_id}:{ws.workspace_id}}}:notice-receipt:{row.channel_id}:{row.id}"
                    redis, _ = n.silent_queue(ws, "", "")
                    with redis:
                        valid = redis.get(key)
                        assert valid
                        redis.set(key, "forged", ex=60)
                        assert n.reconcile_notices(db, ws) == 0
                        redis.set(key, valid, ex=60)
                    with scoped(db, ws):
                        db.execute(
                            text(
                                "UPDATE agentscope.runtime_notification_deliveries SET next_attempt_at=now() WHERE status='unknown'"
                            )
                        )
                        db.commit()
                    assert n.reconcile_notices(db, ws) == 1
                    assert n.reconcile_notices(db, ws) == 0
                    assert not asyncio.run(n.process(db, ws, model=unavailable))
                    assert (
                        sum("?receive_id_type=open_id" in req[1] for req in calls) == 1
                    )
                assert calls[-1][1].endswith("?receive_id_type=open_id")
                assert (
                    calls[-1][2]["receive_id"] == "owner"
                    and "青山待处理" in calls[-1][2]["content"]
                )
        finally:
            server.shutdown()
            thread.join()


def test_reconcile_uncertain_plan(client, scenario, monkeypatch):
    import asyncio

    from app.modules.agentscope.application.reconcile import reconcile_due

    ws, ctx, h, aid, sid, fixture, path = scenario
    body = prepare(client, ctx, sid)
    fixture.fail = True
    assert client.post(path, headers=h, json=body).json()["state"] == "unknown"
    before = len(fixture.paths)
    lookups = []

    async def discover(self):
        return {
            "tools": [
                {
                    "name": "result",
                    "level": "readonly",
                    "purpose": "execution_status",
                    "audience": "server-only",
                }
            ],
            "schemas": {"result": {}},
        }

    async def call(self, name, query):
        assert name == "result"
        lookups.append(query)
        return {
            **query,
            "action_result": "succeeded",
            "snapshot_id": query["snapshot_id"] if len(lookups) > 1 else "other",
        }

    monkeypatch.setattr(McpService, "discover", discover)
    monkeypatch.setattr(McpService, "call", call)
    for expected in ["unknown", "succeeded", "succeeded"]:
        with Session(engine) as db, scoped(db, ws):
            plan = plans.current(db, ws, sid, aid)
            plan.updated_at = datetime.now(UTC) - timedelta(minutes=1)
            db.commit()
        asyncio.run(reconcile_due(engine, ws))
        assert client.get(path, headers=h).json()["state"] == expected
    assert (
        len(lookups) == 2 and lookups[0] == lookups[1] and len(fixture.paths) == before
    )


def test_turn_lease_switch_and_revoke(client, scenario):
    from app.modules.agentscope.infrastructure.persistence.plugin_models import (
        PluginArtifact,
        PluginBinding,
        PluginVersion,
    )

    ws, ctx, h, aid, sid, fixture, path = scenario
    common = dict(
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        plugin_type="domain_pack",
        plugin_id="test.lease",
    )
    bid, art = uuid4(), uuid4()
    pins = []
    with Session(engine) as db, scoped(db, ws):
        db.add(
            PluginArtifact(
                **common,
                id=art,
                owner_user_id=ws.user_id,
                display_name="lease",
                trust_tier="workspace_custom",
            )
        )
        db.flush()
        for revision, domains in enumerate((["task"], ["mail"]), 1):
            vid = uuid4()
            sha = str(revision) * 64
            pins.append(
                dict(
                    binding_id=str(bid),
                    version_id=str(vid),
                    revision=revision,
                    sha256=sha,
                    turn_id=uuid4().hex,
                )
            )
            db.add(
                PluginVersion(
                    **common,
                    id=vid,
                    artifact_id=art,
                    semver=f"{revision}.0.0",
                    trust_tier="workspace_custom",
                    lifecycle_state="active",
                    artifact_format="zip",
                    object_bucket="local",
                    object_key=vid.hex,
                    sha256=sha,
                    size_bytes=1,
                    synapse_api_range="*",
                    agentscope_spec="*",
                    isolation_mode="data_only",
                    manifest_json={
                        "domain_pack": {
                            "mcp_services": [],
                            "recommended_agent_defaults": {
                                "prepare_action_domains": domains,
                                "retain_readonly_results": revision == 2,
                            },
                        }
                    },
                    uploaded_by=ws.user_id,
                )
            )
        db.flush()
        db.add(
            PluginBinding(
                **common,
                id=bid,
                target_id=aid,
                target_kind="agent",
                active_version_id=UUID(pins[0]["version_id"]),
                pinned_semver="1.0.0",
                pinned_sha256="1" * 64,
                health_state="healthy",
                updated_by=ws.user_id,
            )
        )
        db.commit()

    def discover(pin):
        return signed(client, ctx, sid, "discover", "", {}, pin=pin)

    def prepare_turn(pin, proof):
        return signed(
            client, ctx, sid, "prepare", "add", {"title": "draft"}, pin=pin, lease=proof
        )

    old, new = pins
    first = discover(old).json()
    assert first["prepare_actions"][0]["action_type"] == "add"
    with Session(engine) as db, scoped(db, ws):
        row = db.get(PluginBinding, bid)
        row.active_version_id = UUID(new["version_id"])
        row.pinned_semver = "2.0.0"
        row.pinned_sha256 = new["sha256"]
        row.binding_revision = 2
        db.commit()
    from app.modules.agentscope.application.pack_policy import inbound_defaults

    with Session(engine) as db, scoped(db, ws):
        agent = db.get(RuntimeResource, aid)
        assert inbound_defaults(db, ws, agent)["readonly_retention"]["enabled"] is True
        agent.config_json = {
            "inbound_pipeline": {"readonly_retention": {"enabled": False}}
        }
        assert inbound_defaults(db, ws, agent)["readonly_retention"]["enabled"] is False
    assert discover(old).status_code == 409
    second = discover(new).json()
    assert not second["prepare_actions"]
    assert prepare_turn(new, first["_lease"]).status_code == 409
    assert prepare_turn(new, second["_lease"]).status_code == 403
    assert prepare_turn(old, first["_lease"]).status_code == 200
    count = len(fixture.paths)
    with Session(engine) as db, scoped(db, ws):
        db.get(PluginBinding, bid).enabled = False
        db.commit()
    assert prepare_turn(old, first["_lease"]).status_code == 409
    assert len(fixture.paths) == count
