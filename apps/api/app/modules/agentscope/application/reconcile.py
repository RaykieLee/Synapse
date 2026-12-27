"""Resolve uncertain executions only from the pinned service's server-only read API."""

import asyncio
import logging

from sqlalchemy import text
from sqlmodel import Session, select

from app.platform.web_api import WorkspaceContext, workspace_actor_has_module_access

from . import action_plans as plans
from .workspace_assembly import scoped


async def check_plan(session, ws, pid):
    from ..routes.decisions import resources, service

    if not workspace_actor_has_module_access(
        session,
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        user_id=ws.user_id,
        module_code="agentscope",
        permission_code="agent:execute",
    ):
        return
    with scoped(session, ws):
        plan = session.exec(
            select(plans.Plan).where(
                plans.Plan.id == pid, plans.Plan.owner_user_id == ws.user_id
            )
        ).first()
        if not plan or not plan.session_id:
            return
        _, agent, behavior = resources(session, ws, sid=plan.session_id)
        plan = plans.current(session, ws, plan.session_id, agent.id)
        if (
            not plan
            or plan.id != pid
            or plan.state != "unknown"
            or plan.prepare_tool == "direct"
        ):
            session.commit()
            return
        session.commit()
    with scoped(session, ws):
        grant = session.exec(
            select(plans.Grant).where(
                plans.Grant.plan_id == pid,
                plans.Grant.owner_user_id == ws.user_id,
                plans.Grant.ticket_state == "claimed",
                plans.Grant.snapshot_id == plan.snapshot_id,
                plans.Grant.plan_sha256 == plan.plan_sha256,
            )
        ).one_or_none()
        if not grant or plans.fingerprint(plan) != plan.plan_sha256:
            return
        client, binding = service(
            session, ws, plan.session_id, agent, behavior, plan.mcp_service
        )
        if binding != plan.prepare_params_json:
            return
        query = {
            "execution_request_id": grant.execution_request_id,
            "snapshot_id": plan.snapshot_id,
            "plan_sha256": plan.plan_sha256,
        }
        session.commit()
    info = await client.discover()
    tools = [
        t["name"]
        for t in info["tools"]
        if t.get("level") == "readonly"
        and t.get("audience") == "server-only"
        and t.get("purpose") == "execution_status"
        and t.get("name") in info["schemas"]
    ]
    if len(tools) != 1:
        return
    receipt = await client.call(tools[0], dict(query))
    if not all(receipt.get(k) == v for k, v in query.items()) or receipt.get(
        "action_result"
    ) not in ("succeeded", "failed"):
        return
    plans.finish(
        session, ws, pid, query["execution_request_id"], receipt["action_result"]
    )


async def reconcile_due(bind, scope):
    with Session(bind) as session, scoped(session, scope):
        rows = session.execute(
            text("""
        WITH candidates AS (
            SELECT id FROM agentscope.runtime_action_plans
            WHERE (state='unknown' AND updated_at<now()-interval '30 seconds' AND prepare_tool!='direct')
            OR (state='executing' AND updated_at<now()-interval '2 minutes')
            OR (state='awaiting_confirmation' AND expires_at<=now())
            ORDER BY updated_at LIMIT 8 FOR UPDATE SKIP LOCKED
        )
        UPDATE agentscope.runtime_action_plans p SET updated_at=CASE WHEN state='unknown' THEN now() ELSE updated_at END
        FROM candidates c WHERE p.id=c.id RETURNING p.id,p.owner_user_id
        """)
        ).all()
        session.commit()

    async def check(row):
        ws = WorkspaceContext(
            scope.tenant_id,
            scope.workspace_id,
            "",
            "active",
            row.owner_user_id,
            "member",
        )
        try:
            with Session(bind) as db:
                await asyncio.wait_for(check_plan(db, ws, row.id), timeout=20)
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "Plan status unavailable (%s); no action replay", type(exc).__name__
            )

    await asyncio.gather(*(check(row) for row in rows))
