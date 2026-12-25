from __future__ import annotations

import hmac
import uuid
from dataclasses import dataclass

from fastapi import Header, HTTPException

from app.core.config import settings


@dataclass(frozen=True)
class InternalGatewayContext:
    tenant_id: uuid.UUID
    actor_user_id: uuid.UUID | None = None
    workspace_id: uuid.UUID | None = None


def verify_internal_secret(secret: str | None) -> None:
    expected = settings.GATEWAY_INTERNAL_SECRET
    if not secret or not expected or not hmac.compare_digest(secret, expected):
        raise HTTPException(
            status_code=401,
            detail="Invalid or missing gateway internal authentication secret",
        )


def require_internal_gateway_context(
    x_gateway_internal_secret: str | None = Header(
        default=None, alias="X-Gateway-Internal-Secret"
    ),
    x_tenant_id: str | None = Header(default=None, alias="X-Tenant-ID"),
    x_actor_user_id: str | None = Header(default=None, alias="X-Actor-User-ID"),
    x_workspace_id: str | None = Header(default=None, alias="X-Workspace-ID"),
) -> InternalGatewayContext:
    verify_internal_secret(x_gateway_internal_secret)
    if not x_tenant_id:
        raise HTTPException(status_code=400, detail="Missing X-Tenant-ID header")
    try:
        tenant_uuid = uuid.UUID(x_tenant_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid X-Tenant-ID header") from exc

    actor_uuid: uuid.UUID | None = None
    if x_actor_user_id:
        try:
            actor_uuid = uuid.UUID(x_actor_user_id)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail="Invalid X-Actor-User-ID header"
            ) from exc

    workspace_uuid: uuid.UUID | None = None
    if x_workspace_id:
        try:
            workspace_uuid = uuid.UUID(x_workspace_id)
        except ValueError as exc:
            raise HTTPException(
                status_code=400, detail="Invalid X-Workspace-ID header"
            ) from exc

    return InternalGatewayContext(
        tenant_id=tenant_uuid,
        actor_user_id=actor_uuid,
        workspace_id=workspace_uuid,
    )
