"""Signed decision discovery/preparation and authenticated personal plan controls."""

import hmac
import json
import re
import time
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import select

from app.core.config import settings
from app.modules.agentscope.application import action_plans as plans
from app.modules.agentscope.application.notifications import consume
from app.modules.agentscope.application.workspace_assembly import (
    own_sessions,
    scoped,
    to_mount,
    visible_resources,
)
from app.modules.agentscope.domain.agent_config import AgentBehavior
from app.modules.agentscope.domain.content_bundles import reconcile
from app.modules.agentscope.domain.resource_scope import actor_owner_id
from app.modules.agentscope.infrastructure.persistence.plugin_models import (
    PluginVersion,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.infrastructure.runtime.decision_mcp import McpService
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    enforce_write_permission,
)
from app.modules.agentscope.routes.rag_runtime import SignedContext, _workspace
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    require_module_access,
    workspace_actor_has_module_access,
)

router = APIRouter(prefix="/ai", tags=["agentscope"])
read = Depends(require_module_access("agentscope", "agent:read"))
ENGINE = "builtin.harness.structured_decision"
SENSITIVE = re.compile(
    r"(?i)password|secret|authorization|cookie|api[_-]?key|token|credential|bearer\s|sk-[a-z0-9]{12,}"
)


class Verdict(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_id: UUID
    snapshot: str = Field(min_length=1, max_length=80)
    digest: str = Field(pattern="^[0-9a-f]{64}$")
    verdict: Literal["confirm", "cancel"]
    decision_turn_id: str = Field(min_length=1, max_length=128)


class TurnPin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    binding_id: UUID
    version_id: UUID
    revision: int = Field(ge=1)
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    turn_id: UUID


class DecisionRequest(BaseModel):
    pin: TurnPin | None = None
    lease: str | None = Field(default=None, max_length=100)
    model_config = ConfigDict(extra="forbid")
    session_id: str = Field(min_length=1, max_length=128)
    operation: Literal[
        "silent", "discover", "readonly", "prepare", "direct", "workflow"
    ]
    name: str = Field(default="", max_length=120)
    arguments: dict = Field(default_factory=dict)


def resources(session, ws, *, sid=None, runtime_id=None):
    own = own_sessions(ws)
    conversation = session.exec(
        own.where(RuntimeResource.id == sid)
        if sid
        else own.where(RuntimeResource.runtime_resource_id == runtime_id)
    ).first()
    if not conversation:
        raise HTTPException(404, "会话不可用")
    agent = session.exec(
        select(RuntimeResource).where(
            RuntimeResource.resource_type == "agent",
            RuntimeResource.runtime_resource_id
            == conversation.config_json.get("runtime_agent_id"),
            RuntimeResource.status == "active",
            (RuntimeResource.resource_scope == "workspace")
            | (RuntimeResource.owner_user_id == ws.user_id),
        )
    ).first()
    if not agent:
        raise HTTPException(404, "会话智能体不可用")
    return conversation, agent, AgentBehavior.from_resource(agent.config_json)


def service(session, ws, sid, agent, behavior, alias):
    config = behavior.decision_services.get(alias)
    if behavior.engine != ENGINE or not config:
        raise HTTPException(409, "能力绑定已变更，请重新预检")
    row = session.exec(
        visible_resources(ws).where(
            RuntimeResource.id == config.resource_id,
            RuntimeResource.resource_type == "mcp",
        )
    ).first()
    if not row:
        raise HTTPException(403, "MCP 授权不可用")
    native = to_mount(row).mcp_config["mcp_config"]
    auth = (native.get("headers") or {}).get("Authorization")
    if native.get("type") != "http_mcp" or not auth:
        raise HTTPException(409, "需要单独绑定受保护的 HTTP MCP 凭据")
    client = McpService(
        str(ws.tenant_id),
        str(ws.workspace_id),
        str(ws.user_id),
        str(sid),
        str(row.id),
        row.version,
        native["url"],
        auth,
    )
    return client, {
        "resource_id": str(row.id),
        "revision": row.version,
        "agent_revision": agent.version,
    }


def safe_schema(schema):
    if not isinstance(schema, dict) or any(
        k in json.dumps(schema) for k in ('"$ref"', '"$dynamicRef"')
    ):
        raise HTTPException(409, "请提供内联参数结构")
    Draft202012Validator.check_schema(schema)
    return schema


def turn_manifest(session, ws, sid, agent, body):
    from ..application.pack_policy import selected_pack

    candidates = selected_pack(session, ws, agent)
    pin = body.pin
    if not candidates and pin is None and body.lease is None:
        return None, None
    stale = HTTPException(409, "能力包版本或授权已变化，请启动新回合")
    if len(candidates) != 1 or not pin:
        raise stale
    b = candidates[0]
    if b.id != pin.binding_id or b.binding_revision < pin.revision:
        raise stale
    version = session.get(PluginVersion, pin.version_id)
    if (
        not version
        or version.plugin_id != b.plugin_id
        or version.sha256 != pin.sha256
        or version.lifecycle_state != "active"
    ):
        raise stale
    initial = body.operation == "discover"
    if initial:
        if body.lease or (
            b.active_version_id,
            b.binding_revision,
            b.pinned_sha256,
            b.health_state,
        ) != (pin.version_id, pin.revision, pin.sha256, "healthy"):
            raise stale
        expiry = int(time.time()) + 600
    else:
        if not body.lease or not re.fullmatch(r"[0-9]{10}\.[a-f0-9]{64}", body.lease):
            raise stale
        expiry = int(body.lease.split(".")[0])
        if expiry <= time.time():
            raise stale
    payload = plans.digest(
        [
            "pack-turn-v1",
            ws.tenant_id,
            ws.workspace_id,
            ws.user_id,
            sid,
            agent.id,
            agent.version,
            pin.model_dump(mode="json"),
            expiry,
        ]
    )
    proof = (
        str(expiry)
        + "."
        + hmac.digest(settings.SECRET_KEY.encode(), payload.encode(), "sha256").hex()
    )
    if not initial and not hmac.compare_digest(body.lease, proof):
        raise stale
    return version.manifest_json, proof


async def capabilities(session, ws, sid, agent, behavior, manifest=None):
    visible = {
        "readonly": [],
        "prepare_actions": [],
        "direct_actions": [],
        "composition_rules": [],
    }
    routes = {}
    if manifest and manifest["domain_pack"]["mcp_services"]:
        if set(behavior.decision_services) != {
            item["slot"] for item in manifest["domain_pack"]["mcp_services"]
        }:
            raise HTTPException(409, "能力包绑定尚未就绪")
    defaults = (
        manifest["domain_pack"].get("recommended_agent_defaults", {})
        if manifest
        else {}
    )
    recommended = defaults.get("prepare_action_domains")
    for alias, config in behavior.decision_services.items():
        client, binding = service(session, ws, sid, agent, behavior, alias)
        catalog = await client.discover()
        if manifest and manifest["domain_pack"]["mcp_services"]:
            reconcile(manifest, catalog)
        schemas = catalog["schemas"]

        def add(
            kind, name, spec, client=client, binding=binding, alias=alias, config=config
        ):
            if (kind, name) in routes:
                raise HTTPException(409, "多个服务声明了同一能力，请调整配置")
            visible[kind].append(spec)
            routes[kind, name] = (alias, client, binding, config, spec)

        visible["composition_rules"].extend(catalog.get("composition_rules", []))
        for t in catalog["tools"]:
            name = t["name"]
            if (
                agent.resource_scope == "personal"
                and agent.owner_user_id == ws.user_id
                and t.get("level") == "direct"
                and t.get("require_confirm") is False
                and t.get("audience") == "model-and-server"
                and name in config.direct_tools
                and name in schemas
            ):
                add(
                    "direct_actions",
                    name,
                    {
                        "tool_name": name,
                        "description": t.get("description", ""),
                        "input_schema": safe_schema(schemas[name]),
                    },
                )
            if (
                t.get("level") == "readonly"
                and t.get("audience") == "model-and-server"
                and name in config.readonly_tools
                and name in schemas
            ):
                add(
                    "readonly",
                    name,
                    {
                        "tool_name": name,
                        "description": t.get("description", ""),
                        "input_schema": safe_schema(schemas[name]),
                    },
                )
        if config.prepare_tool not in schemas or not any(
            t.get("level") == "prepare" and t["name"] == config.prepare_tool
            for t in catalog["tools"]
        ):
            continue
        for a in catalog.get("prepare_actions", []):
            if (
                a.get("domain") in config.allowed_domains
                and (recommended is None or a.get("domain") in recommended)
                and a.get("level") == "execute"
                and a.get("require_confirm") is True
            ):
                name = a["action_type"]
                add(
                    "prepare_actions",
                    name,
                    {
                        "action_type": name,
                        "description": a.get("description", ""),
                        "input_schema": safe_schema(a["params_schema"]),
                        "wrapper_schema": safe_schema(schemas[config.prepare_tool]),
                    },
                )
    return visible, routes


@router.post("/internal/decisions/turn", include_in_schema=False)
async def turn(body: DecisionRequest, ctx: SignedContext, session: SessionDep):
    ws = _workspace(ctx)
    if ctx.runtime_owner_id != actor_owner_id(
        ctx.tenant_id, ctx.workspace_id, ctx.actor_user_id
    ) or not workspace_actor_has_module_access(
        session,
        tenant_id=ws.tenant_id,
        workspace_id=ws.workspace_id,
        user_id=ws.user_id,
        module_code="agentscope",
        permission_code="agent:execute",
        write=True,
    ):
        raise HTTPException(403, "会话执行权限已撤销")
    with scoped(session, ws):
        conversation, agent, behavior = resources(
            session, ws, runtime_id=body.session_id
        )
        if body.operation == "silent":
            return {"silent_context": consume(session, ws, conversation.id)}
        if behavior.engine != ENGINE:
            raise HTTPException(409, "当前会话未启用决策引擎")
        sid = conversation.id
        channel_id = conversation.config_json.get("external_channel_id")
        turn_ref = conversation.config_json.get("im_turn_ref")
        if channel_id and turn_ref:
            from app.modules.agentscope.infrastructure.persistence.channel_models import (
                RuntimeChannel,
            )

            channel = session.get(RuntimeChannel, UUID(channel_id))
            if (
                not channel
                or not channel.enabled
                or channel.created_by != ws.user_id
                or channel.revision
                != conversation.config_json.get("im_channel_revision")
                or agent.resource_scope != "workspace"
            ):
                raise HTTPException(403, "渠道已变更，请重新发起会话")
        manifest, proof = turn_manifest(session, ws, sid, agent, body)
        visible, routes = await capabilities(
            session, ws, sid, agent, behavior, manifest
        )
        if body.operation == "discover":
            if proof:
                visible["_lease"] = proof
            if channel_id and turn_ref:
                visible["_im_turn"] = [channel_id, turn_ref]
            return visible
        agent_id = agent.id
        if body.operation in ("readonly", "direct"):
            kind = "readonly" if body.operation == "readonly" else "direct_actions"
            alias, client, binding, _, _ = authorized(
                routes, kind, body.name, body.arguments
            )
            if kind == "readonly":
                return checked(await client.call(body.name, body.arguments))
            record = plans.reserve_direct(
                session,
                ws,
                sid,
                agent_id,
                ctx.request_id,
                alias,
                body.name,
                body.arguments,
            )
        else:
            if body.operation == "workflow":
                actions = body.arguments.get("actions")
                if (
                    not any(
                        r["rule_id"] == body.name for r in visible["composition_rules"]
                    )
                    or not isinstance(actions, list)
                    or not 1 <= len(actions) <= 32
                ):
                    raise HTTPException(422, "请检查流程规则和步骤数量")
            else:
                actions = [{"name": body.name, "arguments": body.arguments}]
            steps = []
            expiry = datetime.now(UTC) + timedelta(hours=24)
            for i, item in enumerate(actions):
                if (
                    not isinstance(item, dict)
                    or not isinstance(item.get("name"), str)
                    or not isinstance(item.get("arguments"), dict)
                ):
                    raise HTTPException(422, "步骤格式无效")
                step, deadline = await preflight(
                    routes,
                    item["name"],
                    item["arguments"],
                    ws,
                    agent,
                    plans.digest([ctx.request_id, sid, i]),
                )
                if deadline.tzinfo is None:
                    raise HTTPException(422, "有效期需要时区")
                expiry = min(expiry, deadline)
                targets = item.get("targets", [])
                if (
                    not isinstance(targets, list)
                    or len(targets) > 32
                    or any(
                        not isinstance(t, str) or len(t) > 256 or SENSITIVE.search(t)
                        for t in targets
                    )
                ):
                    raise HTTPException(422, "目标摘要无效")
                step["summary"]["targets"] = targets
                steps.append(step)
            if len({(x["alias"], x["action"]["action_id"]) for x in steps}) != len(
                steps
            ):
                raise HTTPException(422, "流程包含重复动作")
            titles = [x["summary"]["title"] for x in steps]
            for i, x in enumerate(steps):
                x["summary"].update(index=i, steps=titles)
    if body.operation == "direct":
        session.commit()
        try:
            value = checked(await client.call(body.name, body.arguments))
        except (
            httpx.HTTPError,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            HTTPException,
        ):
            value = {"action_result": "unknown"}
        plans.complete_direct(session, ws, record, value.get("action_result"))
        return value
    first, *rest = steps
    return plans.save_prepared(
        session,
        ws,
        sid,
        agent_id,
        ctx.request_id,
        **first,
        expiry=expiry,
        remaining=rest,
    )


def checked(value):
    raw = json.dumps(value)
    if len(raw) > 32768 or SENSITIVE.search(raw):
        raise HTTPException(422, "请缩小查询范围或排除敏感字段")
    return value


def authorized(routes, kind, name, arguments):
    route = routes.get((kind, name))
    if not route:
        raise HTTPException(403, "未授权的能力")
    if not Draft202012Validator(route[-1]["input_schema"]).is_valid(
        arguments
    ) or SENSITIVE.search(json.dumps(arguments)):
        raise HTTPException(422, "请检查动作参数，勿提交凭据")
    return route


async def preflight(routes, name, arguments, ws, agent, request_id):
    alias, client, binding, config, spec = authorized(
        routes, "prepare_actions", name, arguments
    )
    wrapper = {"action_type": name, "params": arguments}
    if not Draft202012Validator(spec["wrapper_schema"]).is_valid(wrapper):
        raise HTTPException(422, "动作参数结构不匹配")
    result = await client.call(config.prepare_tool, wrapper)
    payload = result.get("payload") or {}
    title = (payload.get("presentation") or {}).get("title")
    if (
        result.get("action_result") != "pending"
        or payload.get("action_type") != name
        or not payload.get("action_id")
        or not isinstance(title, str)
        or not title.strip()
        or not isinstance(payload.get("params"), dict)
        or SENSITIVE.search(json.dumps([title, payload["params"]]))
    ):
        raise HTTPException(422, "预检未返回可安全确认的动作")
    expiry = (
        datetime.fromisoformat(payload["expires_at"])
        if payload.get("expires_at")
        else datetime.now(UTC) + timedelta(minutes=30)
    )
    action = {
        "action_id": payload["action_id"],
        "action_type": name,
        "action_level": "execute",
        "params": payload["params"],
        "idempotency_key": payload.get("idempotency_key") or request_id,
    }
    summary = {
        "title": title,
        "parameters": payload["params"],
        "agent": agent.name,
        "scope": ws.workspace_slug or str(ws.workspace_id),
    }
    return {
        "alias": alias,
        "binding": binding,
        "action": action,
        "summary": summary,
    }, expiry


@router.get("/sessions/{session_id}/plan", dependencies=[read])
def get_plan(session_id: UUID, workspace: CurrentWorkspace, session: SessionDep):
    with scoped(session, workspace):
        _, agent, _ = resources(session, workspace, sid=session_id)
        plan = plans.current(session, workspace, session_id, agent.id)
        result = plans.public(plan) if plan else None
    session.commit()
    return result


@router.post("/sessions/{session_id}/plan", dependencies=[read])
async def web_control(
    session_id: UUID,
    body: Verdict,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    background: BackgroundTasks,
):
    from ..application.card_outbox import drain

    result = await control(session_id, body, workspace, session, request_id)
    background.add_task(drain, session.get_bind(), workspace, body.plan_id)
    return result


async def control(
    session_id: UUID,
    body: Verdict,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    with scoped(session, workspace):
        _, agent, behavior = resources(session, workspace, sid=session_id)
        plan = plans.current(session, workspace, session_id, agent.id)
        if not plan:
            raise HTTPException(404, "计划不可用")
        binding = None
        if body.verdict == "confirm" and plan.state == "awaiting_confirmation":
            client, binding = service(
                session, workspace, session_id, agent, behavior, plan.mcp_service
            )
        result, claimed = plans.claim(
            session, workspace, session_id, agent.id, body, binding
        )
    session.commit()
    if not claimed:
        return result
    plan, grant, signature = claimed
    try:
        response = await client.execute(plan, grant, signature)
        state = {
            "succeeded": "succeeded",
            "success": "succeeded",
            "failed": "failed",
        }.get(response.get("action_result"), "unknown")
    except httpx.HTTPError, ValueError, KeyError, TypeError, IndexError, HTTPException:
        state = "unknown"
    return plans.finish(session, workspace, plan.id, grant.execution_request_id, state)
