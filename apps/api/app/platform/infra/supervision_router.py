"""Longxiaodu supervision workbench proxy.

The browser talks to Synapse only. Synapse owns login, tenant scoping, local
people search and file storage, and forwards the 22 ledger/board endpoints to
the new ``supervision_business`` service with the local user UUID injected.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import time
import uuid
from typing import Any
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from sqlalchemy import or_
from sqlmodel import Session, select

from app.api.deps import CurrentTokenPayload, CurrentUser, SessionDep
from app.core.config import settings
from app.core.quotas import ensure_file_quota
from app.platform.core.authorization_models import (
    Department,
    Post,
    UserPost,
)
from app.platform.core.identity_models import User
from app.platform.core.tenancy_models import TenantMembership
from app.platform.infra.file_models import FileAsset
from app.platform.infra.storage import (
    delete_stored_file,
    get_file_download_response,
    save_upload_file,
)
from app.platform.tenant_uow import activate_platform_tenant_scope

router = APIRouter(prefix="/integrations/supervision", tags=["supervision-proxy"])

SUPERVISION_TIMEZONE = ZoneInfo("Asia/Shanghai")
_BIZ_PREFIX = "biz/agent/teable/my"
_ATTACHMENT_PATHS = {"follow-save", "follow-draft/save"}
_MAX_CONTACT_PAGE_SIZE = 200
_SUPERVISION_ALLOWED_EXTENSIONS = {
    "jpg",
    "jpeg",
    "png",
    "gif",
    "webp",
    "bmp",
    "pdf",
    "doc",
    "docx",
    "xls",
    "xlsx",
    "ppt",
    "pptx",
    "csv",
    "txt",
    "md",
    "markdown",
    "zip",
    "rar",
    "7z",
}


def _ok(data: Any) -> dict[str, Any]:
    return {
        "code": "0",
        "message": "success",
        "data": data,
        "traceId": None,
        "timestamp": int(time.time() * 1000),
    }


def _fail(
    code: str,
    message: str,
    data: Any = None,
    *,
    status_code: int = 200,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={
            "code": code,
            "message": message,
            "data": data,
            "traceId": None,
            "timestamp": int(time.time() * 1000),
        },
    )


def _validate_path(path: str) -> bool:
    if not path or path.startswith("/") or "\\" in path:
        return False
    if ".." in path.split("/"):
        return False
    if path == "user/contacts/entries" or path == "file/upload":
        return True
    return path == _BIZ_PREFIX or path.startswith(f"{_BIZ_PREFIX}/")


def _business_url(path: str) -> str:
    base = settings.SUPERVISION_BIZ_BASE_URL.rstrip("/")
    tail = path[len(_BIZ_PREFIX) :].lstrip("/")
    target = f"{base}/agent/teable/my"
    return f"{target}/{tail}" if tail else target


def _forward_headers(request: Request) -> dict[str, str]:
    headers: dict[str, str] = {"Content-Type": "application/json"}
    trace_id = request.headers.get("x-trace-id") or request.headers.get(
        "x-request-id"
    )
    if trace_id:
        headers["X-Trace-Id"] = trace_id
    return headers


def _file_ids(attachments: list[Any]) -> list[str]:
    result: list[str] = []
    for value in attachments:
        if isinstance(value, str):
            file_id = value.strip()
        elif isinstance(value, dict):
            file_id = str(
                value.get("fileId") or value.get("file_id") or ""
            ).strip()
        else:
            file_id = ""
        if file_id and file_id not in result:
            result.append(file_id)
    return result


def _enrich_attachments(
    session: Session,
    *,
    tenant_id: uuid.UUID,
    attachments: list[Any],
) -> list[dict[str, Any]] | None:
    """Turn fileIds into trusted metadata before forwarding to business."""
    if not attachments:
        return []
    file_ids = _file_ids(attachments)
    if not file_ids:
        return []
    assets: dict[str, FileAsset] = {}
    for file_id in file_ids:
        try:
            parsed = uuid.UUID(file_id)
        except (TypeError, ValueError):
            return None
        asset = session.get(FileAsset, parsed)
        if asset is None or asset.tenant_id != tenant_id:
            return None
        assets[file_id] = asset
    result: list[dict[str, Any]] = []
    for value in attachments:
        file_id = (
            value.strip()
            if isinstance(value, str)
            else str(value.get("fileId") or value.get("file_id") or "").strip()
        )
        asset = assets.get(file_id)
        if asset is None:
            continue
        result.append(
            {
                "fileId": str(asset.id),
                "fileName": asset.original_name,
                "originalName": asset.original_name,
                "mimeType": asset.content_type or "",
                "sizeBytes": asset.size,
                "sha256": asset.sha256,
            }
        )
    return result


def _prepare_body(
    session: Session,
    *,
    tenant_id: uuid.UUID,
    path: str,
    body: bytes,
    current_user: User,
) -> tuple[bytes, str | None]:
    if not body:
        return json.dumps({"user_id": str(current_user.id)}).encode(), None
    try:
        payload = json.loads(body)
    except (TypeError, ValueError):
        return body, None
    if not isinstance(payload, dict):
        return body, None
    payload.pop("user_id", None)
    payload.pop("user_email", None)
    payload.pop("tenant_id", None)
    payload["user_id"] = str(current_user.id)
    tail = path[len(_BIZ_PREFIX) :].strip("/")
    if tail in _ATTACHMENT_PATHS and "attachments" in payload:
        attachments = payload.get("attachments")
        if not isinstance(attachments, list):
            return b"", "attachments 必须是文件 ID 数组"
        enriched = _enrich_attachments(
            session,
            tenant_id=tenant_id,
            attachments=attachments,
        )
        if enriched is None:
            return b"", "附件不存在、已删除或不属于当前租户"
        payload["attachments"] = enriched
    return json.dumps(payload, ensure_ascii=False).encode("utf-8"), None


def _signed_download_url(
    file_id: str,
    tenant_id: uuid.UUID,
    *,
    public_base_url: str = "",
) -> tuple[str, int]:
    expires = int(time.time()) + int(
        settings.SUPERVISION_SIGNED_URL_TTL_SECONDS
    )
    secret = (
        settings.SUPERVISION_SIGNED_URL_SECRET or settings.SECRET_KEY
    ).encode()
    message = f"{file_id}:{tenant_id}:{expires}".encode()
    signature = hmac.new(secret, message, hashlib.sha256).hexdigest()
    path = f"/api/v1/integrations/supervision/file/download/{file_id}"
    query = urlencode(
        {
            "tenant_id": str(tenant_id),
            "expires": expires,
            "signature": signature,
        }
    )
    base = (
        settings.SUPERVISION_PUBLIC_BASE_URL or public_base_url
    ).rstrip("/")
    return f"{base}{path}?{query}", expires


def _public_base_url(request: Request) -> str:
    """Return the externally visible origin, including a non-default port."""
    forwarded_host = request.headers.get("x-forwarded-host", "").strip()
    host = forwarded_host or request.headers.get("host", "").strip()
    scheme = (
        request.headers.get("x-forwarded-proto", "").strip()
        or request.url.scheme
    )
    if host:
        return f"{scheme}://{host}".rstrip("/")
    return str(request.base_url).rstrip("/")


def _verify_signature(
    *,
    file_id: str,
    tenant_id: uuid.UUID,
    expires: int,
    signature: str,
) -> bool:
    if expires < int(time.time()):
        return False
    secret = (
        settings.SUPERVISION_SIGNED_URL_SECRET or settings.SECRET_KEY
    ).encode()
    message = f"{file_id}:{tenant_id}:{expires}".encode()
    expected = hmac.new(secret, message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def _json_error_from_upstream(
    upstream: httpx.Response,
) -> JSONResponse:
    try:
        payload = upstream.json()
    except ValueError:
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    code = str(
        payload.get("error_code")
        or payload.get("code")
        or f"AGENT_HTTP_{upstream.status_code}"
    )
    message = str(
        payload.get("message")
        or payload.get("detail")
        or "督办服务请求失败"
    )
    data = payload.get("data")
    return _fail(code, message, data)


def _json_success(upstream: httpx.Response) -> JSONResponse:
    try:
        payload = upstream.json()
    except ValueError:
        return _fail(
            "SUPERVISION_UPSTREAM_INVALID",
            "督办服务返回了无法解析的响应",
        )
    return JSONResponse(status_code=200, content=_ok(payload))


def _department_paths(
    departments: dict[uuid.UUID, Department],
) -> dict[uuid.UUID, list[str]]:
    result: dict[uuid.UUID, list[str]] = {}

    def build(department_id: uuid.UUID, seen: set[uuid.UUID]) -> list[str]:
        if department_id in result:
            return result[department_id]
        if department_id in seen:
            return []
        department = departments.get(department_id)
        if department is None:
            return []
        seen.add(department_id)
        parent = (
            build(department.parent_id, seen)
            if department.parent_id
            else []
        )
        path = [*parent, department.name]
        result[department_id] = path
        return path

    for department_id in departments:
        build(department_id, set())
    return result


def _subtree_ids(
    departments: dict[uuid.UUID, Department], root_id: uuid.UUID
) -> set[uuid.UUID]:
    children: dict[uuid.UUID, list[uuid.UUID]] = {}
    for department in departments.values():
        if department.parent_id:
            children.setdefault(department.parent_id, []).append(department.id)
    result: set[uuid.UUID] = set()
    stack = [root_id]
    while stack:
        current = stack.pop()
        if current in result:
            continue
        result.add(current)
        stack.extend(children.get(current, []))
    return result


def _contacts_response(
    session: Session,
    *,
    tenant_id: uuid.UUID,
    keyword: str | None,
    dept_id: uuid.UUID | None,
    include_sub_depts: bool,
    page: int,
    size: int,
) -> dict[str, Any]:
    departments = {
        department.id: department
        for department in session.exec(
            select(Department).where(Department.tenant_id == tenant_id)
        ).all()
    }
    scope: set[uuid.UUID] | None = None
    if dept_id is not None:
        if dept_id not in departments:
            return {
                "list": [],
                "total": 0,
                "pageNo": page,
                "pageSize": size,
            }
        scope = (
            _subtree_ids(departments, dept_id)
            if include_sub_depts
            else {dept_id}
        )
    statement = (
        select(User, TenantMembership)
        .join(
            TenantMembership,
            (TenantMembership.user_id == User.id)
            & (TenantMembership.tenant_id == tenant_id),
        )
        .where(
            User.is_active.is_(True),
            User.archived_at.is_(None),
            User.anonymized_at.is_(None),
            TenantMembership.is_active.is_(True),
        )
    )
    if keyword and keyword.strip():
        pattern = f"%{keyword.strip()}%"
        statement = statement.where(
            or_(
                User.full_name.ilike(pattern),
                User.email.ilike(pattern),
                User.mobile.ilike(pattern),
            )
        )
    if scope is not None:
        statement = statement.where(
            TenantMembership.department_id.in_(scope)
        )
    rows = session.exec(statement).all()
    rows.sort(
        key=lambda item: (
            str(item[0].full_name or ""),
            str(item[0].id),
        )
    )
    total = len(rows)
    start = max(page - 1, 0) * size
    selected = rows[start : start + size]
    user_ids = [user.id for user, _membership in selected]
    posts_by_user: dict[uuid.UUID, list[str]] = {}
    if user_ids:
        user_posts = session.exec(
            select(UserPost, Post)
            .join(
                Post,
                (Post.id == UserPost.post_id)
                & (Post.tenant_id == UserPost.tenant_id),
            )
            .where(
                UserPost.tenant_id == tenant_id,
                UserPost.user_id.in_(user_ids),
            )
        ).all()
        for link, post in user_posts:
            posts_by_user.setdefault(link.user_id, []).append(post.name)
    paths = _department_paths(departments)
    items: list[dict[str, Any]] = []
    for user, membership in selected:
        department = (
            departments.get(membership.department_id)
            if membership.department_id
            else None
        )
        path = (
            paths.get(membership.department_id, [])
            if membership.department_id
            else []
        )
        post_names = posts_by_user.get(user.id, [])
        items.append(
            {
                "type": "MEMBER",
                "id": str(user.id),
                "name": user.full_name or str(user.email),
                "avatar": user.avatar_url,
                "subtitle": "、".join(post_names) or None,
                "email": str(user.email),
                "deptId": str(department.id) if department else None,
                "deptName": department.name if department else None,
                "deptPath": path,
                "deptPathText": " / ".join(path) if path else None,
                "departments": (
                    [
                        {
                            "id": str(department.id),
                            "name": department.name,
                            "path": path,
                            "pathText": " / ".join(path),
                            "isMain": True,
                        }
                    ]
                    if department
                    else []
                ),
                "badge": None,
                "mattermostUserId": None,
                "imUserId": None,
                "relatedTaskCount": None,
            }
        )
    return {
        "list": items,
        "total": total,
        "pageNo": page,
        "pageSize": size,
    }


@router.get("/user/contacts/entries")
def list_contacts(
    session: SessionDep,
    current_user: CurrentUser,
    token_data: CurrentTokenPayload,
    type: str = Query(default="ALL"),
    keyword: str | None = Query(default=None),
    deptId: uuid.UUID | None = Query(default=None),
    includeSubDepts: bool = Query(default=True),
    page: int = Query(default=1),
    size: int = Query(default=20),
) -> JSONResponse:
    del current_user
    if token_data.tenant_id is None:
        return _fail("AUTH_TOKEN_INVALID", "登录状态无效，请重新登录")
    tenant_id = token_data.tenant_id
    activate_platform_tenant_scope(session, tenant_id)
    entry_type = (type or "ALL").upper()
    if entry_type not in {"ALL", "MEMBER", "BOT"}:
        entry_type = "ALL"
    clean_page = max(page, 1)
    clean_size = min(max(size, 1), _MAX_CONTACT_PAGE_SIZE)
    if entry_type == "BOT":
        data = {
            "list": [],
            "total": 0,
            "pageNo": clean_page,
            "pageSize": clean_size,
        }
    else:
        data = _contacts_response(
            session,
            tenant_id=tenant_id,
            keyword=keyword,
            dept_id=deptId,
            include_sub_depts=includeSubDepts,
            page=clean_page,
            size=clean_size,
        )
    return JSONResponse(status_code=200, content=_ok(data))


@router.post("/file/upload")
def upload_supervision_file(
    request: Request,
    session: SessionDep,
    current_user: CurrentUser,
    token_data: CurrentTokenPayload,
    file: UploadFile = File(...),
    biz_type: str = Form(default="GENERAL", alias="bizType"),
) -> JSONResponse:
    if token_data.tenant_id is None:
        return _fail("AUTH_TOKEN_INVALID", "登录状态无效，请重新登录")
    tenant_id = token_data.tenant_id
    activate_platform_tenant_scope(session, tenant_id)
    try:
        stored = save_upload_file(
            file,
            session=session,
            tenant_id=tenant_id,
            max_size_bytes=settings.SUPERVISION_MAX_UPLOAD_BYTES,
            allowed_extensions=_SUPERVISION_ALLOWED_EXTENSIONS,
        )
    except HTTPException as exc:
        detail = str(exc.detail or "")
        if "too large" in detail.lower():
            return _fail(
                "SUPERVISION_UPLOAD_TOO_LARGE",
                "文件大小超过督办附件上限",
                status_code=413,
            )
        if "extension" in detail.lower():
            return _fail(
                "SUPERVISION_UPLOAD_TYPE_NOT_ALLOWED",
                "不支持该附件类型",
                status_code=400,
            )
        return _fail(
            "SUPERVISION_UPLOAD_FAILED",
            f"文件上传失败：{detail or '存储服务异常'}",
            status_code=exc.status_code,
        )
    except Exception as exc:  # noqa: BLE001 - map storage/validation failures
        return _fail(
            "SUPERVISION_UPLOAD_FAILED",
            f"文件上传失败：{type(exc).__name__}",
        )
    try:
        ensure_file_quota(
            session=session,
            tenant_id=tenant_id,
            incoming_size=stored.size,
        )
    except Exception:  # noqa: BLE001 - quota failure must delete stored object
        delete_stored_file(
            stored.storage_provider,
            stored.storage_path,
            session,
            tenant_id,
        )
        return _fail(
            "SUPERVISION_UPLOAD_TOO_LARGE",
            "文件数量或容量超过租户配额",
            status_code=413,
        )
    asset = FileAsset(
        tenant_id=tenant_id,
        original_name=stored.original_name,
        stored_name=stored.stored_name,
        content_type=stored.content_type,
        extension=stored.extension,
        size=stored.size,
        sha256=stored.sha256,
        storage_provider=stored.storage_provider,
        storage_path=stored.storage_path,
        public_url=None,
        uploader_id=current_user.id,
        is_public=False,
    )
    session.add(asset)
    session.commit()
    session.refresh(asset)
    url, expires = _signed_download_url(
        str(asset.id),
        tenant_id,
        public_base_url=_public_base_url(request),
    )
    return JSONResponse(
        status_code=200,
        content=_ok(
            {
                "fileId": str(asset.id),
                "originalName": asset.original_name,
                "mimeType": asset.content_type or "",
                "sizeBytes": asset.size,
                "bizType": biz_type or "GENERAL",
                "downloadUrl": url,
                "downloadUrlExpiresAt": expires * 1000,
            }
        ),
    )


@router.get("/file/download/{file_id}")
def download_signed_file(
    session: SessionDep,
    file_id: uuid.UUID,
    tenant_id: uuid.UUID,
    expires: int,
    signature: str,
) -> Any:
    if not _verify_signature(
        file_id=str(file_id),
        tenant_id=tenant_id,
        expires=expires,
        signature=signature,
    ):
        return JSONResponse(
            status_code=403,
            content={"code": "SUPERVISION_DOWNLOAD_FORBIDDEN", "message": "下载链接无效或已过期"},
        )
    activate_platform_tenant_scope(session, tenant_id)
    asset = session.get(FileAsset, file_id)
    if asset is None or asset.tenant_id != tenant_id:
        return JSONResponse(
            status_code=404,
            content={"code": "SUPERVISION_FILE_NOT_FOUND", "message": "文件不存在"},
        )
    return get_file_download_response(
        storage_provider=asset.storage_provider,
        storage_path=asset.storage_path,
        filename=asset.original_name,
        content_type=asset.content_type,
        session=session,
        tenant_id=tenant_id,
    )


@router.api_route(
    "/{path:path}",
    methods=["GET"],
    operation_id="supervision_proxy_get",
)
@router.api_route(
    "/{path:path}",
    methods=["POST"],
    operation_id="supervision_proxy_post",
)
async def proxy_supervision(
    path: str,
    request: Request,
    session: SessionDep,
    current_user: CurrentUser,
    token_data: CurrentTokenPayload,
) -> Response:
    if not _validate_path(path):
        return _fail("SUPERVISION_PATH_NOT_ALLOWED", "不支持的督办接口路径")
    if token_data.tenant_id is None:
        return _fail("AUTH_TOKEN_INVALID", "登录状态无效，请重新登录")
    tenant_id = token_data.tenant_id
    activate_platform_tenant_scope(session, tenant_id)
    raw_body = await request.body()
    if len(raw_body) > settings.SUPERVISION_MAX_UPLOAD_BYTES:
        return _fail("SUPERVISION_UPLOAD_TOO_LARGE", "请求体超过大小限制")
    body, error = _prepare_body(
        session,
        tenant_id=tenant_id,
        path=path,
        body=raw_body,
        current_user=current_user,
    )
    if error:
        return _fail("ATTACHMENT_UNREADABLE", error)
    target = _business_url(path)
    if request.url.query:
        target = f"{target}?{request.url.query}"
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(
                settings.SUPERVISION_HTTP_TIMEOUT_SECONDS,
                connect=10.0,
            )
        ) as client:
            upstream = await client.request(
                request.method,
                target,
                content=body,
                headers=_forward_headers(request),
            )
    except httpx.TimeoutException:
        return _fail(
            "SUPERVISION_UPSTREAM_TIMEOUT", "督办服务响应超时，请稍后重试"
        )
    except httpx.HTTPError:
        return _fail(
            "SUPERVISION_UPSTREAM_UNAVAILABLE", "督办服务暂不可用，请稍后重试"
        )
    if path.endswith("/export-excel"):
        content_type = upstream.headers.get("content-type", "")
        if "json" in content_type.lower() or upstream.status_code >= 400:
            if upstream.status_code >= 400 or not upstream.content:
                return _json_error_from_upstream(upstream)
            return _json_success(upstream)
        return Response(
            content=upstream.content,
            status_code=upstream.status_code,
            media_type=content_type or None,
            headers={
                name: upstream.headers[name]
                for name in ("content-disposition",)
                if name in upstream.headers
            },
        )
    if upstream.status_code >= 400:
        return _json_error_from_upstream(upstream)
    if path.endswith("/attachment/download-url"):
        try:
            payload = upstream.json()
        except ValueError:
            return _fail(
                "SUPERVISION_UPSTREAM_INVALID",
                "附件下载响应无法解析",
            )
        if isinstance(payload, dict) and payload.get("ok"):
            file_id = str(payload.get("fileId") or "")
            try:
                parsed = uuid.UUID(file_id)
            except (TypeError, ValueError):
                return _fail("ATTACHMENT_UNREADABLE", "附件 ID 格式无效")
            url, expires = _signed_download_url(
                str(parsed),
                tenant_id,
                public_base_url=_public_base_url(request),
            )
            payload["downloadUrl"] = url
            payload["downloadUrlExpiresAt"] = expires * 1000
        return JSONResponse(status_code=200, content=_ok(payload))
    return _json_success(upstream)
