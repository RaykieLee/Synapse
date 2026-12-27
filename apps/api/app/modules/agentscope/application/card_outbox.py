"""Each plan card owns one durable, versioned projection in its binding row."""

from types import SimpleNamespace
from uuid import uuid4

from sqlalchemy import text
from sqlmodel import Session

from app.platform.web_api import workspace_actor_has_module_access

from ..domain.channel_contracts import NormalizedEvent
from ..infrastructure.runtime.channel_client import (
    ChannelWorkerClient,
    WorkerUnavailable,
)
from .channel_service import channel_row, channel_scope, secrets_for_worker

LABELS = {
    "succeeded": "已执行",
    "failed": "执行失败",
    "cancelled": "已取消",
    "unknown": "结果待核实，请勿重试",
    "expired": "已过期",
    "amended_replaced": "已被新计划替代",
}


def enqueue(session, plan):
    if plan.state not in LABELS:
        return
    session.execute(
        text("""
    UPDATE agentscope.runtime_card_bindings SET state='done', updated_at=now(),
      card_context_json=card_context_json || jsonb_build_object('outcome',cast(:state AS text),'sync','pending')
    WHERE plan_id=:pid AND binding_kind='plan' AND owner_user_id=:owner AND session_id=:sid
      AND card_context_json->>'snapshot'=:snapshot AND card_context_json->>'digest'=:digest
      AND card_context_json->>'outcome' IS DISTINCT FROM :state
    """),
        dict(
            pid=plan.id,
            owner=plan.owner_user_id,
            sid=plan.session_id,
            state=plan.state,
            snapshot=plan.snapshot_id,
            digest=plan.plan_sha256,
        ),
    )


def claim(session, ws, plan_id=None):
    token = uuid4().hex
    with channel_scope(session, ws):
        row = (
            session.execute(
                text("""
        WITH picked AS (
            SELECT id FROM agentscope.runtime_card_bindings
            WHERE binding_kind='plan' AND state='done'
              AND (cast(:pid AS uuid) IS NULL OR plan_id=:pid)
              AND (card_context_json->>'sync'='pending'
                  OR (card_context_json->>'sync'='retry' AND updated_at < now()-interval '15 seconds')
                  OR (card_context_json->>'sync'='claimed' AND updated_at < now()-interval '60 seconds'))
            ORDER BY updated_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
        ) UPDATE agentscope.runtime_card_bindings b SET updated_at=now(),
          card_context_json=card_context_json || jsonb_build_object('sync','claimed','sync_token',cast(:token AS text))
        FROM picked WHERE b.id=picked.id RETURNING b.*
        """),
                dict(pid=plan_id, token=token),
            )
            .mappings()
            .first()
        )
    session.commit()
    return row


def mark(session, ws, row, state):
    with channel_scope(session, ws):
        changed = session.execute(
            text("""
        UPDATE agentscope.runtime_card_bindings SET updated_at=now(),
        card_context_json=jsonb_set(card_context_json,'{sync}',to_jsonb(cast(:state AS text)))
        WHERE id=:id AND card_context_json->>'sync_token'=:token
          AND card_context_json->>'outcome'=:result AND card_context_json->>'sync'=:prior
        """),
            dict(
                id=row["id"],
                prior="claimed" if state in ("sending", "revoked") else "sending",
                token=row["card_context_json"]["sync_token"],
                state=state,
                result=row["card_context_json"]["outcome"],
            ),
        ).rowcount
    session.commit()
    return changed == 1


async def publish(session, ws, row):
    from ..routes.gateway_channels import Outbox
    from .channel_cards import matches

    actor = SimpleNamespace(
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        user_id=row["owner_user_id"],
    )
    if not workspace_actor_has_module_access(
        session,
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        user_id=actor.user_id,
        module_code="agentscope",
        permission_code="agent:execute",
    ):
        return "revoked"
    with channel_scope(session, ws):
        channel = channel_row(session, row["channel_id"])
        if (
            not channel.enabled
            or channel.revision != row["channel_revision"]
            or channel.created_by != actor.user_id
            or channel.platform != row["card_codec_id"]
        ):
            return "revoked"
        credentials = secrets_for_worker(channel)
        if not matches(credentials, row["recipient_id"], channel.platform):
            return "revoked"
        owner = SimpleNamespace(
            channel_id=channel.id,
            pod=channel.lease_owner,
            epoch=channel.lease_epoch,
            revision=channel.revision,
        )
        platform = channel.platform
        gateway = channel.transport_mode == "gateway"
    session.close()
    if not mark(session, ws, row, "sending"):
        return "superseded"
    title = LABELS[row["card_context_json"]["outcome"]]
    if gateway:
        await Outbox(owner).send(
            actor,
            row["conversation_id"],
            "card_update",
            {
                "message_id": row["card_message_id"],
                "view": {
                    "planId": str(row["plan_id"]),
                    "state": "done",
                    "title": title,
                    "expireAt": 0,
                    "owner": {},
                },
            },
        )
    else:
        event = NormalizedEvent(
            message_id=row["card_message_id"],
            chat_id=row["conversation_id"],
            sender_id=row["recipient_id"],
            text=title,
        )
        await ChannelWorkerClient().deliver(
            actor,
            uuid4().hex,
            owner.channel_id,
            platform,
            credentials,
            event,
            title,
            revision=owner.revision,
            mode="terminal",
        )
    return "sent"


async def drain(bind, ws, plan_id=None):
    from ..routes.gateway_channels import GatewayOffline

    with Session(bind) as session:
        with channel_scope(session, ws):
            session.execute(
                text("""UPDATE agentscope.runtime_card_bindings SET
                card_context_json=jsonb_set(card_context_json,'{sync}','"unknown"'::jsonb)
                WHERE binding_kind='plan' AND card_context_json->>'sync'='sending' AND updated_at<now()-interval '60 seconds'""")
            )
        session.commit()
        for _ in range(16):
            row = claim(session, ws, plan_id)
            if not row:
                break
            try:
                status = await publish(session, ws, row)
            except GatewayOffline:
                status = "retry"
            except WorkerUnavailable:
                status = "unknown"
            except Exception:
                session.rollback()
                status = "unknown"
            if status != "superseded":
                mark(session, ws, row, status)
