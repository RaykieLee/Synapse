"""One isolated rewrite job per recipient. No agent inbox or wake-up calls."""

import asyncio
import json
import os
from types import SimpleNamespace
from uuid import uuid4

from fastapi import HTTPException
from redis import Redis, RedisError
from sqlalchemy import text

from app.modules.agentscope.application.action_plans import digest
from app.modules.agentscope.application.workspace_assembly import scoped
from app.modules.agentscope.domain.notification_rewrite import (
    build_rewrite_messages,
    validate_rewrite_output,
)
from app.modules.gateway.public_api.notification import rewrite
from app.platform.web_api import (
    list_active_workspace_ids,
    workspace_mail_subscriber_scope,
)


def queue(
    session,
    ws,
    agent,
    pack,
    version,
    event_id,
    kind,
    recipient,
    sid,
    event,
    rule,
    fallback,
    channel="web",
    sequence=0,
):
    safe = validate_rewrite_output(fallback, event, None, rule)
    if not safe.ok or not fallback.strip():
        raise HTTPException(422, "请提供符合通知规则的安全兜底文案")
    user = str(recipient)
    key = digest([agent, event_id, kind, user, channel])
    params = {
        "t": ws.tenant_id,
        "w": ws.workspace_id,
        "agent": agent,
        "pack": pack,
        "version": version,
        "key": key,
        "user": user,
        "sid": sid,
        "kind": kind,
        "channel": channel,
        "event": json.dumps(event),
        "rule": json.dumps(rule),
        "sha": digest(rule),
        "fallback": fallback,
        "id": uuid4(),
        "delivery": uuid4(),
        "seq": sequence,
    }
    with scoped(session, ws):
        inserted = session.execute(
            text("""
        INSERT INTO agentscope.runtime_notification_jobs
        (id,tenant_id,workspace_id,agent_id,pack_id,pack_version,event_id,context_user_id,context_channel_id,notification_kind,event_json,fallback_text,rule_json,rule_sha256,deadline_at)
        VALUES (:id,:t,:w,:agent,:pack,:version,:key,:user,:channel,:kind,cast(:event as jsonb),:fallback,cast(:rule as jsonb),:sha,now()+interval '60 seconds')
        ON CONFLICT (tenant_id,workspace_id,event_id) DO NOTHING RETURNING id
        """),
            params,
        ).scalar()
        if inserted:
            session.execute(
                text("""
            INSERT INTO agentscope.runtime_notification_deliveries
            (id,tenant_id,workspace_id,job_id,delivery_id,event_id,recipient_user_id,session_id,notification_kind,channel_id,idempotency_key,source_sequence)
            VALUES (:delivery,:t,:w,:id,:key,:key,:user,:sid,:kind,:channel,:key,:seq)
            """),
                params,
            )
    return key


def claim(session, ws):
    owner = uuid4().hex
    with scoped(session, ws):
        row = (
            session.execute(
                text("""
        WITH candidate AS (
          SELECT id FROM agentscope.runtime_notification_jobs
          WHERE status='waiting' OR (status='running' AND lease_until<=now())
          ORDER BY priority DESC,created_at,id FOR UPDATE SKIP LOCKED LIMIT 1
        )
        UPDATE agentscope.runtime_notification_jobs j
        SET status='running',lease_owner=:owner,lease_until=now()+interval '20 seconds',updated_at=now()
        FROM candidate c WHERE j.id=c.id RETURNING j.*,j.deadline_at<=now() AS overdue
        """),
                {"owner": owner},
            )
            .mappings()
            .first()
        )
    session.commit()
    return row


async def render(ws, row, model=rewrite):
    event, rule = row["event_json"], row["rule_json"]
    reason = "deadline"
    if not row["overdue"]:
        try:
            prompt = build_rewrite_messages(event, None, rule)
            value = await asyncio.wait_for(
                model(ws.tenant_id, ws.workspace_id, prompt), timeout=7
            )
            checked = validate_rewrite_output(value, event, None, rule)
            if checked.ok:
                return checked.text, "rewritten", ""
            reason = checked.problems[0]
        except Exception:
            reason = "gateway_unavailable"
    return row["fallback_text"], "fallback", reason


def ready(session, ws, row, result):
    content, source, reason = result
    with scoped(session, ws):
        changed = session.execute(
            text("""
        UPDATE agentscope.runtime_notification_jobs SET status='ready',
          result_text=CASE WHEN deadline_at<=now() THEN fallback_text ELSE :content END,
          result_source=CASE WHEN deadline_at<=now() THEN 'fallback' ELSE :source END,
          error_code=CASE WHEN deadline_at<=now() THEN 'deadline' ELSE :reason END,
          lease_until=NULL,updated_at=now()
        WHERE id=:id AND status='running' AND lease_owner=:owner AND lease_until>now()
        """),
            {
                "id": row["id"],
                "owner": row["lease_owner"],
                "content": content,
                "source": source,
                "reason": reason,
            },
        ).rowcount
    session.commit()
    return changed == 1


def take_delivery(session, ws):
    with scoped(session, ws):
        session.execute(
            text("""
        UPDATE agentscope.runtime_notification_deliveries SET status='unknown',last_error='receipt_required'
        WHERE status='sending' AND lease_until<=now()
        """)
        )
        row = (
            session.execute(
                text("""
        WITH candidate AS (
          SELECT d.id,j.result_text,j.agent_id FROM agentscope.runtime_notification_deliveries d
          JOIN agentscope.runtime_notification_jobs j ON j.id=d.job_id
          WHERE j.status='ready' AND d.status='pending' AND d.next_attempt_at<=now()
          AND NOT EXISTS (
            SELECT 1 FROM agentscope.runtime_notification_deliveries prev
            WHERE prev.recipient_user_id=d.recipient_user_id AND prev.status NOT IN ('sent','dead')
            AND (prev.source_sequence,prev.created_at,prev.id)<(d.source_sequence,d.created_at,d.id))
          ORDER BY d.priority DESC,d.created_at,d.id FOR UPDATE OF d SKIP LOCKED LIMIT 1
        )
        UPDATE agentscope.runtime_notification_deliveries d SET status='sending',attempts=attempts+1,
          lease_owner=:owner,lease_until=now()+interval '30 seconds',updated_at=now()
        FROM candidate c WHERE d.id=c.id RETURNING d.*,c.result_text,c.agent_id
        """),
                {"owner": uuid4().hex},
            )
            .mappings()
            .first()
        )
    session.commit()
    return row


def silent_queue(ws, user, sid):
    key = f"synapse:{{{ws.tenant_id}:{ws.workspace_id}}}:silent_context:{user}:{sid}"
    client = Redis(
        host=os.getenv("AGENTSCOPE_REDIS_HOST", "agent-redis"),
        port=int(os.getenv("AGENTSCOPE_REDIS_PORT", "6379")),
        db=int(os.getenv("AGENTSCOPE_REDIS_DB", "0")),
        password=os.getenv("AGENTSCOPE_REDIS_PASSWORD") or None,
        socket_connect_timeout=1,
        socket_timeout=1,
        decode_responses=True,
    )
    return client, key


def receipt(session, ws, row, outcome):
    if outcome not in ("sent", "dead", "retry", "unknown"):
        raise ValueError("invalid outcome")
    state = (
        ("pending" if row["attempts"] < 4 else "dead")
        if outcome == "retry"
        else outcome
    )
    with scoped(session, ws):
        changed = session.execute(
            text("""
        UPDATE agentscope.runtime_notification_deliveries
        SET status=:state,last_error=:error,lease_until=NULL,next_attempt_at=now()+interval '15 seconds',updated_at=now()
        WHERE id=:id AND lease_owner=:owner AND status='sending' AND lease_until>now()
        """),
            {
                "state": state,
                "error": "" if state == "sent" else outcome,
                "id": row["id"],
                "owner": row["lease_owner"],
            },
        ).rowcount
    session.commit()
    if changed and state == "sent" and row["session_id"]:
        client, key = silent_queue(ws, row["recipient_user_id"], row["session_id"])
        try:
            with client, client.pipeline() as pipe:
                pipe.rpush(key, str(row["id"])).expire(key, 604800).execute()
        except RedisError:
            pass  # PG pending rows repair missed publication on the next turn.
    return changed == 1


def consume(session, ws, sid):
    client, key = silent_queue(ws, ws.user_id, sid)
    try:
        with client:
            batch = client.lpop(key, 16) or []
    except RedisError:
        batch = []
    with scoped(session, ws):
        rows = session.execute(
            text("""
        WITH pending AS (
          SELECT id FROM agentscope.runtime_notification_deliveries
          WHERE recipient_user_id=:user AND session_id=:sid AND status='sent' AND NOT context_recorded
          ORDER BY source_sequence,created_at,id FOR UPDATE SKIP LOCKED LIMIT 16
        )
        UPDATE agentscope.runtime_notification_deliveries d SET context_recorded=true
        FROM pending p,agentscope.runtime_notification_jobs j
        WHERE d.id=p.id AND j.id=d.job_id RETURNING j.result_text,d.source_sequence,d.created_at,d.id
        """),
            {"user": str(ws.user_id), "sid": sid},
        ).all()
        cards = session.execute(
            text("""
        WITH pending AS (
          SELECT id FROM agentscope.runtime_card_bindings
          WHERE owner_user_id=:user AND session_id=:sid AND state='done'
          AND idempotency_key<>'' AND binding_kind IN ('plan','form') AND NOT (card_context_json ? 'silent_consumed')
          ORDER BY updated_at,id FOR UPDATE SKIP LOCKED LIMIT 16
        )
        UPDATE agentscope.runtime_card_bindings d SET card_context_json=
        jsonb_set(d.card_context_json,'{silent_consumed}','true'::jsonb)
        FROM pending p WHERE d.id=p.id RETURNING d.id
        """),
            {"user": ws.user_id, "sid": sid},
        ).all()
    session.commit()
    return ["已收到本人对卡片的操作，请以当前状态为准。" for _ in cards] + [
        row.result_text
        for row in sorted(
            rows,
            key=lambda r: (
                r.source_sequence,
                r.created_at,
                batch.index(str(r.id)) if str(r.id) in batch else len(batch),
            ),
        )
    ]


def notice_target(session, cid, users, agent):
    from ..infrastructure.persistence.channel_models import RuntimeChannel
    from .channel_service import NOTICE_MODES, secrets_for_worker

    row = session.get(RuntimeChannel, cid)
    if (
        not row
        or not row.enabled
        or row.platform not in NOTICE_MODES
        or row.transport_mode != NOTICE_MODES[row.platform]
        or users != [row.created_by]
        or row.default_agent_id != agent
    ):
        return None
    secrets = secrets_for_worker(row)
    if not secrets.get("owner_open_id"):
        return None
    return (
        row.revision,
        secrets,
        row.platform,
        row.name,
        SimpleNamespace(
            gateway=row.transport_mode == "gateway",
            channel_id=cid,
            revision=row.revision,
            pod=row.lease_owner,
            epoch=row.lease_epoch,
        ),
    )


async def send_notice(session, ws, delivery):
    from uuid import UUID

    from app.platform.web_api import workspace_actor_has_module_access

    from ..domain.channel_contracts import NormalizedEvent
    from ..infrastructure.runtime.channel_client import ChannelWorkerClient

    try:
        raw, revision = delivery["channel_id"].split(":")
        cid = UUID(raw)
    except ValueError:
        return "dead"
    user = UUID(str(delivery["recipient_user_id"]))
    if not workspace_actor_has_module_access(
        session,
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        user_id=user,
        module_code="agentscope",
        permission_code="agent:read",
    ):
        return "dead"
    with scoped(session, ws):
        target = notice_target(session, cid, [user], UUID(str(delivery["agent_id"])))
        if not target or str(target[0]) != revision:
            return "dead"
        secrets = target[1]
        recipient = secrets["owner_open_id"].get_secret_value()
    session.close()
    actor = SimpleNamespace(
        tenant_id=ws.tenant_id, workspace_id=ws.workspace_id, user_id=user
    )
    event = NormalizedEvent(
        message_id=str(delivery["id"]),
        chat_id=recipient,
        sender_id=recipient,
        text=delivery["result_text"],
    )
    if target[4].gateway:
        from ..routes.gateway_channels import GatewayOffline, Outbox

        try:
            await Outbox(target[4]).send(
                actor,
                recipient,
                "text",
                {"text": event.text},
                delivery_id=event.message_id,
            )
        except GatewayOffline:
            return "retry"
        return "sent"
    await ChannelWorkerClient().deliver(
        actor,
        uuid4().hex,
        cid,
        target[2],
        secrets,
        event,
        event.text,
        revision=int(revision),
        mode="notice",
    )
    return "sent"


async def process(session, ws, send=None, model=rewrite):
    job = claim(session, ws)
    if job:
        ready(session, ws, job, await render(ws, job, model))
    delivery = take_delivery(session, ws)
    if delivery:
        if delivery["channel_id"] == "web":
            # The sent row itself is the private web inbox item.
            outcome = "sent"
        else:
            try:
                outcome = await asyncio.wait_for(
                    send(delivery) if send else send_notice(session, ws, delivery),
                    timeout=20,
                )
            except Exception:
                outcome = "unknown"
        receipt(session, ws, delivery, outcome)
    return bool(job or delivery)


def reconcile_notices(session, ws):
    import hmac

    secret = os.getenv("AGENTSCOPE_CHANNEL_INTERNAL_TOKEN", "")
    if len(secret) < 32:
        return 0
    with scoped(session, ws):
        rows = session.execute(
            text("""
            WITH due AS (SELECT id FROM agentscope.runtime_notification_deliveries
            WHERE status='unknown' AND channel_id!='web' AND next_attempt_at<=now()
            ORDER BY next_attempt_at,id LIMIT 32 FOR UPDATE SKIP LOCKED)
            UPDATE agentscope.runtime_notification_deliveries d SET next_attempt_at=now()+interval '30 seconds'
            FROM due WHERE due.id=d.id RETURNING d.id,d.channel_id
        """)
        ).all()
    session.commit()
    if not rows:
        return 0
    keys = [
        f"synapse:{{{ws.tenant_id}:{ws.workspace_id}}}:notice-receipt:{row.channel_id}:{row.id}"
        for row in rows
    ]
    client, _ = silent_queue(ws, "", "")
    try:
        with client:
            proofs = client.mget(keys)
    except RedisError:
        return 0
    count = 0
    with scoped(session, ws):
        for row, key, proof in zip(rows, keys, proofs, strict=True):
            if proof and hmac.compare_digest(
                proof.encode(),
                hmac.digest(secret.encode(), key.encode(), "sha256").hex().encode(),
            ):
                count += session.execute(
                    text("""UPDATE agentscope.runtime_notification_deliveries
                SET status='sent',last_error='',updated_at=now() WHERE id=:id AND status='unknown' AND channel_id=:channel"""),
                    dict(id=row.id, channel=row.channel_id),
                ).rowcount
    session.commit()
    return count


def run_due_notifications(session, tenant_id):
    with workspace_mail_subscriber_scope(session, tenant_id):
        workspaces = list_active_workspace_ids(session, tenant_id=tenant_id)
    session.close()
    for workspace in workspaces:
        ws = SimpleNamespace(tenant_id=tenant_id, workspace_id=workspace)
        try:
            reconcile_notices(session, ws)
            from .reconcile import reconcile_due

            asyncio.run(reconcile_due(session.get_bind(), ws))
            from .card_outbox import drain

            asyncio.run(drain(session.get_bind(), ws))
            for _ in range(8):
                if not asyncio.run(process(session, ws)):
                    break
        finally:
            session.close()
