"""Browser file explorer for a private Synapse session."""

import hmac
import re
import time
from urllib.parse import quote, urlencode
from uuid import UUID

import jwt
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.core.config import settings
from app.modules.agentscope.application.workspace_assembly import (
    runtime_context,
    session_binding,
)
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    RuntimePortDep,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    WorkspaceContext,
    require_module_access,
    workspace_actor_has_module_access,
)

router = APIRouter(prefix="/ai/sessions", tags=["agentscope"])
read_guard = Depends(require_module_access("agentscope", "agent:read"))
_AUDIENCE = "synapse-agentscope-workspace-download"
TTL_SECONDS = 60


class FileEntry(BaseModel):
    name: str
    is_dir: bool
    size: int | None = None


class FileListing(BaseModel):
    entries: list[FileEntry]
    can_write: bool


class FileText(BaseModel):
    text: str
    revision: str


class FileWrite(BaseModel):
    text: str = Field(max_length=1024 * 1024)
    revision: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")


class FileDownloadLink(BaseModel):
    url: str
    expires_at: int


def clean_file_path(path: str, *, directory: bool = False) -> str:
    if not path and directory:
        return ""
    parts = path.split("/")
    if (
        len(path) > 512
        or len(parts) > 24
        or any(
            not part
            or len(part.encode()) > 255
            or part.startswith((".", "~"))
            or part.endswith((".", " "))
            or re.search(r'[\\:%<>"|?*\x00-\x1f\x7f]', part)
            or part.split(".")[0].lower()
            in {"skills", "sessions", "data", "con", "prn", "aux", "nul"}
            or re.fullmatch(r"(?i)(com|lpt)[0-9¹²³]", part.split(".")[0])
            for part in parts
        )
    ):
        raise HTTPException(422, "工作区文件路径无效")
    return "/".join(parts)


def _download_key() -> bytes:
    return hmac.digest(settings.SECRET_KEY.encode(), _AUDIENCE.encode(), "sha256")


def create_download_grant(workspace, session_id, path, *, now=None):
    expires = (int(time.time()) if now is None else now) + TTL_SECONDS
    return jwt.encode(
        {
            "aud": _AUDIENCE,
            "exp": expires,
            "user": str(workspace.user_id),
            "tenant": str(workspace.tenant_id),
            "workspace": str(workspace.workspace_id),
            "session": str(session_id),
            "path": path,
        },
        _download_key(),
        algorithm="HS256",
    ), expires


def verify_download_grant(token, session_id, path):
    try:
        claims = jwt.decode(
            token,
            _download_key(),
            algorithms=["HS256"],
            audience=_AUDIENCE,
            options={"require": ["exp", "aud"]},
        )
        if claims["session"] != str(session_id) or claims["path"] != path:
            raise ValueError
        return UUID(claims["tenant"]), UUID(claims["workspace"]), UUID(claims["user"])
    except (jwt.InvalidTokenError, ValueError, TypeError, KeyError):
        raise HTTPException(401, "下载链接无效或已过期") from None


async def file_request(
    runtime,
    session,
    workspace,
    request_id,
    session_id,
    method,
    suffix,
    path,
    payload=None,
):
    try:
        binding = session_binding(session, workspace, session_id)
        session.close()
        return await runtime.workspace_file_json(
            runtime_context(workspace, request_id),
            method,
            suffix,
            binding,
            path,
            payload,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)


@router.get(
    "/{session_id}/files", response_model=FileListing, dependencies=[read_guard]
)
async def list_files(
    session_id: UUID,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    path: str = Query(default="", max_length=512),
):
    can_write = workspace_actor_has_module_access(
        session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        user_id=workspace.user_id,
        module_code="agentscope",
        permission_code="agent:execute",
        write=True,
    )
    data = await file_request(
        runtime,
        session,
        workspace,
        request_id,
        session_id,
        "GET",
        "",
        clean_file_path(path, directory=True),
    )
    return FileListing(entries=data["entries"], can_write=can_write)


@router.get(
    "/{session_id}/files/text", response_model=FileText, dependencies=[read_guard]
)
async def read_file(
    session_id: UUID,
    path: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    return await file_request(
        runtime,
        session,
        workspace,
        request_id,
        session_id,
        "GET",
        "/text",
        clean_file_path(path),
    )


@router.put("/{session_id}/files/text", status_code=204, dependencies=[read_guard])
async def write_file(
    session_id: UUID,
    path: str,
    body: FileWrite,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    await file_request(
        runtime,
        session,
        workspace,
        request_id,
        session_id,
        "PUT",
        "/text",
        clean_file_path(path),
        body.model_dump(),
    )
    return Response(status_code=204)


@router.delete("/{session_id}/files", status_code=204, dependencies=[read_guard])
async def delete_file(
    session_id: UUID,
    path: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
):
    enforce_write_permission(
        session, workspace, permission_code="agent:execute", request_id=request_id
    )
    await file_request(
        runtime,
        session,
        workspace,
        request_id,
        session_id,
        "DELETE",
        "",
        clean_file_path(path),
    )
    return Response(status_code=204)


@router.post(
    "/{session_id}/files/download-token",
    response_model=FileDownloadLink,
    dependencies=[read_guard],
)
async def issue_download(
    session_id: UUID,
    path: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    response: Response,
):
    path = clean_file_path(path)
    await file_request(
        runtime, session, workspace, request_id, session_id, "GET", "/metadata", path
    )
    token, expires_at = create_download_grant(workspace, session_id, path)
    response.headers["Cache-Control"] = "no-store"
    url = f"/api/v1/ai/sessions/{session_id}/files/download?" + urlencode(
        {"path": path, "token": token}
    )
    return FileDownloadLink(url=url, expires_at=expires_at)


@router.get("/{session_id}/files/download", response_class=StreamingResponse)
async def download_file(
    session_id: UUID,
    path: str,
    session: SessionDep,
    runtime: RuntimePortDep,
    request_id: RequestIdDep,
    token: str = Query(max_length=4096),
):
    path = clean_file_path(path)
    tenant, workspace_id, actor = verify_download_grant(token, session_id, path)
    if not workspace_actor_has_module_access(
        session,
        tenant_id=tenant,
        workspace_id=workspace_id,
        user_id=actor,
        module_code="agentscope",
        permission_code="agent:read",
    ):
        raise HTTPException(403, "工作区访问权限已撤销")
    workspace = WorkspaceContext(tenant, workspace_id, "", "active", actor, "member")
    try:
        binding = session_binding(session, workspace, session_id)
        session.close()
        chunks, size = await runtime.open_workspace_download(
            runtime_context(workspace, request_id), binding, path
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    headers = {
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(path.split('/')[-1], safe='')}",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
    }
    if size is not None and size.isdecimal():
        headers["Content-Length"] = size
    return StreamingResponse(
        chunks, media_type="application/octet-stream", headers=headers
    )
