"""Scoped preview and immutable, inactive plugin import."""

import hashlib
import time
from uuid import uuid4

import jwt
from fastapi import APIRouter, Depends, Form, HTTPException, Query, UploadFile
from sqlalchemy import func, or_, text
from sqlmodel import select
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.modules.agentscope.application.workspace_assembly import (
    runtime_context,
    scoped,
)
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.infrastructure.persistence.plugin_models import (
    PluginArtifact,
    PluginAuditEvent,
    PluginBinding,
    PluginVersion,
)
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    RuntimePortDep,
    check_workspace_configure,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.platform.public_api.artifacts import store_once
from app.platform.web_api import CurrentWorkspace, SessionDep, require_module_access

router = APIRouter(
    prefix="/ai/plugins",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)
AUD = "synapse.plugin.preview"
LIMIT = 16 * 1024**2


def admin(session, workspace, request_id):
    if workspace.workspace_role not in {"owner", "admin"}:
        raise HTTPException(403, "仅当前空间管理员可导入插件")
    enforce_write_permission(
        session, workspace, permission_code="agent:configure", request_id=request_id
    )


def scope(ws):
    return {"tenant_id": ws.tenant_id, "workspace_id": ws.workspace_id}


@router.get("")
def list_plugins(
    session: SessionDep,
    workspace: CurrentWorkspace,
    q: str = Query("", max_length=120),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    can_import = (
        workspace.workspace_role in {"owner", "admin"}
        and check_workspace_configure(session, workspace)[0]
    )
    with scoped(session, workspace):
        query = select(PluginVersion, PluginArtifact.display_name).join(
            PluginArtifact, PluginVersion.artifact_id == PluginArtifact.id
        )
        if q.strip():
            query = query.where(
                or_(
                    PluginArtifact.display_name.icontains(q.strip(), autoescape=True),
                    PluginVersion.plugin_id.icontains(q.strip(), autoescape=True),
                )
            )
        total = session.exec(select(func.count()).select_from(query.subquery())).one()
        rows = session.exec(
            query.order_by(PluginVersion.created_at.desc(), PluginVersion.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        ).all()
        bound = set(
            session.exec(
                select(PluginBinding.active_version_id).where(
                    PluginBinding.enabled, PluginBinding.health_state == "healthy"
                )
            ).all()
        )
        return {
            **scope(workspace),
            "can_import": can_import,
            "total": total,
            "items": [
                {
                    "id": v.id,
                    "plugin_id": v.plugin_id,
                    "name": name,
                    "type": v.plugin_type,
                    "version": v.semver,
                    "source": v.trust_tier,
                    "state": v.lifecycle_state,
                    "running": v.id in bound,
                    "digest": v.sha256,
                    "permissions": v.permissions_json,
                    "missing_bindings": v.scan_report_json.get("missing_bindings", []),
                }
                for v, name in rows
            ],
        }


async def inspect_upload(file, session, workspace, runtime, request_id):
    admin(session, workspace, request_id)
    data = await file.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise HTTPException(413, "文件超过 16 MiB")
    if not (file.filename or "").lower().endswith((".zip", ".whl")):
        raise HTTPException(422, "请选择 ZIP 或 WHL 文件")
    try:
        result = await runtime.preflight_plugin(
            runtime_context(workspace, request_id), data
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    if result.get("error"):
        raise HTTPException(422, result["error"])
    manifest = result["manifest"]
    digest = hashlib.sha256(data).hexdigest()
    if (
        result["sha256"] != digest
        or manifest["plugin_type"] != "domain_pack"
        or manifest["entrypoint"]["isolation_mode"] != "data_only"
    ):
        raise HTTPException(422, "预检失败，仅允许零代码能力包")
    claims = {
        "aud": AUD,
        "sub": str(workspace.user_id),
        "tenant": str(workspace.tenant_id),
        "workspace": str(workspace.workspace_id),
        "digest": digest,
        "plugin": manifest["id"],
        "version": manifest["version"],
    }
    return data, result, claims


@router.post("/preview")
async def preview(
    file: UploadFile,
    session: SessionDep,
    workspace: CurrentWorkspace,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    _, result, claims = await inspect_upload(
        file, session, workspace, runtime, request_id
    )
    with scoped(session, workspace):
        previous = session.exec(
            select(PluginVersion)
            .where(
                PluginVersion.plugin_id == claims["plugin"],
                PluginVersion.lifecycle_state == "active",
            )
            .order_by(PluginVersion.created_at.desc())
        ).first()
        return {
            **scope(workspace),
            **result["preview"],
            "previous_permissions": previous.permissions_json if previous else {},
            "sha256": claims["digest"],
            "trust_tier": "workspace_custom",
            "ticket": jwt.encode(
                {**claims, "exp": int(time.time()) + 600},
                settings.SECRET_KEY,
                algorithm="HS256",
            ),
        }


@router.post("/upload")
async def upload(
    file: UploadFile,
    session: SessionDep,
    workspace: CurrentWorkspace,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    ticket: str = Form(max_length=2048),
):
    data, result, claims = await inspect_upload(
        file, session, workspace, runtime, request_id
    )
    try:
        signed = jwt.decode(
            ticket,
            settings.SECRET_KEY,
            algorithms=["HS256"],
            audience=AUD,
            options={"require": ["exp"]},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(409, "预览无效或已过期，请重新选择文件") from None
    if any(signed.get(k) != v for k, v in claims.items()):
        raise HTTPException(409, "文件或空间已变化，请重新预检")
    return await run_in_threadpool(
        import_package, session, workspace, request_id, data, result
    )


def import_package(session, ws, request_id, data, result):
    m = result["manifest"]
    pid, version, digest = m["id"], m["version"], result["sha256"]
    tier = "workspace_custom"
    with scoped(session, ws):
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key,0))"),
            {"key": f"{ws.tenant_id}/{ws.workspace_id}/{pid}"},
        )
        current = session.exec(
            select(PluginVersion).where(
                PluginVersion.plugin_id == pid, PluginVersion.semver == version
            )
        ).first()
        if current:
            if current.sha256 != digest:
                raise HTTPException(409, "该版本内容不同，请提升版本号后重新导入")
            return {"id": current.id, "existing": True}
        artifact = session.exec(
            select(PluginArtifact).where(PluginArtifact.plugin_id == pid)
        ).first()
        if artifact and (
            artifact.trust_tier != tier or artifact.plugin_type != m["plugin_type"]
        ):
            raise HTTPException(409, "该插件标识已被其他来源或类型使用")
        key = f"plugins/{tier}/{ws.tenant_id}/{ws.workspace_id}/{pid}/{version}/{digest}.zip"
        bucket, key = store_once(key, data)
        if not artifact:
            artifact = PluginArtifact(
                id=uuid4(),
                **scope(ws),
                plugin_id=pid,
                plugin_type=m["plugin_type"],
                trust_tier=tier,
                display_name=m["display_name"],
                description=m["description"],
                owner_user_id=ws.user_id,
            )
            session.add(artifact)
            session.flush()
        vid = uuid4()
        session.add(
            PluginVersion(
                id=vid,
                **scope(ws),
                artifact_id=artifact.id,
                plugin_id=pid,
                semver=version,
                plugin_type=m["plugin_type"],
                trust_tier=tier,
                artifact_format="zip",
                object_bucket=bucket,
                object_key=key,
                sha256=digest,
                size_bytes=len(data),
                synapse_api_range=m["compatibility"]["synapse_plugin_api"],
                agentscope_spec=m["compatibility"]["agentscope"],
                isolation_mode="data_only",
                manifest_json=m,
                permissions_json=m["permissions"],
                scan_report_json={
                    "knowledge":result.get("knowledge",{}),
                    "missing_bindings": result.get("preview", {}).get(
                        "missing_bindings", []
                    )
                },
                uploaded_by=ws.user_id,
            )
        )
        session.add(
            PluginAuditEvent(
                id=uuid4(),
                **scope(ws),
                plugin_id=pid,
                version_id=vid,
                action="upload",
                actor_user_id=ws.user_id,
                request_id=request_id,
            )
        )
        session.flush()
    session.commit()
    return {"id": vid, "existing": False}
