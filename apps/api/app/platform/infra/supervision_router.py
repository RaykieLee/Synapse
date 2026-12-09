import json
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse
from sqlmodel import Session, select

from app.api.deps import CurrentTokenPayload, CurrentUser, SessionDep
from app.core.config import settings
from app.platform.core.external_identity_models import ExternalObjectBinding
from app.platform.core.identity_models import SocialClient, User

router = APIRouter(prefix="/integrations/supervision", tags=["supervision-proxy"])

ALLOWED_PATH_PREFIXES = (
    "biz/agent/teable/my/",
    "user/contacts/",
    "file/",
)

SUPERVISION_TIMEZONE = ZoneInfo("Asia/Shanghai")
ITEM_STATUS_VALUES = ("正常", "风险", "逾期")
PROGRESS_VALUES = ("推进中", "已落实", "已滞后")


def _error(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"code": code, "message": message, "data": None},
    )


def _upstream_base_url(path: str) -> str:
    if path.startswith("biz/"):
        return settings.SUPERVISION_BIZ_BASE_URL.rstrip("/")
    if path.startswith("user/"):
        return settings.SUPERVISION_USER_BASE_URL.rstrip("/")
    return settings.SUPERVISION_FILE_BASE_URL.rstrip("/")


def _aiplus_connection(session: Session, tenant_id: uuid.UUID) -> SocialClient | None:
    return session.exec(
        select(SocialClient).where(
            SocialClient.tenant_id == tenant_id,
            SocialClient.code == "aiplus",
        )
    ).first()


def _aiplus_tenant_id(connection: SocialClient | None) -> int:
    if connection is None:
        return 1
    raw = connection.claim_mapping.get("aiplus_tenant_id", 1)
    try:
        return int(raw)
    except (TypeError, ValueError):
        return 1


def _linked_aiplus_user_id(
    session: Session, tenant_id: uuid.UUID, user_id: uuid.UUID
) -> str | None:
    binding = session.exec(
        select(ExternalObjectBinding)
        .join(
            SocialClient,
            (SocialClient.id == ExternalObjectBinding.connection_id)
            & (SocialClient.tenant_id == ExternalObjectBinding.tenant_id),
        )
        .where(
            ExternalObjectBinding.tenant_id == tenant_id,
            ExternalObjectBinding.internal_id == user_id,
            ExternalObjectBinding.object_type == "user",
            ExternalObjectBinding.status == "linked",
            ExternalObjectBinding.external_enabled,
            SocialClient.tenant_id == tenant_id,
            SocialClient.code == "aiplus",
            SocialClient.is_active,
        )
    ).first()
    return binding.external_id if binding else None


async def _lookup_aiplus_user_id_by_email(
    *, email: str, aiplus_tenant_id: int
) -> str | None:
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(10.0, connect=5.0)
        ) as client:
            response = await client.get(
                f"{settings.SUPERVISION_USER_BASE_URL.rstrip('/')}/user/contacts/entries",
                params={
                    "type": "MEMBER",
                    "keyword": email,
                    "page": 1,
                    "size": 20,
                },
                headers={"X-Tenant-Id": str(aiplus_tenant_id)},
            )
    except httpx.HTTPError:
        return None
    if response.status_code >= 400:
        return None
    try:
        payload = response.json()
    except ValueError:
        return None
    data = payload.get("data") if isinstance(payload, dict) else None
    entries = data.get("list") if isinstance(data, dict) else None
    if not isinstance(entries, list):
        return None
    expected = email.strip().lower()
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        if str(entry.get("email") or "").strip().lower() != expected:
            continue
        user_id = str(entry.get("id") or "").strip()
        if user_id:
            return user_id
    return None


async def _resolve_aiplus_identity(
    *,
    session: Session,
    tenant_id: uuid.UUID,
    user: User,
) -> tuple[str, int]:
    connection = _aiplus_connection(session, tenant_id)
    aiplus_tenant_id = _aiplus_tenant_id(connection)
    linked = _linked_aiplus_user_id(session, tenant_id, user.id)
    if linked:
        return linked, aiplus_tenant_id
    if user.email:
        looked_up = await _lookup_aiplus_user_id_by_email(
            email=str(user.email), aiplus_tenant_id=aiplus_tenant_id
        )
        if looked_up:
            return looked_up, aiplus_tenant_id
    raise LookupError


def _validate_path(path: str) -> bool:
    if not path or path.startswith("/") or "\\" in path:
        return False
    if ".." in path.split("/"):
        return False
    return any(path.startswith(prefix) for prefix in ALLOWED_PATH_PREFIXES)


def _forward_headers(
    request: Request, *, aiplus_user_id: str, aiplus_tenant_id: int
) -> dict[str, str]:
    headers = {
        "X-User-Id": aiplus_user_id,
        "X-Tenant-Id": str(aiplus_tenant_id),
    }
    content_type = request.headers.get("content-type")
    if content_type:
        headers["Content-Type"] = content_type
    accept = request.headers.get("accept")
    if accept:
        headers["Accept"] = accept
    return headers


def _strip_body_user_id(body: bytes, content_type: str | None) -> bytes:
    if not body or not content_type or "application/json" not in content_type.lower():
        return body
    try:
        payload = json.loads(body)
    except (TypeError, ValueError):
        return body
    if not isinstance(payload, dict) or "user_id" not in payload:
        return body
    payload.pop("user_id", None)
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")


def _response_headers(upstream: httpx.Response) -> dict[str, str]:
    headers: dict[str, str] = {}
    for name in ("content-type", "content-disposition", "cache-control"):
        value = upstream.headers.get(name)
        if value:
            headers[name] = value
    return headers


def _json_body(body: bytes) -> dict[str, object]:
    try:
        payload = json.loads(body)
    except (TypeError, ValueError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _parse_supervision_date(value: object) -> date | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        try:
            return date.fromisoformat(text[:10])
        except ValueError:
            return None
    return parsed.astimezone(SUPERVISION_TIMEZONE).date()


def _needs_task_stats_fallback(upstream: httpx.Response) -> bool:
    if upstream.status_code != 200:
        return False
    try:
        payload = upstream.json()
    except ValueError:
        return False
    if not isinstance(payload, dict):
        return False
    message = str(payload.get("message") or "")
    return (
        str(payload.get("code") or "") != "0"
        and "缺少统计字段" in message
    )


def _task_stats_from_payloads(
    tasks_payload: dict[str, object],
    batches_payload: dict[str, object],
) -> dict[str, object]:
    tasks_data = tasks_payload.get("data")
    if not isinstance(tasks_data, dict):
        tasks_data = {}
    rows = tasks_data.get("rows")
    if not isinstance(rows, list):
        rows = []

    item_status_counts = dict.fromkeys(ITEM_STATUS_VALUES, 0)
    today = datetime.now(SUPERVISION_TIMEZONE).date()
    unfinished_count = 0
    for row in rows:
        if not isinstance(row, dict):
            continue
        raw_status = str(row.get("item_status") or "").strip()
        if raw_status in item_status_counts:
            item_status_counts[raw_status] += 1
        else:
            deadline = _parse_supervision_date(
                row.get("deadline") or row.get("estimated_completion_time")
            )
            if deadline is None:
                item_status_counts["正常"] += 1
            else:
                days_left = (deadline - today).days
                if days_left < 0:
                    item_status_counts["逾期"] += 1
                elif days_left <= 7:
                    item_status_counts["风险"] += 1
                else:
                    item_status_counts["正常"] += 1

        completion_status = str(row.get("completion_status") or "").strip()
        is_completed = row.get("is_completed")
        if completion_status != "已办结" and is_completed not in (True, "true", "是"):
            unfinished_count += 1

    progress_counts = dict.fromkeys(PROGRESS_VALUES, 0)
    batches_data = batches_payload.get("data")
    batches = batches_data.get("batches") if isinstance(batches_data, dict) else None
    if isinstance(batches, list):
        for batch in batches:
            if not isinstance(batch, dict):
                continue
            records = batch.get("records")
            if not isinstance(records, list):
                continue
            for record in records:
                if not isinstance(record, dict):
                    continue
                fields = record.get("fields")
                raw_progress = (
                    fields.get("progress")
                    if isinstance(fields, dict)
                    else record.get("progress")
                )
                progress = str(raw_progress or "").strip()
                if progress in progress_counts:
                    progress_counts[progress] += 1

    total_tasks = tasks_data.get("total")
    if not isinstance(total_tasks, int):
        total_tasks = len(rows)

    return {
        "ok": True,
        "total_tasks": total_tasks,
        "unfinished_count": unfinished_count,
        "breakdowns": {
            "completion_status": [],
            "item_status": [
                {"value": value, "count": count}
                for value, count in item_status_counts.items()
            ],
            "progress": [
                {"value": value, "count": count}
                for value, count in progress_counts.items()
            ],
        },
        "stats_source": "derived_from_deadline_and_batches",
    }


async def _derive_task_stats(
    client: httpx.AsyncClient,
    *,
    body: bytes,
    headers: dict[str, str],
) -> dict[str, object]:
    base_url = settings.SUPERVISION_BIZ_BASE_URL.rstrip("/")
    tasks_body = _json_body(body)
    tasks_body["take"] = 200
    tasks_body["skip"] = 0

    tasks_response = await client.post(
        f"{base_url}/biz/agent/teable/my/tasks",
        json=tasks_body,
        headers=headers,
    )
    tasks_response.raise_for_status()
    batches_response = await client.post(
        f"{base_url}/biz/agent/teable/my/batches",
        json={},
        headers=headers,
    )
    batches_response.raise_for_status()
    return _task_stats_from_payloads(tasks_response.json(), batches_response.json())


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
        return _error(404, "SUPERVISION_PATH_NOT_ALLOWED", "不支持的督办接口路径")
    if token_data.tenant_id is None:
        return _error(401, "AUTH_TOKEN_INVALID", "登录状态无效，请重新登录")

    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit():
        if int(content_length) > settings.SUPERVISION_MAX_UPLOAD_BYTES:
            return _error(413, "SUPERVISION_UPLOAD_TOO_LARGE", "上传文件超过大小限制")

    try:
        aiplus_user_id, aiplus_tenant_id = await _resolve_aiplus_identity(
            session=session,
            tenant_id=token_data.tenant_id,
            user=current_user,
        )
    except LookupError:
        return _error(
            409,
            "AIPLUS_IDENTITY_NOT_LINKED",
            "当前账号未关联 AI+ 企业身份，请联系管理员同步后再试",
        )

    body = await request.body()
    if len(body) > settings.SUPERVISION_MAX_UPLOAD_BYTES:
        return _error(413, "SUPERVISION_UPLOAD_TOO_LARGE", "上传文件超过大小限制")
    body = _strip_body_user_id(body, request.headers.get("content-type"))

    target = f"{_upstream_base_url(path)}/{path}"
    if request.url.query:
        target = f"{target}?{request.url.query}"

    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(settings.SUPERVISION_HTTP_TIMEOUT_SECONDS, connect=10.0)
        ) as client:
            upstream = await client.request(
                request.method,
                target,
                content=body,
                headers=_forward_headers(
                    request,
                    aiplus_user_id=aiplus_user_id,
                    aiplus_tenant_id=aiplus_tenant_id,
                ),
            )
            if (
                path == "biz/agent/teable/my/task-stats"
                and _needs_task_stats_fallback(upstream)
            ):
                try:
                    stats = await _derive_task_stats(
                        client,
                        body=body,
                        headers=_forward_headers(
                            request,
                            aiplus_user_id=aiplus_user_id,
                            aiplus_tenant_id=aiplus_tenant_id,
                        ),
                    )
                except (httpx.HTTPError, ValueError):
                    stats = None
                if stats is not None:
                    return JSONResponse(
                        status_code=200,
                        content={
                            "code": "0",
                            "message": "success",
                            "data": stats,
                            "traceId": None,
                        },
                        headers={"X-Supervision-Stats-Source": "derived"},
                    )
    except httpx.TimeoutException:
        return _error(504, "SUPERVISION_UPSTREAM_TIMEOUT", "督办服务响应超时，请稍后重试")
    except httpx.HTTPError:
        return _error(502, "SUPERVISION_UPSTREAM_UNAVAILABLE", "督办服务暂不可用，请稍后重试")

    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=_response_headers(upstream),
    )
