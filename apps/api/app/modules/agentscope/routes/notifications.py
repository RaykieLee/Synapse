"""Preview, submit and inspect web notifications within a pinned agent scope."""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlmodel import select

from app.modules.agentscope.application.action_plans import digest
from app.modules.agentscope.application.notifications import queue
from app.modules.agentscope.application.workspace_assembly import scoped
from app.modules.agentscope.domain.notification_rewrite import validate_rewrite_output
from app.modules.agentscope.infrastructure.persistence.plugin_models import (
    PluginBinding,
    PluginVersion,
)
from app.modules.agentscope.infrastructure.persistence.runtime_models import (
    RuntimeResource,
)
from app.modules.agentscope.routes.decisions import SENSITIVE
from app.modules.agentscope.routes.dependencies import RequestIdDep
from app.modules.agentscope.routes.plugins import admin
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    require_module_access,
    workspace_actor_has_module_access,
)

router = APIRouter(
    prefix="/ai/notifications",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


class Notice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    agent_id: UUID
    recipients: list[UUID] = Field(min_length=1, max_length=50)
    event_id: UUID
    message: str = Field(min_length=1, max_length=512)
    channel_id: UUID | None = None
    bindings: dict[UUID, UUID | None] | None = Field(default=None, max_length=50)
    preview_digest: str | None = None


@router.get("/targets")
def targets(
    agent_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
):
    from ..application.notifications import notice_target
    from ..infrastructure.persistence.channel_models import RuntimeChannel

    admin(session, workspace, request_id)
    with scoped(session, workspace):
        channels = session.exec(
            select(RuntimeChannel).where(
                RuntimeChannel.default_agent_id == agent_id, RuntimeChannel.enabled
            )
        ).all()
        return [
            {
                "user": row.created_by,
                "channel": row.id,
                "name": row.name,
                "platform": row.platform,
                "revision": row.revision,
            }
            for row in channels
            if workspace_actor_has_module_access(
                session,
                tenant_id=workspace.tenant_id,
                workspace_id=workspace.workspace_id,
                user_id=row.created_by,
                module_code="agentscope",
                permission_code="agent:read",
            )
            and notice_target(session, row.id, [row.created_by], agent_id)
        ]


@router.post("")
def submit(
    body: Notice,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
):
    admin(session, workspace, request_id)
    users = sorted(set(body.recipients))
    msg = body.message.strip()
    rule = {"fields": [{"key": "message", "required": True}], "max_chars": 600}
    event = {"facts": {"message": msg}}
    if SENSITIVE.search(msg) or not validate_rewrite_output(msg, event, None, rule).ok:
        raise HTTPException(422, "请提供安全完整的兜底通知，移除密钥")
    for user in users:
        if not workspace_actor_has_module_access(
            session,
            tenant_id=workspace.tenant_id,
            workspace_id=workspace.workspace_id,
            user_id=user,
            module_code="agentscope",
            permission_code="agent:read",
        ):
            raise HTTPException(403, "请检查收件人是否有当前空间访问权限")
    with scoped(session, workspace):
        agent = session.exec(
            select(RuntimeResource).where(
                RuntimeResource.id == body.agent_id,
                RuntimeResource.resource_type == "agent",
                RuntimeResource.resource_scope == "workspace",
                RuntimeResource.status == "active",
            )
        ).first()
        if not agent:
            raise HTTPException(404, "请选择当前空间共享智能体")
        pins = session.exec(
            select(PluginBinding)
            .where(
                PluginBinding.enabled,
                PluginBinding.health_state == "healthy",
                PluginBinding.plugin_type == "domain_pack",
                (
                    (PluginBinding.target_kind == "agent")
                    & (PluginBinding.target_id == agent.id)
                )
                | (
                    (PluginBinding.target_kind == "workspace")
                    & (PluginBinding.target_id == workspace.workspace_id)
                ),
            )
            .with_for_update()
        ).all()
        pins = [p for p in pins if p.target_kind == "agent"] or pins
        if len(pins) != 1:
            raise HTTPException(409, "请先为智能体绑定唯一且健康的领域包")
        pin = pins[0]
        version = session.get(PluginVersion, pin.active_version_id)
        if not version or version.sha256 != pin.pinned_sha256:
            raise HTTPException(409, "领域包版本已变化")
        from ..application.notifications import notice_target

        if body.bindings is not None and (
            body.channel_id or set(body.bindings) != set(users)
        ):
            raise HTTPException(422, "请为每位收件人核对渠道")
        channels = {}
        details = []
        for user in users:
            cid = body.bindings[user] if body.bindings is not None else body.channel_id
            if not cid and body.bindings is None:
                channels[user] = "web"
                details.append({"user": user, "name": "网页通知", "platform": "web"})
                continue
            target = notice_target(session, cid, [user], agent.id) if cid else None
            if not target:
                if cid or body.preview_digest:
                    raise HTTPException(
                        403, "收件人未授权此渠道或绑定已失效，请重新预览"
                    )
                details.append({"user": user, "reason": "缺少本人有效的私聊渠道绑定"})
                continue
            channels[user] = f"{cid}:{target[0]}"
            details.append(
                {
                    "user": user,
                    "name": target[3],
                    "platform": target[2],
                    "revision": target[0],
                }
            )
        channel = "web" if body.bindings is None and body.channel_id is None else "im"
        token = digest(
            [
                workspace.tenant_id,
                workspace.workspace_id,
                workspace.user_id,
                body.event_id,
                agent.id,
                pin.id,
                pin.binding_revision,
                users,
                [channels.get(user) for user in users],
                msg,
            ]
        )
        result = {
            "count": len(users),
            "channel": channel,
            "agent": agent.name,
            "pack": pin.plugin_id,
            "version": version.semver,
            "targets": details,
            "preview_digest": token if len(channels) == len(users) else None,
            "workspace_id": workspace.workspace_id,
            "fallback_text": msg,
        }
        if body.preview_digest is None:
            return result
        if token != body.preview_digest:
            raise HTTPException(409, "范围或版本已变化，请重新预览")
        agent_id, pack, semver, runtime_id = (
            agent.id,
            pin.plugin_id,
            version.semver,
            agent.runtime_resource_id,
        )
        sessions = {
            user: session.exec(
                select(RuntimeResource.id)
                .where(
                    RuntimeResource.resource_type == "session",
                    RuntimeResource.owner_user_id == user,
                    RuntimeResource.status == "active",
                    (
                        RuntimeResource.config_json["external_channel_id"]
                        .as_string()
                        .is_(None)
                        if channels[user] == "web"
                        else RuntimeResource.config_json[
                            "external_channel_id"
                        ].as_string()
                        == channels[user].split(":")[0]
                    ),
                    RuntimeResource.config_json["runtime_agent_id"].as_string()
                    == runtime_id,
                )
                .order_by(RuntimeResource.updated_at.desc())
            ).first()
            for user in users
        }
    keys = [
        queue(
            session,
            workspace,
            agent_id,
            pack,
            semver,
            str(body.event_id),
            "announcement",
            user,
            sessions[user],
            event,
            rule,
            msg,
            channel=channels[user],
        )
        for user in users
    ]
    session.commit()
    return {**result, "deliveries": keys}


@router.get("")
def inbox(workspace: CurrentWorkspace, session: SessionDep):
    with scoped(session, workspace):
        return (
            session.execute(
                text("""
        SELECT d.id,d.updated_at,j.result_text AS message FROM agentscope.runtime_notification_deliveries d
        JOIN agentscope.runtime_notification_jobs j ON d.job_id=j.id
        WHERE d.recipient_user_id=:user AND d.status='sent' AND d.channel_id='web'
        ORDER BY d.updated_at DESC LIMIT 50
        """),
                {"user": str(workspace.user_id)},
            )
            .mappings()
            .all()
        )


@router.get("/status")
def status(workspace: CurrentWorkspace, session: SessionDep, request_id: RequestIdDep):
    admin(session, workspace, request_id)
    with scoped(session, workspace):
        return (
            session.execute(
                text("""
        SELECT d.delivery_id,d.recipient_user_id,d.status,d.attempts,j.result_source,j.error_code,d.last_error,j.status AS rewrite_status
        FROM agentscope.runtime_notification_deliveries d JOIN agentscope.runtime_notification_jobs j ON d.job_id=j.id
        ORDER BY d.created_at DESC LIMIT 200
        """)
            )
            .mappings()
            .all()
        )
