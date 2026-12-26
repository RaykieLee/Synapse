from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response

from app.core.config import settings
from app.modules.gateway.application import admin_service
from app.modules.gateway.application.schemas import (
    AlertConfigOut,
    AlertConfigUpdate,
    AlertLogOut,
    ApiKeyCreate,
    ApiKeyCreatedOut,
    ApiKeyOut,
    ApiKeyUpdate,
    ExecutionTokenIssueOut,
    ExecutionTokenIssueRequest,
    OverviewStatsOut,
    PlaygroundChatRequest,
    ProviderCreate,
    ProviderKeyCreate,
    ProviderKeyOut,
    ProviderKeyUpdate,
    ProviderModelDiscoverOut,
    ProviderModelDiscoverRequest,
    ProviderOut,
    ProviderUpdate,
    RedactionConfigOut,
    RedactionConfigUpdate,
    RedactionRuleCreate,
    RedactionRuleOut,
    RedactionRuleUpdate,
    RedactionTestRequest,
    RedactionTestResponse,
    RouteGroupCreate,
    RouteGroupOut,
    RouteGroupUpdate,
    TraceSpanIngestRequest,
    TraceSpanIngestResponse,
    UsageContextOut,
    UsageRequestsPageOut,
    UsageTracesOut,
    VendorCatalogOut,
)
from app.modules.gateway.domain.crypto import hash_api_key
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.domain.execution_token import (
    ExecutionTokenError,
    issue_execution_token,
)
from app.modules.gateway.infrastructure.database import gateway_tenant_session
from app.modules.gateway.infrastructure.models import ApiKey
from app.modules.gateway.interfaces.internal_auth import (
    InternalGatewayContext,
    require_internal_gateway_context,
)

router = APIRouter(prefix="/internal/admin", tags=["gateway-internal-admin"])


def _raise_http(exc: GatewayHttpError) -> None:
    detail: Any = (
        {"code": exc.error_type.upper(), "message": exc.message}
        if exc.error_type
        else exc.message
    )
    raise HTTPException(status_code=exc.status_code, detail=detail) from exc


@router.get("/overview", response_model=OverviewStatsOut)
def internal_overview(
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> OverviewStatsOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.get_overview(db, ctx.tenant_id)


@router.get("/vendor-catalog", response_model=VendorCatalogOut)
def internal_get_vendor_catalog(
    _ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> VendorCatalogOut:
    return admin_service.get_vendor_catalog()


@router.get("/providers", response_model=list[ProviderOut])
def internal_list_providers(
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> list[ProviderOut]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.list_providers(db, ctx.tenant_id)


@router.post("/providers", response_model=ProviderOut, status_code=201)
def internal_create_provider(
    body: ProviderCreate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ProviderOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.create_provider(db, ctx.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post("/providers/discover-models", response_model=ProviderModelDiscoverOut)
async def internal_discover_provider_models_draft(
    body: ProviderModelDiscoverRequest,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ProviderModelDiscoverOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return await admin_service.discover_models_for_draft(
                db, ctx.tenant_id, body
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put("/providers/{provider_id}", response_model=ProviderOut)
def internal_update_provider(
    provider_id: uuid.UUID,
    body: ProviderUpdate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ProviderOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.update_provider(db, ctx.tenant_id, provider_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete("/providers/{provider_id}")
def internal_delete_provider(
    provider_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, bool]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.delete_provider(db, ctx.tenant_id, provider_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post("/providers/{provider_id}/keys", response_model=ProviderKeyOut, status_code=201)
def internal_add_provider_key(
    provider_id: uuid.UUID,
    body: ProviderKeyCreate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ProviderKeyOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.add_provider_key(db, ctx.tenant_id, provider_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put("/providers/{provider_id}/keys/{key_id}", response_model=ProviderKeyOut)
def internal_update_provider_key(
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
    body: ProviderKeyUpdate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ProviderKeyOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.update_provider_key(
                db, ctx.tenant_id, provider_id, key_id, body
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete("/providers/{provider_id}/keys/{key_id}")
def internal_delete_provider_key(
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, bool]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.delete_provider_key(
                db, ctx.tenant_id, provider_id, key_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post("/providers/{provider_id}/balance")
async def internal_query_provider_balance(
    provider_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, Any]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return await admin_service.query_provider_balance(
                db, ctx.tenant_id, provider_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post("/providers/{provider_id}/keys/{key_id}/balance")
async def internal_query_single_key_balance(
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, Any]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return await admin_service.query_single_key_balance(
                db, ctx.tenant_id, provider_id, key_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post("/providers/{provider_id}/test")
async def internal_test_provider(
    provider_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, Any]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return await admin_service.test_provider(db, ctx.tenant_id, provider_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/providers/{provider_id}/models/discover",
    response_model=ProviderModelDiscoverOut,
)
async def internal_discover_provider_models(
    provider_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ProviderModelDiscoverOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return await admin_service.discover_models_for_provider(
                db, ctx.tenant_id, provider_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.get("/groups", response_model=list[RouteGroupOut])
def internal_list_groups(
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> list[RouteGroupOut]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.list_groups(db, ctx.tenant_id)


@router.post("/groups", response_model=RouteGroupOut, status_code=201)
def internal_create_group(
    body: RouteGroupCreate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> RouteGroupOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.create_group(db, ctx.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put("/groups/{group_id}", response_model=RouteGroupOut)
def internal_update_group(
    group_id: uuid.UUID,
    body: RouteGroupUpdate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> RouteGroupOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.update_group(db, ctx.tenant_id, group_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete("/groups/{group_id}")
def internal_delete_group(
    group_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, bool]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.delete_group(db, ctx.tenant_id, group_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.get("/keys", response_model=list[ApiKeyOut])
def internal_list_keys(
    workspace_id: uuid.UUID | None = None,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> list[ApiKeyOut]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.list_api_keys(
            db, ctx.tenant_id, workspace_id=workspace_id
        )


@router.post("/keys", response_model=ApiKeyCreatedOut, status_code=201)
def internal_create_key(
    body: ApiKeyCreate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ApiKeyCreatedOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.create_api_key(
            db, ctx.tenant_id, body, actor_user_id=ctx.actor_user_id
        )


@router.put("/keys/{key_id}", response_model=ApiKeyOut)
def internal_update_key(
    key_id: uuid.UUID,
    body: ApiKeyUpdate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ApiKeyOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.update_api_key(db, ctx.tenant_id, key_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete("/keys/{key_id}")
def internal_delete_key(
    key_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, bool]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.delete_api_key(db, ctx.tenant_id, key_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.get("/masking/config", response_model=RedactionConfigOut)
def internal_get_masking_config(
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> RedactionConfigOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.get_masking_config(db, ctx.tenant_id)


@router.put("/masking/config", response_model=RedactionConfigOut)
def internal_update_masking_config(
    body: RedactionConfigUpdate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> RedactionConfigOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.update_masking_config(db, ctx.tenant_id, body)


@router.post("/masking/cache/clear")
def internal_clear_masking_cache(
    _ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, bool]:
    return admin_service.clear_masking_cache()


@router.get("/masking/rules", response_model=list[RedactionRuleOut])
def internal_list_masking_rules(
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> list[RedactionRuleOut]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.list_masking_rules(db, ctx.tenant_id)


@router.post("/masking/rules", response_model=RedactionRuleOut, status_code=201)
def internal_create_masking_rule(
    body: RedactionRuleCreate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> RedactionRuleOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.create_masking_rule(db, ctx.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put("/masking/rules/{rule_id}", response_model=RedactionRuleOut)
def internal_update_masking_rule(
    rule_id: uuid.UUID,
    body: RedactionRuleUpdate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> RedactionRuleOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.update_masking_rule(db, ctx.tenant_id, rule_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete("/masking/rules/{rule_id}")
def internal_delete_masking_rule(
    rule_id: uuid.UUID,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, bool]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return admin_service.delete_masking_rule(db, ctx.tenant_id, rule_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post("/masking/test", response_model=RedactionTestResponse)
def internal_test_masking(
    body: RedactionTestRequest,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> RedactionTestResponse:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.test_masking(db, ctx.tenant_id, body)


@router.get("/usage/requests", response_model=UsageRequestsPageOut)
def internal_list_usage_requests(
    period: str = "7d",
    status: str = "all",
    provider: str = "",
    model: str = "",
    api_key: str = "",
    agent: str = "",
    session_id: str = "",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
    page: int = 1,
    page_size: int = 25,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> UsageRequestsPageOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.list_usage_requests(
            db,
            ctx.tenant_id,
            period=period,
            status=status,
            provider=provider,
            model=model,
            api_key=api_key,
            agent=agent,
            session_id=session_id,
            workspace_id=workspace_id,
            search=search,
            page=page,
            page_size=page_size,
        )


@router.get("/usage/requests/export")
def internal_export_usage_requests(
    period: str = "7d",
    status: str = "all",
    provider: str = "",
    model: str = "",
    api_key: str = "",
    agent: str = "",
    session_id: str = "",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> Response:
    with gateway_tenant_session(ctx.tenant_id) as db:
        filename, content = admin_service.export_usage_requests_csv(
            db,
            ctx.tenant_id,
            period=period,
            status=status,
            provider=provider,
            model=model,
            api_key=api_key,
            agent=agent,
            session_id=session_id,
            workspace_id=workspace_id,
            search=search,
        )
        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )


@router.get("/usage/context", response_model=UsageContextOut)
def internal_get_usage_context(
    period: str = "7d",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> UsageContextOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.get_usage_context(
            db,
            ctx.tenant_id,
            period=period,
            workspace_id=workspace_id,
            search=search,
        )


@router.get("/usage/traces", response_model=UsageTracesOut)
def internal_list_usage_traces(
    period: str = "7d",
    session_id: str = "",
    agent: str = "",
    status: str = "all",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
    limit: int = 50,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> UsageTracesOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.list_usage_traces(
            db,
            ctx.tenant_id,
            period=period,
            session_id=session_id,
            agent=agent,
            status=status,
            workspace_id=workspace_id,
            search=search,
            limit=limit,
        )


@router.post("/traces/spans", response_model=TraceSpanIngestResponse)
def internal_ingest_trace_spans(
    body: TraceSpanIngestRequest,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> TraceSpanIngestResponse:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            ingested = admin_service.ingest_trace_spans(
                db,
                ctx.tenant_id,
                body,
                workspace_id=ctx.workspace_id,
            )
        except GatewayHttpError as exc:
            _raise_http(exc)
        return TraceSpanIngestResponse(ingested=ingested)


@router.post("/playground/chat")
async def internal_playground_chat(
    body: PlaygroundChatRequest,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, Any]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        try:
            return await admin_service.playground_chat(db, ctx.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.get("/alerts/config", response_model=AlertConfigOut)
def internal_get_alert_config(
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> AlertConfigOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.get_alert_config(
            db, ctx.tenant_id, include_mail_accounts=False
        )


@router.put("/alerts/config", response_model=AlertConfigOut)
def internal_update_alert_config(
    body: AlertConfigUpdate,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> AlertConfigOut:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.update_alert_config(
            db, ctx.tenant_id, body, include_mail_accounts=False
        )


@router.post("/alerts/test")
async def internal_test_alert(
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> dict[str, object]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return await admin_service.send_test_alert(db, ctx.tenant_id)


@router.get("/alerts/logs", response_model=list[AlertLogOut])
def internal_list_alert_logs(
    limit: int = 50,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> list[AlertLogOut]:
    with gateway_tenant_session(ctx.tenant_id) as db:
        return admin_service.list_alert_logs(db, ctx.tenant_id, limit=limit)


@router.post("/execution-tokens", response_model=ExecutionTokenIssueOut)
def internal_issue_execution_token(
    body: ExecutionTokenIssueRequest,
    ctx: InternalGatewayContext = Depends(require_internal_gateway_context),
) -> ExecutionTokenIssueOut:
    if ctx.workspace_id is None or ctx.actor_user_id is None:
        raise HTTPException(
            status_code=400,
            detail="Missing X-Workspace-ID or X-Actor-User-ID header",
        )
    cleaned_key = (body.api_key or "").strip()
    if body.use_workspace_route and not cleaned_key:
        with gateway_tenant_session(ctx.tenant_id) as db:
            api_key = admin_service.ensure_workspace_route_api_key(
                db,
                ctx.tenant_id,
                ctx.workspace_id,
                actor_user_id=ctx.actor_user_id,
            )
            key_id = api_key.id
            key_hash = api_key.key_hash
    else:
        if not cleaned_key:
            raise HTTPException(
                status_code=400,
                detail="Either api_key or use_workspace_route=true is required",
            )
        key_hash = hash_api_key(cleaned_key)
        with gateway_tenant_session(ctx.tenant_id) as db:
            api_key = (
                db.query(ApiKey)
                .filter(
                    ApiKey.tenant_id == ctx.tenant_id,
                    ApiKey.key_hash == key_hash,
                    ApiKey.enabled.is_(True),
                )
                .first()
            )
            if api_key is None:
                raise HTTPException(status_code=401, detail="Invalid or disabled API key")
            if api_key.workspace_id not in (None, ctx.workspace_id):
                raise HTTPException(
                    status_code=403,
                    detail="API key is not valid for this workspace",
                )
            key_id = api_key.id

    try:
        token, expires_at = issue_execution_token(
            secret=settings.GATEWAY_INTERNAL_SECRET,
            tenant_id=ctx.tenant_id,
            workspace_id=ctx.workspace_id,
            key_id=key_id,
            key_hash=key_hash,
            actor_user_id=ctx.actor_user_id,
            ttl_seconds=body.ttl_seconds,
        )
    except ExecutionTokenError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    return ExecutionTokenIssueOut(
        execution_token=token,
        key_id=key_id,
        expires_at=expires_at,
        ttl_seconds=body.ttl_seconds,
    )
