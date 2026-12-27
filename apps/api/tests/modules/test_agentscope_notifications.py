import asyncio
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlmodel import Session

from app.core.database import engine
from app.modules.agentscope.application import notifications as n
from app.modules.agentscope.application.workspace_assembly import scoped
from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.infrastructure.database import gateway_tenant_session
from app.modules.gateway.infrastructure.models import ApiKey
from app.modules.gateway.public_api.notification import GROUP, RPM, credential
from tests.modules.test_agentscope_decisions import setup_workspace

RULE = {
    "fields": [{"key": "name", "required": True}],
    "forbidden_phrases": ["已完成"],
    "max_chars": 32,
}


def test_private_queue(client):
    ws, _, _, agent, sid = setup_workspace(client)

    def add(_):
        with Session(engine) as db:
            key = n.queue(
                db,
                ws,
                agent,
                "demo",
                "1.0.0",
                "event",
                "alert",
                ws.user_id,
                sid,
                {"facts": {"name": "青山"}},
                RULE,
                "青山待处理",
            )
            db.commit()
            return key

    with ThreadPoolExecutor(3) as pool:
        assert len(set(pool.map(add, range(3)))) == 1
    with Session(engine) as db:
        old = n.claim(db, ws)
        assert old and not n.claim(db, ws)
        with scoped(db, ws):
            db.execute(
                text(
                    "UPDATE agentscope.runtime_notification_jobs SET lease_until=now()-interval '1 second' WHERE id=:id"
                ),
                {"id": old["id"]},
            )
        db.commit()
        new = n.claim(db, ws)
        assert new["id"] == old["id"]
        assert not n.ready(db, ws, old, ("stale", "rewritten", ""))

        async def unavailable(*_args):
            raise TimeoutError

        result = asyncio.run(n.render(ws, new, unavailable))
        assert result == ("青山待处理", "fallback", "gateway_unavailable")
        assert n.ready(db, ws, new, result)
        delivery = n.take_delivery(db, ws)
        assert n.receipt(db, ws, delivery, "sent")
        assert not n.receipt(db, ws, delivery, "retry")
        if n.os.getenv("AGENTSCOPE_REDIS_HOST"):
            redis, key = n.silent_queue(ws, ws.user_id, sid)
            with redis:
                assert redis.lrange(key, 0, -1) == [str(delivery["id"])]
                assert not redis.exists(n.silent_queue(ws, uuid4(), sid)[1])
        assert n.consume(db, ws, uuid4()) == []
        assert n.consume(db, ws, sid) == ["青山待处理"]
        assert n.consume(db, ws, sid) == []
        if n.os.getenv("AGENTSCOPE_REDIS_HOST"):
            with redis:
                assert not redis.exists(key)


def test_gateway_grant(client):
    ws, *_ = setup_workspace(client)
    raw = credential(ws.tenant_id, ws.workspace_id)
    assert credential(ws.tenant_id, ws.workspace_id) == raw
    with gateway_tenant_session(ws.tenant_id) as db:
        key = db.query(ApiKey).filter_by(key_hash=hash_api_key(raw)).one()
        assert key.allowed_groups == [GROUP] and key.rate_limit_rpm == RPM
        key.enabled = False
        db.commit()
    with pytest.raises(PermissionError):
        credential(ws.tenant_id, ws.workspace_id)


@pytest.mark.parametrize(
    ("value", "problem"),
    [
        ("其他", "missing_required"),
        ("青山123", "unsupported_value"),
        ("青山已完成", "forbidden_claim"),
        ("青山private-event", "internal_leak"),
        ("青山" * 20, "too_long"),
    ],
)
def test_guard(value, problem):
    checked = n.validate_rewrite_output(
        value, {"facts": {"name": "青山"}, "event_id": "private-event"}, None, RULE
    )
    assert not checked.ok and problem in checked.problems


def test_recovery_and_recipient_isolation(client):
    ws, _, _, agent, sid = setup_workspace(client)
    peer = uuid4()

    async def model(_t, _w, prompt):
        assert ("青山" in str(prompt)) != ("蓝天" in str(prompt))
        return "无效"

    with Session(engine) as db:
        for user, name in [(ws.user_id, "青山"), (peer, "蓝天")]:
            n.queue(
                db,
                ws,
                agent,
                "pack",
                "1",
                "event",
                "notice",
                user,
                sid,
                {"facts": {"name": name}},
                RULE,
                name + "待处理",
            )
        db.commit()
        for _ in range(2):
            j = n.claim(db, ws)
            result = asyncio.run(n.render(ws, j, model))
            assert result[2] == "missing_required"
            n.ready(db, ws, j, result)
        a = n.take_delivery(db, ws)
        b = n.take_delivery(db, ws)
        assert a["recipient_user_id"] != b["recipient_user_id"]
        assert n.receipt(db, ws, a, "sent")
        assert n.receipt(db, ws, b, "retry")
        assert not n.take_delivery(db, ws)
        with scoped(db, ws):
            db.execute(
                text(
                    "UPDATE agentscope.runtime_notification_deliveries SET next_attempt_at=now() WHERE id=:id"
                ),
                {"id": b["id"]},
            )
        db.commit()
        second = n.take_delivery(db, ws)
        assert second["id"] == b["id"] and second["attempts"] == 2
        assert not n.receipt(db, ws, b, "sent")
        assert n.receipt(db, ws, second, "sent")
        assert n.consume(db, ws, sid) == ["青山待处理"]
        assert not n.take_delivery(db, ws)


def test_silent_discovery(client, monkeypatch):
    from app.modules.agentscope.infrastructure.runtime.decision_mcp import McpService
    from tests.modules.test_agentscope_decisions import SECRET, signed

    monkeypatch.setenv("AGENTSCOPE_INTERNAL_TOKEN", SECRET)

    async def discover(_self):
        return {"schemas": {}, "tools": []}

    monkeypatch.setattr(McpService, "discover", discover)
    ws, ctx, _, agent, sid = setup_workspace(client)

    async def model(*_args):
        return "青山待处理"

    with Session(engine) as db:
        n.queue(
            db,
            ws,
            agent,
            "demo",
            "1",
            "alert",
            "notice",
            ws.user_id,
            sid,
            {"facts": {"name": "青山"}},
            RULE,
            "青山待处理",
        )
        db.commit()
        assert asyncio.run(n.process(db, ws, model=model))
    for expected in [["青山待处理"], []]:
        response = signed(client, ctx, sid, "silent", "", {})
        assert response.status_code == 200, response.text
        assert response.json()["silent_context"] == expected
