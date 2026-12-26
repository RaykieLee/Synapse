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
    OverviewStatsOut,
    PlatformMailAccountSummary,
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
    UsageContextOut,
    UsageRequestsPageOut,
    UsageTracesOut,
    VendorCatalogOut,
)
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.infrastructure.database import gateway_tenant_session
from app.modules.gateway.interfaces import proxy_client
from app.platform.web_api import (
    CurrentPrincipal,
    CurrentTenant,
    TenantMailService,
    TenantMailServiceDep,
    WorkspaceDirectory,
    WorkspaceDirectoryDep,
    require_module_access,
)

router = APIRouter(prefix="/gateway", tags=["gateway"])


def _is_proxy_mode() -> bool:
    return settings.GATEWAY_MODE == "proxy"


def _raise_http(exc: GatewayHttpError) -> None:
    detail: Any = (
        {"code": exc.error_type.upper(), "message": exc.message}
        if exc.error_type
        else exc.message
    )
    raise HTTPException(status_code=exc.status_code, detail=detail) from exc


def _verify_workspace_in_tenant(
    workspaces: WorkspaceDirectory,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID | None,
) -> None:
    if workspace_id is None:
        return
    if not workspaces.exists_in_tenant(tenant_id=tenant_id, workspace_id=workspace_id):
        raise HTTPException(
            status_code=404, detail="Target workspace not found in current tenant"
        )


def _list_tenant_mail_account_summaries(
    mail_service: TenantMailService, tenant_id: uuid.UUID
) -> list[PlatformMailAccountSummary]:
    accounts = mail_service.list_active_accounts(tenant_id=tenant_id)
    return [
        PlatformMailAccountSummary(
            id=acc.id,
            code=acc.code,
            name=acc.name,
            email=acc.email,
            host=acc.host,
            port=acc.port,
            is_default=acc.is_default,
        )
        for acc in accounts
    ]


# --- Overview ---


@router.get(
    "/overview",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:list"))],
    response_model=OverviewStatsOut,
)
async def get_gateway_overview(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        data = await proxy_client.forward_json(
            "GET",
            "/overview",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
        data["gateway_mode"] = settings.GATEWAY_MODE
        data["gateway_data_plane_url"] = (settings.GATEWAY_PUBLIC_URL or settings.GATEWAY_BASE_URL).rstrip("/") + "/v1"
        return data
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.get_overview(db, current_tenant.tenant_id)


# --- Vendor Catalog ---


@router.get(
    "/vendor-catalog",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:list"))],
    response_model=VendorCatalogOut,
)
async def get_gateway_vendor_catalog(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/vendor-catalog",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    return admin_service.get_vendor_catalog()


# --- Providers & Multi-Key Pool ---


@router.get(
    "/providers",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:list"))],
    response_model=list[ProviderOut],
)
async def list_gateway_providers(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/providers",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.list_providers(db, current_tenant.tenant_id)


@router.post(
    "/providers",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
    response_model=ProviderOut,
    status_code=201,
)
async def create_gateway_provider(
    body: ProviderCreate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/providers",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.create_provider(db, current_tenant.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/providers/discover-models",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
    response_model=ProviderModelDiscoverOut,
)
async def discover_gateway_provider_models_draft(
    body: ProviderModelDiscoverRequest,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/providers/discover-models",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return await admin_service.discover_models_for_draft(
                db, current_tenant.tenant_id, body
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put(
    "/providers/{provider_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
    response_model=ProviderOut,
)
async def update_gateway_provider(
    provider_id: uuid.UUID,
    body: ProviderUpdate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "PUT",
            f"/providers/{provider_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json", exclude_unset=True),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.update_provider(
                db, current_tenant.tenant_id, provider_id, body
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete(
    "/providers/{provider_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
)
async def delete_gateway_provider(
    provider_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "DELETE",
            f"/providers/{provider_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.delete_provider(db, current_tenant.tenant_id, provider_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/providers/{provider_id}/keys",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
    response_model=ProviderKeyOut,
    status_code=201,
)
async def add_gateway_provider_key(
    provider_id: uuid.UUID,
    body: ProviderKeyCreate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            f"/providers/{provider_id}/keys",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.add_provider_key(
                db, current_tenant.tenant_id, provider_id, body
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put(
    "/providers/{provider_id}/keys/{key_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
    response_model=ProviderKeyOut,
)
async def update_gateway_provider_key(
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
    body: ProviderKeyUpdate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "PUT",
            f"/providers/{provider_id}/keys/{key_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json", exclude_unset=True),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.update_provider_key(
                db, current_tenant.tenant_id, provider_id, key_id, body
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete(
    "/providers/{provider_id}/keys/{key_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
)
async def delete_gateway_provider_key(
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "DELETE",
            f"/providers/{provider_id}/keys/{key_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.delete_provider_key(
                db, current_tenant.tenant_id, provider_id, key_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/providers/{provider_id}/balance",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:list"))],
)
async def query_gateway_provider_balance(
    provider_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            f"/providers/{provider_id}/balance",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return await admin_service.query_provider_balance(
                db, current_tenant.tenant_id, provider_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/providers/{provider_id}/keys/{key_id}/balance",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:list"))],
)
async def query_gateway_provider_key_balance(
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            f"/providers/{provider_id}/keys/{key_id}/balance",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return await admin_service.query_single_key_balance(
                db, current_tenant.tenant_id, provider_id, key_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/providers/{provider_id}/test",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:list"))],
)
async def test_gateway_provider(
    provider_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            f"/providers/{provider_id}/test",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return await admin_service.test_provider(
                db, current_tenant.tenant_id, provider_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/providers/{provider_id}/models/discover",
    dependencies=[Depends(require_module_access("gateway", "gateway:provider:manage"))],
    response_model=ProviderModelDiscoverOut,
)
async def discover_gateway_provider_models(
    provider_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            f"/providers/{provider_id}/models/discover",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return await admin_service.discover_models_for_provider(
                db, current_tenant.tenant_id, provider_id
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


# --- Route Groups ---


@router.get(
    "/groups",
    dependencies=[Depends(require_module_access("gateway", "gateway:group:list"))],
    response_model=list[RouteGroupOut],
)
async def list_gateway_groups(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/groups",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.list_groups(db, current_tenant.tenant_id)


@router.post(
    "/groups",
    dependencies=[Depends(require_module_access("gateway", "gateway:group:manage"))],
    response_model=RouteGroupOut,
    status_code=201,
)
async def create_gateway_group(
    body: RouteGroupCreate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/groups",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.create_group(db, current_tenant.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put(
    "/groups/{group_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:group:manage"))],
    response_model=RouteGroupOut,
)
async def update_gateway_group(
    group_id: uuid.UUID,
    body: RouteGroupUpdate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "PUT",
            f"/groups/{group_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json", exclude_unset=True),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.update_group(db, current_tenant.tenant_id, group_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete(
    "/groups/{group_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:group:manage"))],
)
async def delete_gateway_group(
    group_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "DELETE",
            f"/groups/{group_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.delete_group(db, current_tenant.tenant_id, group_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


# --- API Keys ---


@router.get(
    "/keys",
    dependencies=[Depends(require_module_access("gateway", "gateway:key:list"))],
    response_model=list[ApiKeyOut],
)
async def list_gateway_keys(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
    workspace_id: uuid.UUID | None = None,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/keys",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            params={"workspace_id": workspace_id},
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.list_api_keys(
            db, current_tenant.tenant_id, workspace_id=workspace_id
        )


@router.post(
    "/keys",
    dependencies=[Depends(require_module_access("gateway", "gateway:key:manage"))],
    response_model=ApiKeyCreatedOut,
    status_code=201,
)
async def create_gateway_key(
    body: ApiKeyCreate,
    workspaces: WorkspaceDirectoryDep,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    _verify_workspace_in_tenant(workspaces, current_tenant.tenant_id, body.workspace_id)
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/keys",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            workspace_id=body.workspace_id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.create_api_key(
            db, current_tenant.tenant_id, body, actor_user_id=current_principal.id
        )


@router.put(
    "/keys/{key_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:key:manage"))],
    response_model=ApiKeyOut,
)
async def update_gateway_key(
    key_id: uuid.UUID,
    body: ApiKeyUpdate,
    workspaces: WorkspaceDirectoryDep,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if body.workspace_id is not None and not body.clear_workspace:
        _verify_workspace_in_tenant(
            workspaces, current_tenant.tenant_id, body.workspace_id
        )
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "PUT",
            f"/keys/{key_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json", exclude_unset=True),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.update_api_key(db, current_tenant.tenant_id, key_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete(
    "/keys/{key_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:key:manage"))],
)
async def delete_gateway_key(
    key_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "DELETE",
            f"/keys/{key_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.delete_api_key(db, current_tenant.tenant_id, key_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


# --- Privacy Masking ---


@router.get(
    "/masking/config",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:list"))],
    response_model=RedactionConfigOut,
)
async def get_gateway_masking_config(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/masking/config",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.get_masking_config(db, current_tenant.tenant_id)


@router.put(
    "/masking/config",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:manage"))],
    response_model=RedactionConfigOut,
)
async def update_gateway_masking_config(
    body: RedactionConfigUpdate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "PUT",
            "/masking/config",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json", exclude_unset=True),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.update_masking_config(db, current_tenant.tenant_id, body)


@router.post(
    "/masking/cache/clear",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:manage"))],
)
async def clear_gateway_masking_cache(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/masking/cache/clear",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    return admin_service.clear_masking_cache()


@router.get(
    "/masking/rules",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:list"))],
    response_model=list[RedactionRuleOut],
)
async def list_gateway_masking_rules(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/masking/rules",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.list_masking_rules(db, current_tenant.tenant_id)


@router.post(
    "/masking/rules",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:manage"))],
    response_model=RedactionRuleOut,
    status_code=201,
)
async def create_gateway_masking_rule(
    body: RedactionRuleCreate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/masking/rules",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.create_masking_rule(db, current_tenant.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.put(
    "/masking/rules/{rule_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:manage"))],
    response_model=RedactionRuleOut,
)
async def update_gateway_masking_rule(
    rule_id: uuid.UUID,
    body: RedactionRuleUpdate,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "PUT",
            f"/masking/rules/{rule_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json", exclude_unset=True),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.update_masking_rule(
                db, current_tenant.tenant_id, rule_id, body
            )
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.delete(
    "/masking/rules/{rule_id}",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:manage"))],
)
async def delete_gateway_masking_rule(
    rule_id: uuid.UUID,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "DELETE",
            f"/masking/rules/{rule_id}",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return admin_service.delete_masking_rule(db, current_tenant.tenant_id, rule_id)
        except GatewayHttpError as exc:
            _raise_http(exc)


@router.post(
    "/masking/test",
    dependencies=[Depends(require_module_access("gateway", "gateway:masking:list"))],
    response_model=RedactionTestResponse,
)
async def test_gateway_masking(
    body: RedactionTestRequest,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/masking/test",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.test_masking(db, current_tenant.tenant_id, body)


# --- Usage & Context Analytics ---


@router.get(
    "/usage/requests",
    dependencies=[Depends(require_module_access("gateway", "gateway:usage:list"))],
    response_model=UsageRequestsPageOut,
)
async def list_gateway_usage_requests(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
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
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/usage/requests",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            params={
                "period": period,
                "status": status,
                "provider": provider,
                "model": model,
                "api_key": api_key,
                "agent": agent,
                "session_id": session_id,
                "workspace_id": workspace_id,
                "search": search,
                "page": page,
                "page_size": page_size,
            },
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.list_usage_requests(
            db,
            current_tenant.tenant_id,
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


@router.get(
    "/usage/requests/export",
    dependencies=[Depends(require_module_access("gateway", "gateway:usage:list"))],
)
async def export_gateway_usage_requests(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
    period: str = "7d",
    status: str = "all",
    provider: str = "",
    model: str = "",
    api_key: str = "",
    agent: str = "",
    session_id: str = "",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
) -> Response:
    if _is_proxy_mode():
        return await proxy_client.forward_raw_response(
            "GET",
            "/usage/requests/export",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            params={
                "period": period,
                "status": status,
                "provider": provider,
                "model": model,
                "api_key": api_key,
                "agent": agent,
                "session_id": session_id,
                "workspace_id": workspace_id,
                "search": search,
            },
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        filename, content = admin_service.export_usage_requests_csv(
            db,
            current_tenant.tenant_id,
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


@router.get(
    "/usage/context",
    dependencies=[Depends(require_module_access("gateway", "gateway:usage:list"))],
    response_model=UsageContextOut,
)
async def get_gateway_usage_context(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
    period: str = "7d",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/usage/context",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            params={
                "period": period,
                "workspace_id": workspace_id,
                "search": search,
            },
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.get_usage_context(
            db,
            current_tenant.tenant_id,
            period=period,
            workspace_id=workspace_id,
            search=search,
        )


@router.get(
    "/usage/traces",
    dependencies=[Depends(require_module_access("gateway", "gateway:usage:list"))],
    response_model=UsageTracesOut,
)
async def list_gateway_usage_traces(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
    period: str = "7d",
    session_id: str = "",
    agent: str = "",
    status: str = "all",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
    limit: int = 50,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/usage/traces",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            params={
                "period": period,
                "session_id": session_id,
                "agent": agent,
                "status": status,
                "workspace_id": workspace_id,
                "search": search,
                "limit": limit,
            },
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.list_usage_traces(
            db,
            current_tenant.tenant_id,
            period=period,
            session_id=session_id,
            agent=agent,
            status=status,
            workspace_id=workspace_id,
            search=search,
            limit=limit,
        )


# --- Interactive Playground ---


@router.post(
    "/playground/chat",
    dependencies=[Depends(require_module_access("gateway", "gateway:playground:use"))],
)
async def gateway_playground_chat(
    body: PlaygroundChatRequest,
    workspaces: WorkspaceDirectoryDep,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    _verify_workspace_in_tenant(workspaces, current_tenant.tenant_id, body.workspace_id)
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/playground/chat",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            workspace_id=body.workspace_id,
            json_body=body.model_dump(mode="json"),
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        try:
            return await admin_service.playground_chat(db, current_tenant.tenant_id, body)
        except GatewayHttpError as exc:
            _raise_http(exc)


# --- Alerts (reusing Synapse Platform MailAccount) ---


@router.get(
    "/alerts/config",
    dependencies=[Depends(require_module_access("gateway", "gateway:alert:list"))],
    response_model=AlertConfigOut,
)
async def get_gateway_alert_config(
    mail_service: TenantMailServiceDep,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    accounts = _list_tenant_mail_account_summaries(
        mail_service, current_tenant.tenant_id
    )
    if _is_proxy_mode():
        data = await proxy_client.forward_json(
            "GET",
            "/alerts/config",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
        data["available_mail_accounts"] = [a.model_dump(mode="json") for a in accounts]
        return data
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        cfg = admin_service.get_alert_config(
            db, current_tenant.tenant_id, include_mail_accounts=False
        )
        cfg.available_mail_accounts = accounts
        return cfg


@router.put(
    "/alerts/config",
    dependencies=[Depends(require_module_access("gateway", "gateway:alert:manage"))],
    response_model=AlertConfigOut,
)
async def update_gateway_alert_config(
    body: AlertConfigUpdate,
    mail_service: TenantMailServiceDep,
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if body.mail_account_id is not None and not body.clear_mail_account:
        if not mail_service.has_active_account(
            tenant_id=current_tenant.tenant_id,
            account_id=body.mail_account_id,
        ):
            raise HTTPException(
                status_code=404,
                detail="Selected Synapse MailAccount not found or inactive",
            )
    accounts = _list_tenant_mail_account_summaries(
        mail_service, current_tenant.tenant_id
    )
    if _is_proxy_mode():
        data = await proxy_client.forward_json(
            "PUT",
            "/alerts/config",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            json_body=body.model_dump(mode="json", exclude_unset=True),
        )
        data["available_mail_accounts"] = [a.model_dump(mode="json") for a in accounts]
        return data
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        cfg = admin_service.update_alert_config(
            db, current_tenant.tenant_id, body, include_mail_accounts=False
        )
        cfg.available_mail_accounts = accounts
        return cfg


@router.post(
    "/alerts/test",
    dependencies=[Depends(require_module_access("gateway", "gateway:alert:manage"))],
)
async def test_gateway_alert(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "POST",
            "/alerts/test",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return await admin_service.send_test_alert(db, current_tenant.tenant_id)


@router.get(
    "/alerts/logs",
    dependencies=[Depends(require_module_access("gateway", "gateway:alert:list"))],
    response_model=list[AlertLogOut],
)
async def list_gateway_alert_logs(
    current_tenant: CurrentTenant,
    current_principal: CurrentPrincipal,
    limit: int = 50,
) -> Any:
    if _is_proxy_mode():
        return await proxy_client.forward_json(
            "GET",
            "/alerts/logs",
            tenant_id=current_tenant.tenant_id,
            actor_user_id=current_principal.id,
            params={"limit": limit},
        )
    with gateway_tenant_session(current_tenant.tenant_id) as db:
        return admin_service.list_alert_logs(db, current_tenant.tenant_id, limit=limit)
