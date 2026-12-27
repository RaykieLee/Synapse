"""Bind an interactive plan only to the explicit DM identity of the channel owner."""

import json
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import text

from app.modules.agentscope.application import action_plans as plans
from app.modules.agentscope.application.channel_service import (
    channel_row,
    channel_scope,
    secrets_for_worker,
)


def matches(secrets, sender, platform="feishu"):
    return bool(
        (
            (platform == "feishu" and secrets.get("encrypt_key"))
        )
        and secrets.get("owner_open_id")
        and secrets["owner_open_id"].get_secret_value() == sender
    )


def preview(session, ws, pending, event, sid, secrets):
    if (
        pending.platform != "feishu"
        or event.group
        or not matches(secrets, event.sender_id, pending.platform)
    ):
        return None
    with channel_scope(session, ws):
        plan = plans.current(session, ws, sid, pending.agent_id)
        if not plan or plan.state != "awaiting_confirmation":
            return None
        data = plan.presentation_json
        view = {
            "planId": str(plan.id),
            "state": "pending",
            "expireAt": int(plan.expires_at.timestamp()),
            "owner": {"userId": str(ws.user_id)},
            "title": data["title"],
            "lines": [
                "尚未执行",
                data["scope"],
                data["agent"],
                json.dumps(data["parameters"], ensure_ascii=False),
            ],
            "buttons": [
                {"id": kind, "text": label, "style": style, "action": {"type": kind}}
                for kind, label, style in [
                    ("confirm", "确认执行", "primary"),
                    ("cancel", "取消", "normal"),
                ]
            ],
        }
    session.commit()
    return view


def bind(session, ws, pending, event, sid, view, message):
    with channel_scope(session, ws):
        channel = channel_row(session, pending.channel_id, lock=True)
        plan = plans.current(session, ws, sid, pending.agent_id)
        if (
            not plan
            or str(plan.id) != view["planId"]
            or plan.state != "awaiting_confirmation"
            or channel.revision != pending.revision
            or not channel.enabled
        ):
            return False
        session.execute(
            text("""
        INSERT INTO agentscope.runtime_card_bindings(id,tenant_id,workspace_id,channel_id,card_codec_id,binding_kind,card_message_id,conversation_id,recipient_id,session_id,plan_id,owner_user_id,channel_revision,expires_at,card_context_json)
        VALUES(:id,:t,:w,:channel,:codec,'plan',:msg,:chat,:recipient,:sid,:plan,:owner,:revision,:expires,cast(:context as jsonb))
        ON CONFLICT DO NOTHING
        """),
            {
                "id": uuid4(),
                "t": ws.tenant_id,
                "w": ws.workspace_id,
                "channel": pending.channel_id,
                "codec": pending.platform,
                "msg": message,
                "chat": event.chat_id,
                "recipient": event.sender_id,
                "sid": sid,
                "plan": plan.id,
                "owner": ws.user_id,
                "revision": pending.revision,
                "expires": plan.expires_at,
                "context": json.dumps(
                    {
                        "version": 2,
                        "digest": plan.plan_sha256,
                        "snapshot": plan.snapshot_id,
                    }
                ),
            },
        )
    session.commit()
    return True


async def click(session, ws, cid, revision, action, request_id):
    from app.modules.agentscope.routes.channels import execute
    from app.modules.agentscope.routes.decisions import Verdict, control

    from . import card_callbacks

    execute(session, ws, request_id)
    form = action.action == "submit"
    denied = HTTPException(403, "卡片不可用，请在原会话中核对")
    with channel_scope(session, ws):
        channel = channel_row(session, cid, lock=True)
        if (
            not channel.enabled
            or channel.revision != revision
            or channel.created_by != ws.user_id
            or not matches(secrets_for_worker(channel), action.sender, channel.platform)
        ):
            raise denied
        if not form:
            sid=session.execute(text("SELECT session_id FROM agentscope.runtime_card_bindings WHERE channel_id=:cid AND card_message_id=:message AND owner_user_id=:user"),dict(cid=cid,message=action.message,user=ws.user_id)).scalar()
            if not sid:
                raise denied
            plans.pointer(session,ws,sid)
        row = (
            session.execute(
                text("""
        SELECT * FROM agentscope.runtime_card_bindings WHERE channel_id=:cid AND card_message_id=:message AND card_codec_id=:codec
        AND binding_kind=:kind AND recipient_id=:sender AND owner_user_id=:owner AND conversation_id=:chat
        AND channel_revision=:revision AND state='pending' AND expires_at>now() FOR UPDATE
        """),
                {
                    "cid": cid,
                    "codec": channel.platform,
                    "kind": "form" if form else "plan",
                    "message": action.message,
                    "sender": action.sender,
                    "owner": ws.user_id,
                    "chat": action.chat,
                    "revision": revision,
                },
            )
            .mappings()
            .first()
        )
        if not row or (row["card_context_json"] or {}).get("version") != action.version:
            raise denied
        if not form and not session.execute(text("SELECT 1 FROM agentscope.runtime_action_plans WHERE id=:id AND owner_user_id=:owner AND state='awaiting_confirmation'"),dict(id=row["plan_id"],owner=ws.user_id)).first():
            raise denied
        meta = row["card_context_json"]
        if session.execute(
            text(
                "SELECT 1 FROM agentscope.runtime_card_bindings WHERE channel_id=:cid AND idempotency_key=:key"
            ),
            {"cid": cid, "key": action.event_id},
        ).first():
            raise denied
        session.execute(
            text(
                "UPDATE agentscope.runtime_card_bindings SET state='done',idempotency_key=:key,updated_at=now() WHERE id=:id"
            ),
            {"id": row["id"], "key": action.event_id},
        )
        if form:
            config = card_callbacks.prepare(session, ws, row, action)
        else:
            verdict = Verdict(
                plan_id=row["plan_id"],
                snapshot=meta["snapshot"],
                digest=meta["digest"],
                verdict=action.action,
                decision_turn_id=request_id,
            )
    # The claim transaction also commits the binding transition. Rejections roll both back.
    result = (
        await card_callbacks.send(session, ws, row, config)
        if form
        else await control(row["session_id"], verdict, ws, session, request_id)
    )
    from app.modules.agentscope.application.notifications import (
        RedisError,
        silent_queue,
    )

    client, key = silent_queue(ws, ws.user_id, row["session_id"])
    try:
        with client, client.pipeline() as pipe:
            pipe.rpush(key, str(row["id"])).expire(key, 604800).execute()
    except RedisError:
        pass  # Persistent card transitions are the fallback.
    return result
