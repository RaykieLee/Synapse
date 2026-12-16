"""FastAPI DI providers, permission guards, and error mapping for AgentScope routes."""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Never

from fastapi import Depends, HTTPException, Request, Response
from sqlmodel import Session

from app.modules.agentscope.application.runtime_port import (
    AgentRuntimePort,
    GatewayModelClient,
)
from app.modules.agentscope.domain.resource_scope import (
    AgentScopeError,
    resolve_request_id,
)
from app.modules.agentscope.infrastructure.runtime.http_client import (
    HttpAgentScopeRuntimeClient,
    HttpGatewayModelClient,
)
from app.platform.web_api import (
    UserDirectoryDep,
    WorkspaceContext,
    require_workspace_write,
    workspace_actor_has_module_access,
)


@lru_cache
def _default_runtime_client() -> HttpAgentScopeRuntimeClient:
    return HttpAgentScopeRuntimeClient()


@lru_cache
def _default_gateway_client() -> HttpGatewayModelClient:
    return HttpGatewayModelClient()


def get_runtime_port() -> AgentRuntimePort:
    """DI provider for AgentRuntimePort (overridable in tests)."""
    return _default_runtime_client()


def get_gateway_model_client() -> GatewayModelClient:
    """DI provider for GatewayModelClient (overridable in tests)."""
    return _default_gateway_client()


RuntimePortDep = Annotated[AgentRuntimePort, Depends(get_runtime_port)]
GatewayModelClientDep = Annotated[
    GatewayModelClient, Depends(get_gateway_model_client)
]


def get_request_id(request: Request, response: Response) -> str:
    """Extract or generate X-Request-ID and echo it on the HTTP response."""
    request_id = resolve_request_id(request.headers.get("x-request-id"))
    response.headers["X-Request-ID"] = request_id
    return request_id


RequestIdDep = Annotated[str, Depends(get_request_id)]


def check_workspace_configure(
    session: Session,
    workspace: WorkspaceContext,
) -> tuple[bool, bool]:
    """Return (has_configure, is_workspace_writable) for UI action flags."""
    is_writable = (
        workspace.workspace_status == "active"
        and workspace.workspace_role != "viewer"
    )
    if not is_writable:
        return False, False
    has_configure = workspace_actor_has_module_access(
        session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        user_id=workspace.user_id,
        module_code="agentscope",
        permission_code="agent:configure",
        write=True,
    )
    return has_configure, is_writable


def enforce_write_permission(
    session: Session,
    workspace: WorkspaceContext,
    *,
    permission_code: str,
    request_id: str,
) -> None:
    """Verify active workspace write access and explicit module write permission."""
    try:
        require_workspace_write(workspace)
    except HTTPException as exc:
        headers = dict(exc.headers) if exc.headers else {}
        headers["X-Request-ID"] = request_id
        raise HTTPException(
            status_code=exc.status_code, detail=exc.detail, headers=headers
        ) from None

    allowed = workspace_actor_has_module_access(
        session,
        tenant_id=workspace.tenant_id,
        workspace_id=workspace.workspace_id,
        user_id=workspace.user_id,
        module_code="agentscope",
        permission_code=permission_code,
        write=True,
    )
    if not allowed:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "AGENTSCOPE_FORBIDDEN",
                "message": f"缺少 {permission_code} 权限或当前工作空间角色禁止写入",
                "details": {"request_id": request_id},
            },
            headers={"X-Request-ID": request_id},
        )


def resolve_actor_display_name(
    user_directory: UserDirectoryDep,
    workspace: WorkspaceContext,
) -> str:
    """Look up current actor display name safely via platform public UserDirectory."""
    try:
        users = user_directory.get_users([workspace.user_id])
    except Exception:
        return ""
    if not users:
        return ""
    user = users[0]
    return (user.full_name or user.email or "").strip()[:120]


def raise_domain_http_error(exc: AgentScopeError, *, request_id: str) -> Never:
    """Convert domain exceptions into structured Synapse error responses."""
    details = dict(exc.details)
    details.setdefault("request_id", request_id)
    raise HTTPException(
        status_code=exc.status_code,
        detail={
            "code": exc.code,
            "message": exc.message,
            "details": details,
        },
        headers={"X-Request-ID": request_id},
    ) from exc
