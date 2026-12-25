from __future__ import annotations

import uuid
from typing import Any

import httpx
from fastapi import HTTPException, Response

from app.core.config import settings


def _build_internal_headers(
    *,
    tenant_id: uuid.UUID,
    actor_user_id: uuid.UUID | None = None,
    workspace_id: uuid.UUID | None = None,
) -> dict[str, str]:
    headers = {
        "X-Gateway-Internal-Secret": settings.GATEWAY_INTERNAL_SECRET,
        "X-Tenant-ID": str(tenant_id),
    }
    if actor_user_id is not None:
        headers["X-Actor-User-ID"] = str(actor_user_id)
    if workspace_id is not None:
        headers["X-Workspace-ID"] = str(workspace_id)
    return headers


async def forward_json(
    method: str,
    internal_path: str,
    *,
    tenant_id: uuid.UUID,
    actor_user_id: uuid.UUID | None = None,
    workspace_id: uuid.UUID | None = None,
    params: dict[str, Any] | None = None,
    json_body: Any = None,
) -> Any:
    base_url = settings.GATEWAY_BASE_URL.rstrip("/")
    url = f"{base_url}/internal/admin{internal_path}"
    cleaned_params = (
        {k: str(v) for k, v in params.items() if v is not None}
        if params
        else None
    )
    headers = _build_internal_headers(
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        workspace_id=workspace_id,
    )
    try:
        async with httpx.AsyncClient(
            timeout=settings.GATEWAY_PROXY_TIMEOUT_SECONDS
        ) as client:
            resp = await client.request(
                method=method,
                url=url,
                headers=headers,
                params=cleaned_params,
                json=json_body,
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Model gateway service unavailable ({base_url}): {exc}",
        ) from exc

    if resp.status_code >= 400:
        detail: Any = resp.text[:300]
        try:
            payload = resp.json()
            if isinstance(payload, dict) and "detail" in payload:
                detail = payload["detail"]
        except Exception:
            pass
        raise HTTPException(status_code=resp.status_code, detail=detail)

    return resp.json()


async def forward_raw_response(
    method: str,
    internal_path: str,
    *,
    tenant_id: uuid.UUID,
    actor_user_id: uuid.UUID | None = None,
    workspace_id: uuid.UUID | None = None,
    params: dict[str, Any] | None = None,
) -> Response:
    base_url = settings.GATEWAY_BASE_URL.rstrip("/")
    url = f"{base_url}/internal/admin{internal_path}"
    cleaned_params = (
        {k: str(v) for k, v in params.items() if v is not None}
        if params
        else None
    )
    headers = _build_internal_headers(
        tenant_id=tenant_id,
        actor_user_id=actor_user_id,
        workspace_id=workspace_id,
    )
    try:
        async with httpx.AsyncClient(
            timeout=settings.GATEWAY_PROXY_TIMEOUT_SECONDS
        ) as client:
            resp = await client.request(
                method=method,
                url=url,
                headers=headers,
                params=cleaned_params,
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Model gateway service unavailable ({base_url}): {exc}",
        ) from exc

    if resp.status_code >= 400:
        raise HTTPException(status_code=resp.status_code, detail=resp.text[:300])

    out_headers: dict[str, str] = {}
    if "content-disposition" in resp.headers:
        out_headers["Content-Disposition"] = resp.headers["content-disposition"]
    return Response(
        content=resp.content,
        media_type=resp.headers.get("content-type", "application/octet-stream"),
        headers=out_headers,
    )
