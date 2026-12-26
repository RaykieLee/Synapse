"""Exact workspace pins, serialized compare-and-swap and pod acknowledgements."""

import os
from datetime import UTC, datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlmodel import select
from starlette.concurrency import run_in_threadpool

from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.routes.plugins import (
    AgentScopeError,
    CurrentWorkspace,
    PluginAuditEvent,
    PluginBinding,
    PluginVersion,
    RequestIdDep,
    RuntimePortDep,
    SessionDep,
    admin,
    raise_domain_http_error,
    router,
    runtime_context,
    scope,
    scoped,
)
from app.modules.agentscope.routes.rag_runtime import SignedContext
from app.platform.public_api.artifacts import read_verified

internal_router = APIRouter(
    prefix="/ai/internal/plugins", tags=["agentscope"], include_in_schema=False
)


class Pin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version_id: UUID
    sha256: str = Field(pattern="^[a-f0-9]{64}$")
    expected_revision: int = Field(ge=0)
    agent_id: UUID | None = None


class Revision(BaseModel):
    expected_revision: int = Field(ge=1)


class Report(Revision):
    binding_id: UUID
    pod: str = Field(pattern="^[A-Za-z0-9_.-]{1,128}$")
    healthy: bool


def binding_view(b):
    return {
        "binding_id": b.id,
        "target_id": b.target_id,
        "target_kind": b.target_kind,
        "plugin_id": b.plugin_id,
        "version_id": b.active_version_id,
        "previous_version_id": b.previous_version_id,
        "version": b.pinned_semver,
        "revision": b.binding_revision,
        "health": b.health_state,
        "replicas": len(b.config_json.get("acks", [])),
        "running_version": b.config_json.get("running_version"),
    }


def load_version(session, vid):
    v = session.exec(select(PluginVersion).where(PluginVersion.id == vid)).first()
    if not v or v.lifecycle_state == "yanked":
        raise HTTPException(404, "版本不存在或已撤回")
    return v


def move(session, ctx, b, v, action, actor, request_id):
    b.previous_version_id = b.active_version_id if b.binding_revision else None
    b.active_version_id = v.id
    b.binding_revision += 1
    b.pinned_semver = v.semver
    b.pinned_sha256 = v.sha256
    b.health_state = "pending"
    b.config_json = {
        "running_version": b.config_json.get("running_version"),
        "acks": [],
    }
    b.updated_by = actor
    b.updated_at = datetime.now(UTC)
    v.lifecycle_state = "active"
    v.activated_at = b.updated_at
    session.add(b)
    session.add(
        PluginAuditEvent(
            id=uuid4(),
            **scope(ctx),
            plugin_id=v.plugin_id,
            version_id=v.id,
            binding_id=b.id,
            action=action,
            actor_user_id=actor,
            request_id=request_id,
            detail_json={"revision": b.binding_revision},
        )
    )
    session.flush()
    return binding_view(b)


@router.get("/bindings")
def bindings(session: SessionDep, workspace: CurrentWorkspace):
    with scoped(session, workspace):
        return [
            binding_view(b)
            for b in session.exec(
                select(PluginBinding).where(PluginBinding.enabled)
            ).all()
        ]


async def pin(body, workspace, session, runtime, request_id, rollback_id=None):
    admin(session, workspace, request_id)
    ctx = runtime_context(workspace, request_id)
    with scoped(session, workspace):
        v = load_version(session, body.version_id)
        if v.sha256 != body.sha256 or v.isolation_mode != "data_only":
            raise HTTPException(409, "版本摘要或隔离方式不匹配")
        if body.agent_id:
            agent = session.exec(
                select(RuntimeResource).where(
                    RuntimeResource.id == body.agent_id,
                    RuntimeResource.resource_type == "agent",
                    RuntimeResource.resource_scope == "workspace",
                )
            ).first()
            if not agent:
                raise HTTPException(404, "智能体不属于当前共享空间")
        args = (v.object_bucket, v.object_key, v.sha256, v.size_bytes)
    data = await run_in_threadpool(read_verified, *args)
    try:
        report = await runtime.preflight_plugin(ctx, data)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    if (
        report.get("error")
        or report.get("sha256") != body.sha256
        or report["preview"]["missing_bindings"]
    ):
        raise HTTPException(409, "探活失败或缺少绑定，已保留旧版本")
    admin(session, workspace, request_id)
    with scoped(session, workspace):
        target = body.agent_id or workspace.workspace_id
        kind = "agent" if body.agent_id else "workspace"
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k,0))"),
            {"k": f"{workspace.workspace_id}/{target}/{v.plugin_id}"},
        )
        v = session.exec(
            select(PluginVersion)
            .where(PluginVersion.id == body.version_id)
            .execution_options(populate_existing=True)
            .with_for_update()
        ).one()
        if v.lifecycle_state == "yanked" or v.manifest_json != report["manifest"]:
            raise HTTPException(409, "版本状态已改变，请刷新")
        b = session.exec(
            select(PluginBinding)
            .where(
                PluginBinding.target_id == target,
                PluginBinding.target_kind == kind,
                PluginBinding.plugin_id == v.plugin_id,
            )
            .execution_options(populate_existing=True)
            .with_for_update()
        ).first()
        if (b.binding_revision if b else 0) != body.expected_revision or (
            rollback_id
            and (not b or b.id != rollback_id or b.previous_version_id != v.id)
        ):
            raise HTTPException(409, "其他管理员已修改绑定，请刷新")
        if not b:
            b = PluginBinding(
                id=uuid4(),
                **scope(workspace),
                target_id=target,
                target_kind=kind,
                plugin_type=v.plugin_type,
                plugin_id=v.plugin_id,
                binding_revision=0,
                config_json={},
            )
        elif b.active_version_id == v.id:
            return binding_view(b)
        response = move(
            session,
            workspace,
            b,
            v,
            "rollback" if rollback_id else "pin",
            workspace.user_id,
            request_id,
        )
    session.commit()
    try:
        await runtime.refresh_plugins(ctx)
    except AgentScopeError:
        response["sync_pending"] = True
    return response


@router.put("/bindings")
async def bind(
    body: Pin,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    return await pin(body, workspace, session, runtime, request_id)


@router.post("/bindings/{binding_id}/rollback")
async def rollback(
    binding_id: UUID,
    body: Revision,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    admin(session, workspace, request_id)
    with scoped(session, workspace):
        b = session.exec(
            select(PluginBinding).where(PluginBinding.id == binding_id)
        ).first()
        if not b or not b.previous_version_id:
            raise HTTPException(409, "无可恢复版本")
        v = load_version(session, b.previous_version_id)
        request = Pin(
            version_id=v.id,
            sha256=v.sha256,
            expected_revision=body.expected_revision,
            agent_id=b.target_id if b.target_kind == "agent" else None,
        )
    return await pin(request, workspace, session, runtime, request_id, binding_id)


@internal_router.post("/desired")
def desired(ctx: SignedContext, session: SessionDep):
    with scoped(session, ctx):
        rows = session.exec(
            select(PluginBinding, PluginVersion)
            .join(PluginVersion, PluginBinding.active_version_id == PluginVersion.id)
            .where(PluginBinding.enabled, PluginVersion.lifecycle_state == "active")
        ).all()
        return [
            {**binding_view(b), "sha256": v.sha256, "manifest": v.manifest_json}
            for b, v in rows
        ]


@internal_router.post("/report-health")
def report_health(body: Report, ctx: SignedContext, session: SessionDep):
    with scoped(session, ctx):
        b = session.exec(
            select(PluginBinding)
            .where(PluginBinding.id == body.binding_id)
            .with_for_update()
        ).first()
        if not b or b.binding_revision != body.expected_revision:
            raise HTTPException(409, "stale report")
        if body.healthy:
            acks = set(b.config_json.get("acks", [])) | {body.pod}
            expected = int(os.getenv("AGENTSCOPE_PLUGIN_REPLICAS", "0"))
            if expected > 0 and len(acks) >= expected:
                b.health_state = "healthy"
            b.config_json = {
                **b.config_json,
                "acks": sorted(acks),
                "running_version": b.pinned_semver,
            }
        elif b.previous_version_id:
            previous = load_version(session, b.previous_version_id)
            move(
                session, ctx, b, previous, "circuit_open", b.updated_by, ctx.request_id
            )
            b.previous_version_id = None
        else:
            b.health_state = "circuit_open"
        session.flush()
        result = binding_view(b)
    session.commit()
    return result
