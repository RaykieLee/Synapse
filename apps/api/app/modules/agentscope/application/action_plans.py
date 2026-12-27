"""Immutable action plans. Only the authenticated confirmation endpoint claims a grant."""

import hashlib
import hmac
import json
import secrets
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import text
from sqlmodel import select

from .card_outbox import enqueue
from app.core.config import settings
from app.modules.agentscope.application.workspace_assembly import scoped
from app.modules.agentscope.infrastructure.persistence.plan_models import (
    RuntimeActionPlan as Plan,
)
from app.modules.agentscope.infrastructure.persistence.plan_models import (
    RuntimeActionPlanPointer as Pointer,
)
from app.modules.agentscope.infrastructure.persistence.plan_models import (
    RuntimeExecutionGrant as Grant,
)


def digest(value):
    return hashlib.sha256(
        json.dumps(
            value,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
            default=str,
        ).encode()
    ).hexdigest()


def scope_ids(ws):
    return {
        "tenant_id": ws.tenant_id,
        "workspace_id": ws.workspace_id,
        "owner_user_id": ws.user_id,
    }


def fingerprint(plan):
    return digest(
        [
            plan.tenant_id,
            plan.workspace_id,
            plan.owner_user_id,
            plan.session_id,
            plan.agent_id,
            plan.snapshot_id,
            plan.source_turn_id,
            plan.actions_json,
            plan.presentation_json,
            plan.inline_detail_json,
            plan.mcp_service,
            plan.prepare_params_json,
            plan.expires_at.astimezone(UTC).isoformat(),
        ]
    )


def public(plan):
    return {
        "id": plan.id,
        "state": plan.state,
        "snapshot": plan.snapshot_id,
        "digest": plan.plan_sha256,
        "expires_at": plan.expires_at,
        "presentation": plan.presentation_json,
        "agent_id": plan.agent_id,
        "session_id": plan.session_id,
        "owner_user_id": plan.owner_user_id,
        "workspace_id": plan.workspace_id,
    }


def pointer(session, ws, sid):
    session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key,0))"),
        {"key": f"plan/{ws.tenant_id}/{ws.workspace_id}/{ws.user_id}/{sid}"},
    )
    return session.exec(
        select(Pointer)
        .where(Pointer.owner_user_id == ws.user_id, Pointer.conversation_id == str(sid))
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()


def current(session, ws, sid, agent_id):
    ref = pointer(session, ws, sid)
    if not ref:
        return None
    plan = session.exec(
        select(Plan)
        .where(
            Plan.id == ref.current_plan_id,
            Plan.owner_user_id == ws.user_id,
            Plan.session_id == sid,
            Plan.agent_id == agent_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    ).first()
    if plan:
        now = datetime.now(UTC)
        if plan.state == "awaiting_confirmation" and plan.expires_at <= now:
            plan.state = "expired"
            enqueue(session,plan)
        if plan.state == "executing" and now - plan.updated_at > timedelta(minutes=2):
            plan.state = "unknown"
            enqueue(session,plan)
        session.flush()
    return plan


def save_prepared(
    session,
    ws,
    sid,
    agent_id,
    turn,
    alias,
    binding,
    action,
    summary,
    expiry,
    *,
    remaining=None,
    commit=True,
):
    now = datetime.now(UTC)
    if expiry.tzinfo is None or not now < expiry <= now + timedelta(hours=24):
        raise HTTPException(422, "计划有效期无效，请重新预检")
    req = digest(
        [ws.tenant_id, ws.workspace_id, ws.user_id, sid, agent_id, turn, alias, action]
    )
    with scoped(session, ws):
        before = current(session, ws, sid, agent_id)
        ref = pointer(session, ws, sid)
        if before:
            if before.prepare_request_id == req:
                return public(before)
            if before.state in {"executing", "unknown"}:
                raise HTTPException(409, "请先核对上一项执行结果")
            if before.state == "awaiting_confirmation":
                before.state = "amended_replaced"
                enqueue(session,before)
        pid = uuid4()
        plan = Plan(
            id=pid,
            **scope_ids(ws),
            session_id=sid,
            agent_id=agent_id,
            session_key=str(sid),
            conversation_id=str(sid),
            snapshot_id=uuid4().hex,
            confirmation_code=secrets.token_hex(6),
            state="awaiting_confirmation",
            mcp_service=alias,
            prepare_params_json=binding,
            actions_json=[action],
            presentation_json=summary,
            inline_detail_json=remaining,
            source_turn_id=turn,
            prepare_request_id=req,
            expires_at=expiry,
            created_at=now,
            updated_at=now,
        )
        plan.plan_sha256 = fingerprint(plan)
        session.add(plan)
        session.flush()
        if not ref:
            ref = Pointer(id=uuid4(), **scope_ids(ws), conversation_id=str(sid))
            session.add(ref)
        ref.current_plan_id = pid
        ref.updated_at = now
        session.flush()
        result = public(plan)
    if commit:
        session.commit()
    return result


def claim(session, ws, sid, agent_id, body, binding):
    now = datetime.now(UTC)
    plan = current(session, ws, sid, agent_id)
    if (
        not plan
        or (plan.id, plan.snapshot_id, plan.plan_sha256)
        != (body.plan_id, body.snapshot, body.digest)
        or fingerprint(plan) != plan.plan_sha256
    ):
        raise HTTPException(409, "计划已变化，请刷新后重新核对")
    if plan.state != "awaiting_confirmation":
        return public(plan), None
    if body.verdict == "cancel":
        plan.state = "cancelled"
        enqueue(session,plan)
        session.flush()
        return public(plan), None
    if (
        binding != plan.prepare_params_json
        or body.decision_turn_id == plan.source_turn_id
    ):
        raise HTTPException(409, "授权或会话已变化，请重新预检")
    gid = uuid4()
    message = (
        f"synapse.execution.v1:{gid}:{plan.snapshot_id}:{plan.plan_sha256}".encode()
    )
    signature = hmac.digest(settings.SECRET_KEY.encode(), message, "sha256").hex()
    grant = Grant(
        id=gid,
        **scope_ids(ws),
        plan_id=plan.id,
        conversation_id=str(sid),
        snapshot_id=plan.snapshot_id,
        plan_sha256=plan.plan_sha256,
        ticket_hmac_sha256=hashlib.sha256(signature.encode()).hexdigest(),
        ticket_state="claimed",
        execution_request_id=uuid4().hex,
        expires_at=plan.expires_at,
        consumed_at=now,
    )
    session.add(grant)
    plan.state = "executing"
    plan.confirmed_turn_id = body.decision_turn_id
    plan.updated_at = now
    session.flush()
    result = public(plan)
    session.expunge(grant)
    session.expunge(plan)
    return result, (plan, grant, signature)


def finish(session, ws, plan_id, execution_id, state):
    if state not in {"succeeded", "failed", "unknown"}:
        raise ValueError("invalid outcome")
    with scoped(session, ws):
        sid = session.exec(
            select(Plan.session_id).where(
                Plan.id == plan_id, Plan.owner_user_id == ws.user_id
            )
        ).one()
        pointer(session, ws, sid)
        plan = session.exec(
            select(Plan)
            .where(Plan.id == plan_id, Plan.owner_user_id == ws.user_id)
            .with_for_update()
        ).one()
        grant = session.exec(
            select(Grant).where(
                Grant.plan_id == plan.id,
                Grant.execution_request_id == execution_id,
                Grant.ticket_state == "claimed",
                Grant.owner_user_id == ws.user_id,
            )
        ).one()
        if plan.state in {"executing", "unknown"}:
            plan.state = state
            enqueue(session,plan)
            plan.updated_at = datetime.now(UTC)
            grant.result_json = {"state": state}
            session.flush()
            if (
                state == "succeeded"
                and plan.inline_detail_json
                and plan.expires_at > datetime.now(UTC)
            ):
                step, *rest = plan.inline_detail_json
                result = save_prepared(
                    session,
                    ws,
                    plan.session_id,
                    plan.agent_id,
                    plan.source_turn_id,
                    step["alias"],
                    step["binding"],
                    step["action"],
                    step["summary"],
                    plan.expires_at,
                    remaining=rest,
                    commit=False,
                )
            else:
                result = public(plan)
        else:
            result = public(plan)
    session.commit()
    return result


def reserve_direct(session, ws, sid, agent_id, turn, alias, name, params):
    before = current(session, ws, sid, agent_id)
    if before and before.state in {"awaiting_confirmation", "executing", "unknown"}:
        raise HTTPException(409, "请先核对当前计划")
    req = digest(
        [ws.tenant_id, ws.workspace_id, ws.user_id, sid, turn, alias, name, params]
    )
    prior = session.exec(
        select(Plan).where(
            Plan.owner_user_id == ws.user_id,
            Plan.session_id == sid,
            Plan.source_turn_id == turn,
            Plan.prepare_tool == "direct",
        )
    ).all()
    if len(prior) >= 2 or any(p.prepare_request_id == req for p in prior):
        raise HTTPException(409, "本轮重复或超限")
    now = datetime.now(UTC)
    row = Plan(
        id=uuid4(),
        **scope_ids(ws),
        session_id=sid,
        agent_id=agent_id,
        session_key=str(sid),
        conversation_id=str(sid),
        snapshot_id=uuid4().hex,
        confirmation_code=secrets.token_hex(6),
        state="executing",
        mcp_service=alias,
        prepare_tool="direct",
        actions_json=[{"tool": name, "params": params}],
        presentation_json={
            "title": "已授权的直接操作",
            "parameters": params,
            "scope": ws.workspace_slug,
            "agent": str(agent_id),
        },
        source_turn_id=turn,
        prepare_request_id=req,
        expires_at=now + timedelta(minutes=30),
        created_at=now,
        updated_at=now,
    )
    row.plan_sha256 = fingerprint(row)
    session.add(row)
    session.flush()
    ref = pointer(session, ws, sid)
    if not ref:
        ref = Pointer(id=uuid4(), **scope_ids(ws), conversation_id=str(sid))
        session.add(ref)
    ref.current_plan_id = row.id
    ref.updated_at = now
    session.flush()
    return row.id


def complete_direct(session, ws, record, outcome):
    with scoped(session, ws):
        row = session.exec(
            select(Plan)
            .where(
                Plan.id == record,
                Plan.owner_user_id == ws.user_id,
                Plan.prepare_tool == "direct",
            )
            .with_for_update()
        ).one()
        row.state = {
            "success": "succeeded",
            "succeeded": "succeeded",
            "failed": "failed",
        }.get(outcome, "unknown")
        row.updated_at = datetime.now(UTC)
        session.flush()
    session.commit()
