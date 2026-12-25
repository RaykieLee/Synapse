"""Workspace tool risk policy and audit log routes (/api/v1/ai/tool-*)."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, Query, Response

from app.modules.agentscope.application.tool_policy_service import ToolPolicyService
from app.modules.agentscope.domain.resource_scope import AgentScopeError
from app.modules.agentscope.routes.dependencies import (
    RequestIdDep,
    enforce_write_permission,
    raise_domain_http_error,
)
from app.modules.agentscope.routes.schemas import (
    ToolAuditListResponse,
    ToolAuditPublic,
    ToolPolicyListResponse,
    ToolPolicyPublic,
    ToolPolicyUpsertRequest,
)
from app.platform.web_api import (
    CurrentWorkspace,
    SessionDep,
    require_module_access,
)

router = APIRouter(
    prefix="/ai",
    tags=["agentscope"],
    dependencies=[Depends(require_module_access("agentscope", "agent:read"))],
)


@router.get("/tool-policies", response_model=ToolPolicyListResponse)
def list_tool_policies(
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ToolPolicyListResponse:
    service = ToolPolicyService()
    try:
        items, default_high_risk = service.list_policies(session, workspace=workspace)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ToolPolicyListResponse(
        items=[
            ToolPolicyPublic.model_validate(item, from_attributes=True)
            for item in items
        ],
        default_high_risk_tools=default_high_risk,
    )


@router.put("/tool-policies", response_model=ToolPolicyPublic)
def upsert_tool_policy(
    body: ToolPolicyUpsertRequest,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> ToolPolicyPublic:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = ToolPolicyService()
    try:
        view = service.upsert_policy(
            session,
            workspace=workspace,
            tool_name=body.tool_name,
            action=body.action,
            note=body.note,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ToolPolicyPublic.model_validate(view, from_attributes=True)


@router.delete("/tool-policies/{tool_name:path}", status_code=204)
def delete_tool_policy(
    tool_name: str,
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
) -> Response:
    enforce_write_permission(
        session,
        workspace,
        permission_code="agent:configure",
        request_id=request_id,
    )
    service = ToolPolicyService()
    try:
        service.delete_policy(session, workspace=workspace, tool_name=tool_name)
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return Response(status_code=204)


@router.get("/tool-audits", response_model=ToolAuditListResponse)
def list_tool_audits(
    workspace: CurrentWorkspace,
    session: SessionDep,
    request_id: RequestIdDep,
    tool_name: str | None = Query(default=None, max_length=160),
    decision: str | None = Query(default=None, max_length=32),
    audit_request_id: str | None = Query(
        default=None, alias="request_id", max_length=128
    ),
    from_dt: datetime | None = Query(default=None),
    to_dt: datetime | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
) -> ToolAuditListResponse:
    service = ToolPolicyService()
    try:
        items, total, resolved_page, resolved_page_size = service.list_audits(
            session,
            workspace=workspace,
            tool_name=tool_name,
            decision=decision,
            request_id=audit_request_id,
            from_dt=from_dt,
            to_dt=to_dt,
            page=page,
            page_size=page_size,
        )
    except AgentScopeError as exc:
        raise_domain_http_error(exc, request_id=request_id)
    return ToolAuditListResponse(
        items=[
            ToolAuditPublic.model_validate(item, from_attributes=True) for item in items
        ],
        total=total,
        page=resolved_page,
        page_size=resolved_page_size,
    )
