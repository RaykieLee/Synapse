from __future__ import annotations

import csv
import io
import re
import time
import uuid
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import desc, func
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.modules.gateway.application.alert_service import alert_service
from app.modules.gateway.application.routing_service import (
    RouteCandidate,
    build_redaction_engine,
    call_upstream_non_stream,
    execute_non_stream_chat,
)
from app.modules.gateway.application.schemas import (
    AgentEvaluationOut,
    AgentScoreDimensionOut,
    AgentTagOut,
    AlertConfigOut,
    AlertConfigUpdate,
    AlertLogOut,
    ApiKeyCreate,
    ApiKeyCreatedOut,
    ApiKeyOut,
    ApiKeyUpdate,
    ContextSessionOut,
    ContextTurnPointOut,
    GatewayRequestOut,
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
    ProviderRequestHeader,
    ProviderUpdate,
    RedactionConfigOut,
    RedactionConfigUpdate,
    RedactionMatchOut,
    RedactionRuleCreate,
    RedactionRuleOut,
    RedactionRuleUpdate,
    RedactionTestRequest,
    RedactionTestResponse,
    RouteGroupCreate,
    RouteGroupMemberOut,
    RouteGroupOut,
    RouteGroupUpdate,
    UsageContextOut,
    UsageFilterOptionsOut,
    UsageRequestsPageOut,
    UsageRequestsSummaryOut,
    UsageSeriesPointOut,
    VendorCatalogOut,
)
from app.modules.gateway.domain.agent_evaluator import (
    EvalRequestRecord,
    evaluate_agents,
)
from app.modules.gateway.domain.balance import probe_provider_key_balance
from app.modules.gateway.domain.context_analyzer import (
    compute_health,
    effective_prompt_tokens,
    estimate_headroom_turns,
    lookup_context_window,
)
from app.modules.gateway.domain.crypto import (
    decrypt_secret,
    encrypt_secret,
    generate_api_key,
    hash_api_key,
    mask_secret,
)
from app.modules.gateway.domain.errors import GatewayHttpError
from app.modules.gateway.domain.model_catalog import (
    build_vendor_catalog,
    discover_upstream_models,
)
from app.modules.gateway.domain.redaction import (
    RedactionEngine,
    compute_rules_version,
    redaction_scan_cache,
)
from app.modules.gateway.domain.request_headers import (
    decode_request_headers,
    encrypt_request_headers,
    mask_request_headers,
    merge_request_headers_for_update,
    normalize_request_headers,
    request_headers_dict,
)
from app.modules.gateway.infrastructure.alert_dispatcher import (
    list_tenant_mail_accounts_sync,
)
from app.modules.gateway.infrastructure.database import commit_and_rebind
from app.modules.gateway.infrastructure.models import (
    AlertConfig,
    AlertLog,
    ApiKey,
    GatewayRequest,
    Provider,
    ProviderKey,
    RedactionConfig,
    RedactionRule,
    RouteGroup,
    RouteGroupMember,
)
from app.modules.gateway.infrastructure.redis_store import gateway_runtime_state
from app.modules.gateway.infrastructure.seed import ensure_tenant_gateway_defaults


def _key_to_out(k: ProviderKey) -> ProviderKeyOut:
    is_low = (
        k.low_balance_threshold is not None
        and k.last_balance_numeric is not None
        and k.last_balance_numeric <= k.low_balance_threshold
    )
    request_headers = [
        ProviderRequestHeader(name=name, value=value)
        for name, value in mask_request_headers(
            decode_request_headers(k.request_headers_encrypted)
        )
    ]
    balance_request_headers = [
        ProviderRequestHeader(name=name, value=value)
        for name, value in mask_request_headers(
            decode_request_headers(k.balance_request_headers_encrypted)
        )
    ]
    balance_method = (
        k.balance_method if k.balance_method in ("GET", "POST") else "GET"
    )
    return ProviderKeyOut(
        id=k.id,
        provider_id=k.provider_id,
        label=k.label,
        api_key_masked=k.api_key_masked,
        request_headers=request_headers,
        balance_request_headers=balance_request_headers,
        balance_url=k.balance_url or "",
        balance_path=k.balance_path or "",
        balance_method=balance_method,
        balance_token_masked=k.balance_token_masked or "",
        has_balance_token=bool(k.balance_token_encrypted),
        low_balance_threshold=k.low_balance_threshold,
        enabled=k.enabled,
        position=k.position,
        weight=k.weight,
        request_count=k.request_count,
        last_balance=k.last_balance,
        last_balance_numeric=k.last_balance_numeric,
        last_balance_detail=k.last_balance_detail,
        last_balance_error=k.last_balance_error,
        last_balance_at=k.last_balance_at,
        is_low_balance=is_low,
        in_cooldown=gateway_runtime_state.key_has_cooldown(str(k.provider_id), str(k.id)),
        created_at=k.created_at,
    )


def _provider_to_out(p: Provider) -> ProviderOut:
    keys_sorted = sorted(p.keys or [], key=lambda k: (k.position, str(k.id)))
    has_key = bool(p.api_key_encrypted) or any(
        bool(k.api_key_encrypted) for k in keys_sorted
    )
    masked = p.api_key_masked or (
        keys_sorted[0].api_key_masked if keys_sorted else ""
    )
    return ProviderOut(
        id=p.id,
        name=p.name,
        slug=p.slug,
        vendor=p.vendor or "",
        protocol=p.protocol,
        base_url=p.base_url,
        api_key_masked=masked,
        has_api_key=has_key,
        key_routing=p.key_routing or "order",
        sink_on_429=bool(p.sink_on_429),
        keys=[_key_to_out(k) for k in keys_sorted],
        models=list(p.models or []),
        enabled=p.enabled,
        timeout_seconds=p.timeout_seconds,
        extra_config=dict(p.extra_config or {}),
        in_cooldown=gateway_runtime_state.provider_has_cooldown(str(p.id)),
        created_at=p.created_at,
        updated_at=p.updated_at,
    )


def _group_to_out(g: RouteGroup) -> RouteGroupOut:
    members_out = [
        RouteGroupMemberOut(
            id=m.id,
            provider_id=m.provider_id,
            provider_slug=m.provider.slug if m.provider else "",
            provider_name=m.provider.name if m.provider else "",
            model_id=m.model_id,
            weight=m.weight,
            position=m.position,
            enabled=m.enabled,
        )
        for m in sorted(g.members, key=lambda x: x.position)
    ]
    return RouteGroupOut(
        id=g.id,
        name=g.name,
        slug=g.slug,
        description=g.description,
        strategy=g.strategy,
        enabled=g.enabled,
        semantic_pii_enabled=bool(g.semantic_pii_enabled),
        members=members_out,
        created_at=g.created_at,
        updated_at=g.updated_at,
    )


def _normalize_incoming_headers(
    headers: list[ProviderRequestHeader],
) -> list[tuple[str, str]]:
    try:
        return normalize_request_headers([(h.name, h.value) for h in headers])
    except ValueError as exc:
        raise GatewayHttpError(422, str(exc), "invalid_request") from exc


def _normalized_key_config(
    *,
    request_headers: list[ProviderRequestHeader],
    balance_request_headers: list[ProviderRequestHeader],
    balance_url: str,
    balance_path: str,
    balance_method: str,
    balance_token: str,
    low_balance_threshold: float | None,
) -> dict[str, Any]:
    normalized_headers = _normalize_incoming_headers(request_headers)
    normalized_balance_headers = _normalize_incoming_headers(
        balance_request_headers
    )
    token = balance_token.strip()
    return {
        "request_headers_encrypted": encrypt_request_headers(normalized_headers),
        "balance_request_headers_encrypted": encrypt_request_headers(
            normalized_balance_headers
        ),
        "balance_url": balance_url.strip(),
        "balance_path": balance_path.strip(),
        "balance_method": balance_method,
        "balance_token_encrypted": encrypt_secret(token) if token else "",
        "balance_token_masked": mask_secret(token) if token else "",
        "low_balance_threshold": low_balance_threshold,
    }


# --- Overview ---


def get_overview(db: Session, tenant_id: uuid.UUID) -> OverviewStatsOut:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=True)
    providers_total = (
        db.query(func.count(Provider.id))
        .filter(Provider.tenant_id == tenant_id)
        .scalar()
        or 0
    )
    providers_enabled = (
        db.query(func.count(Provider.id))
        .filter(Provider.tenant_id == tenant_id, Provider.enabled.is_(True))
        .scalar()
        or 0
    )
    groups_total = (
        db.query(func.count(RouteGroup.id))
        .filter(RouteGroup.tenant_id == tenant_id)
        .scalar()
        or 0
    )
    keys_total = (
        db.query(func.count(ApiKey.id))
        .filter(ApiKey.tenant_id == tenant_id)
        .scalar()
        or 0
    )
    keys_enabled = (
        db.query(func.count(ApiKey.id))
        .filter(ApiKey.tenant_id == tenant_id, ApiKey.enabled.is_(True))
        .scalar()
        or 0
    )
    req_total = (
        db.query(func.count(GatewayRequest.id))
        .filter(GatewayRequest.tenant_id == tenant_id)
        .scalar()
        or 0
    )
    req_ok = (
        db.query(func.count(GatewayRequest.id))
        .filter(
            GatewayRequest.tenant_id == tenant_id,
            GatewayRequest.status == "succeeded",
        )
        .scalar()
        or 0
    )
    req_fail = (
        db.query(func.count(GatewayRequest.id))
        .filter(
            GatewayRequest.tenant_id == tenant_id,
            GatewayRequest.status != "succeeded",
        )
        .scalar()
        or 0
    )
    total_tokens = (
        db.query(func.coalesce(func.sum(GatewayRequest.total_tokens), 0))
        .filter(GatewayRequest.tenant_id == tenant_id)
        .scalar()
        or 0
    )
    total_redactions = (
        db.query(func.coalesce(func.sum(GatewayRequest.redaction_count), 0))
        .filter(GatewayRequest.tenant_id == tenant_id)
        .scalar()
        or 0
    )
    avg_lat = (
        db.query(func.coalesce(func.avg(GatewayRequest.latency_ms), 0))
        .filter(GatewayRequest.tenant_id == tenant_id)
        .scalar()
        or 0
    )
    rcfg = (
        db.query(RedactionConfig)
        .filter(RedactionConfig.tenant_id == tenant_id)
        .first()
    )
    return OverviewStatsOut(
        providers_total=int(providers_total),
        providers_enabled=int(providers_enabled),
        groups_total=int(groups_total),
        keys_total=int(keys_total),
        keys_enabled=int(keys_enabled),
        requests_total=int(req_total),
        requests_succeeded=int(req_ok),
        requests_failed=int(req_fail),
        total_tokens=int(total_tokens),
        total_redactions=int(total_redactions),
        avg_latency_ms=int(avg_lat),
        masking_enabled=bool(rcfg.enabled) if rcfg else False,
        gateway_mode=settings.GATEWAY_MODE,
        gateway_data_plane_url=settings.GATEWAY_BASE_URL.rstrip("/") + "/v1",
    )


# --- Providers & Keys ---


def list_providers(db: Session, tenant_id: uuid.UUID) -> list[ProviderOut]:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=True)
    rows = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id)
        .order_by(Provider.created_at.asc())
        .all()
    )
    return [_provider_to_out(p) for p in rows]


def create_provider(
    db: Session, tenant_id: uuid.UUID, body: ProviderCreate
) -> ProviderOut:
    existing = (
        db.query(Provider)
        .filter(Provider.tenant_id == tenant_id, Provider.slug == body.slug)
        .first()
    )
    if existing:
        raise GatewayHttpError(
            409, f"Provider slug '{body.slug}' already exists", "conflict"
        )

    cleaned_keys = [k for k in body.keys if k.api_key.strip()]
    first_raw = cleaned_keys[0].api_key.strip() if cleaned_keys else body.api_key.strip()

    p = Provider(
        tenant_id=tenant_id,
        name=body.name.strip(),
        slug=body.slug.strip(),
        vendor=body.vendor.strip(),
        protocol=body.protocol,
        base_url=body.base_url.strip(),
        api_key_encrypted=encrypt_secret(first_raw) if first_raw else "",
        api_key_masked=mask_secret(first_raw) if first_raw else "",
        key_routing=body.key_routing,
        sink_on_429=body.sink_on_429,
        models=[m.strip() for m in body.models if m.strip()],
        enabled=body.enabled,
        timeout_seconds=body.timeout_seconds,
        extra_config=body.extra_config,
    )
    db.add(p)
    db.flush()

    if cleaned_keys:
        for idx, k in enumerate(cleaned_keys):
            raw = k.api_key.strip()
            db.add(
                ProviderKey(
                    tenant_id=tenant_id,
                    provider_id=p.id,
                    label=k.label.strip() or f"Key #{idx + 1}",
                    api_key_encrypted=encrypt_secret(raw),
                    api_key_masked=mask_secret(raw),
                    enabled=k.enabled,
                    position=idx,
                    weight=k.weight,
                    **_normalized_key_config(
                        request_headers=k.request_headers,
                        balance_request_headers=k.balance_request_headers,
                        balance_url=k.balance_url,
                        balance_path=k.balance_path,
                        balance_method=k.balance_method,
                        balance_token=k.balance_token,
                        low_balance_threshold=k.low_balance_threshold,
                    ),
                )
            )
    elif first_raw:
        db.add(
            ProviderKey(
                tenant_id=tenant_id,
                provider_id=p.id,
                label="Primary Key",
                api_key_encrypted=encrypt_secret(first_raw),
                api_key_masked=mask_secret(first_raw),
                enabled=True,
                position=0,
                weight=1,
            )
        )

    commit_and_rebind(db, tenant_id)
    p_loaded = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == p.id)
        .one()
    )
    return _provider_to_out(p_loaded)


def update_provider(
    db: Session,
    tenant_id: uuid.UUID,
    provider_id: uuid.UUID,
    body: ProviderUpdate,
) -> ProviderOut:
    p = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .first()
    )
    if not p:
        raise GatewayHttpError(404, "Provider not found", "not_found")
    if body.name is not None:
        p.name = body.name.strip()
    if body.vendor is not None:
        p.vendor = body.vendor.strip()
    if body.protocol is not None:
        p.protocol = body.protocol
    if body.base_url is not None:
        p.base_url = body.base_url.strip()
    if body.api_key is not None and body.api_key.strip():
        raw = body.api_key.strip()
        p.api_key_encrypted = encrypt_secret(raw)
        p.api_key_masked = mask_secret(raw)
        if not p.keys:
            db.add(
                ProviderKey(
                    tenant_id=tenant_id,
                    provider_id=p.id,
                    label="Primary Key",
                    api_key_encrypted=p.api_key_encrypted,
                    api_key_masked=p.api_key_masked,
                    enabled=True,
                    position=0,
                    weight=1,
                )
            )
    if body.key_routing is not None:
        p.key_routing = body.key_routing
    if body.sink_on_429 is not None:
        p.sink_on_429 = body.sink_on_429
    if body.models is not None:
        p.models = [m.strip() for m in body.models if m.strip()]
    if body.enabled is not None:
        p.enabled = body.enabled
    if body.timeout_seconds is not None:
        p.timeout_seconds = body.timeout_seconds
    if body.extra_config is not None:
        p.extra_config = body.extra_config
    commit_and_rebind(db, tenant_id)
    p_loaded = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .one()
    )
    return _provider_to_out(p_loaded)


def delete_provider(
    db: Session, tenant_id: uuid.UUID, provider_id: uuid.UUID
) -> dict[str, bool]:
    p = (
        db.query(Provider)
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .first()
    )
    if not p:
        raise GatewayHttpError(404, "Provider not found", "not_found")
    db.delete(p)
    commit_and_rebind(db, tenant_id)
    return {"deleted": True}


def add_provider_key(
    db: Session,
    tenant_id: uuid.UUID,
    provider_id: uuid.UUID,
    body: ProviderKeyCreate,
) -> ProviderKeyOut:
    p = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .first()
    )
    if not p:
        raise GatewayHttpError(404, "Provider not found", "not_found")
    raw = body.api_key.strip()
    next_pos = max((k.position for k in p.keys), default=-1) + 1
    k = ProviderKey(
        tenant_id=tenant_id,
        provider_id=p.id,
        label=body.label.strip() or f"Key #{next_pos + 1}",
        api_key_encrypted=encrypt_secret(raw),
        api_key_masked=mask_secret(raw),
        enabled=body.enabled,
        position=next_pos,
        weight=body.weight,
        **_normalized_key_config(
            request_headers=body.request_headers,
            balance_request_headers=body.balance_request_headers,
            balance_url=body.balance_url,
            balance_path=body.balance_path,
            balance_method=body.balance_method,
            balance_token=body.balance_token,
            low_balance_threshold=body.low_balance_threshold,
        ),
    )
    db.add(k)
    if not p.api_key_encrypted:
        p.api_key_encrypted = k.api_key_encrypted
        p.api_key_masked = k.api_key_masked
    commit_and_rebind(db, tenant_id)
    return _key_to_out(k)


def update_provider_key(
    db: Session,
    tenant_id: uuid.UUID,
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
    body: ProviderKeyUpdate,
) -> ProviderKeyOut:
    k = (
        db.query(ProviderKey)
        .filter(
            ProviderKey.tenant_id == tenant_id,
            ProviderKey.provider_id == provider_id,
            ProviderKey.id == key_id,
        )
        .first()
    )
    if not k:
        raise GatewayHttpError(404, "Provider key not found", "not_found")
    if body.label is not None:
        k.label = body.label.strip()
    if body.api_key is not None and body.api_key.strip():
        raw = body.api_key.strip()
        k.api_key_encrypted = encrypt_secret(raw)
        k.api_key_masked = mask_secret(raw)
    if body.enabled is not None:
        k.enabled = body.enabled
    if body.weight is not None:
        k.weight = body.weight
    if body.position is not None:
        k.position = body.position
    if body.request_headers is not None:
        incoming_headers = _normalize_incoming_headers(body.request_headers)
        merged_headers = merge_request_headers_for_update(
            decode_request_headers(k.request_headers_encrypted),
            incoming_headers,
        )
        k.request_headers_encrypted = encrypt_request_headers(merged_headers)
    if body.balance_request_headers is not None:
        incoming_balance_headers = _normalize_incoming_headers(
            body.balance_request_headers
        )
        merged_balance_headers = merge_request_headers_for_update(
            decode_request_headers(k.balance_request_headers_encrypted),
            incoming_balance_headers,
        )
        k.balance_request_headers_encrypted = encrypt_request_headers(
            merged_balance_headers
        )
    if body.balance_url is not None:
        k.balance_url = body.balance_url.strip()
    if body.balance_path is not None:
        k.balance_path = body.balance_path.strip()
    if body.balance_method is not None:
        k.balance_method = body.balance_method
    if body.balance_token is not None:
        token = body.balance_token.strip()
        if token:
            k.balance_token_encrypted = encrypt_secret(token)
            k.balance_token_masked = mask_secret(token)
        else:
            k.balance_token_encrypted = ""
            k.balance_token_masked = ""
    if "low_balance_threshold" in body.model_fields_set:
        k.low_balance_threshold = body.low_balance_threshold
    commit_and_rebind(db, tenant_id)
    return _key_to_out(k)


def delete_provider_key(
    db: Session,
    tenant_id: uuid.UUID,
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
) -> dict[str, bool]:
    k = (
        db.query(ProviderKey)
        .filter(
            ProviderKey.tenant_id == tenant_id,
            ProviderKey.provider_id == provider_id,
            ProviderKey.id == key_id,
        )
        .first()
    )
    if not k:
        raise GatewayHttpError(404, "Provider key not found", "not_found")
    db.delete(k)
    commit_and_rebind(db, tenant_id)
    return {"deleted": True}


async def _query_and_persist_key_balance(
    tenant_id: uuid.UUID, p: Provider, k: ProviderKey
) -> dict[str, Any]:
    res = await probe_provider_key_balance(
        balance_url=k.balance_url,
        balance_path=k.balance_path,
        balance_method=k.balance_method,
        balance_token_encrypted=k.balance_token_encrypted,
        balance_request_headers=request_headers_dict(
            k.balance_request_headers_encrypted
        ),
        protocol=p.protocol,
        base_url=p.base_url,
        vendor=p.vendor,
        extra_config=p.extra_config or {},
        api_key_encrypted=k.api_key_encrypted,
        key_position=k.position,
    )
    k.last_balance_at = datetime.now(UTC)
    if res.ok:
        k.last_balance = res.balance
        k.last_balance_numeric = res.numeric
        k.last_balance_detail = res.detail
        k.last_balance_error = None
        if (
            k.low_balance_threshold is not None
            and res.numeric is not None
            and res.numeric <= k.low_balance_threshold
        ):
            res.low_balance_triggered = True
            alert_service.emit_low_balance(
                tenant_id=tenant_id,
                provider_name=p.name,
                provider_slug=p.slug,
                key_label=k.label,
                key_masked=k.api_key_masked,
                balance_display=res.balance or f"{res.numeric:.2f}",
                balance_numeric=res.numeric,
                threshold=k.low_balance_threshold,
            )
    else:
        k.last_balance_error = res.error

    return {
        "key_id": str(k.id),
        "label": k.label,
        "api_key_masked": k.api_key_masked,
        "ok": res.ok,
        "balance": res.balance,
        "numeric": res.numeric,
        "detail": res.detail,
        "error": res.error,
        "low_balance_triggered": res.low_balance_triggered,
    }


async def query_provider_balance(
    db: Session, tenant_id: uuid.UUID, provider_id: uuid.UUID
) -> dict[str, Any]:
    p = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .first()
    )
    if not p:
        raise GatewayHttpError(404, "Provider not found", "not_found")
    results = []
    for k in sorted(p.keys or [], key=lambda x: (x.position, str(x.id))):
        results.append(await _query_and_persist_key_balance(tenant_id, p, k))
    commit_and_rebind(db, tenant_id)
    return {
        "provider_id": str(p.id),
        "results": results,
        "provider": _provider_to_out(p).model_dump(mode="json"),
    }


async def query_single_key_balance(
    db: Session,
    tenant_id: uuid.UUID,
    provider_id: uuid.UUID,
    key_id: uuid.UUID,
) -> dict[str, Any]:
    p = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .first()
    )
    if not p:
        raise GatewayHttpError(404, "Provider not found", "not_found")
    k = next((item for item in p.keys if item.id == key_id), None)
    if not k:
        raise GatewayHttpError(404, "Provider key not found", "not_found")
    item_res = await _query_and_persist_key_balance(tenant_id, p, k)
    commit_and_rebind(db, tenant_id)
    return {
        **item_res,
        "key": _key_to_out(k).model_dump(mode="json"),
    }


async def test_provider(
    db: Session, tenant_id: uuid.UUID, provider_id: uuid.UUID
) -> dict[str, Any]:
    p = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .first()
    )
    if not p:
        raise GatewayHttpError(404, "Provider not found", "not_found")
    model_id = p.models[0] if p.models else "gpt-4o-mini"
    enabled_keys = [
        k
        for k in sorted(p.keys or [], key=lambda x: (x.position, str(x.id)))
        if k.enabled
    ]
    key_enc = enabled_keys[0].api_key_encrypted if enabled_keys else p.api_key_encrypted
    selected_key = enabled_keys[0] if enabled_keys else None
    cand = RouteCandidate(
        provider_id=p.id,
        provider_slug=p.slug,
        provider_name=p.name,
        protocol=p.protocol,
        base_url=p.base_url,
        api_key_encrypted=key_enc,
        timeout_seconds=min(15.0, p.timeout_seconds),
        extra_config=p.extra_config or {},
        request_headers=(
            request_headers_dict(selected_key.request_headers_encrypted)
            if selected_key
            else {}
        ),
        model_id=model_id,
        vendor=p.vendor or "",
    )
    started = time.perf_counter()
    try:
        resp = await call_upstream_non_stream(
            cand,
            {
                "model": model_id,
                "messages": [{"role": "user", "content": "Reply with OK"}],
                "max_tokens": 16,
            },
        )
        ms = int((time.perf_counter() - started) * 1000)
        gateway_runtime_state.clear_provider_cooldown(str(p.id))
        content = ""
        if resp.get("choices"):
            content = (resp["choices"][0].get("message") or {}).get("content") or ""
        return {
            "ok": True,
            "latency_ms": ms,
            "model": model_id,
            "preview": content[:160],
        }
    except Exception as exc:
        ms = int((time.perf_counter() - started) * 1000)
        return {
            "ok": False,
            "latency_ms": ms,
            "model": model_id,
            "error": str(exc)[:300],
        }


def get_vendor_catalog() -> VendorCatalogOut:
    return VendorCatalogOut.model_validate(build_vendor_catalog())


def _select_provider_discovery_key(
    p: Provider,
) -> tuple[str, str, dict[str, str]]:
    """Return (decrypted_api_key, masked_api_key, request_headers) for the chosen key."""
    enabled_keys = [
        k
        for k in sorted(p.keys or [], key=lambda x: (x.position, str(x.id)))
        if k.enabled and k.api_key_encrypted
    ]
    chosen_enc = ""
    chosen_masked = ""
    chosen_key: ProviderKey | None = None
    if enabled_keys:
        healthy = [
            k
            for k in enabled_keys
            if not gateway_runtime_state.key_has_cooldown(str(p.id), str(k.id))
        ]
        chosen = healthy[0] if healthy else enabled_keys[0]
        chosen_key = chosen
        chosen_enc = chosen.api_key_encrypted
        chosen_masked = chosen.api_key_masked or ""
    elif p.api_key_encrypted:
        chosen_enc = p.api_key_encrypted
        chosen_masked = p.api_key_masked or ""

    if not chosen_enc:
        return "", "", {}
    decrypted = decrypt_secret(chosen_enc).strip()
    if not decrypted:
        return "", "", {}
    request_headers = (
        request_headers_dict(chosen_key.request_headers_encrypted)
        if chosen_key is not None
        else {}
    )
    return decrypted, chosen_masked or mask_secret(decrypted), request_headers


async def discover_models_for_draft(
    db: Session,
    tenant_id: uuid.UUID,
    body: ProviderModelDiscoverRequest,
) -> ProviderModelDiscoverOut:
    draft_key = (body.api_key or "").strip()
    api_key = ""
    credential_source = "none"
    credential_masked = ""
    stored_headers: dict[str, str] = {}
    stored_api_key = ""
    stored_masked = ""
    stored_provider: Provider | None = None

    if body.provider_id is not None:
        stored_provider = (
            db.query(Provider)
            .options(selectinload(Provider.keys))
            .filter(Provider.tenant_id == tenant_id, Provider.id == body.provider_id)
            .first()
        )
        if not stored_provider:
            raise GatewayHttpError(404, "Provider not found", "not_found")
        stored_api_key, stored_masked, stored_headers = (
            _select_provider_discovery_key(stored_provider)
        )

    if draft_key:
        api_key = draft_key
        credential_source = "draft_key"
        credential_masked = ""
    elif stored_provider is not None and stored_api_key:
        api_key = stored_api_key
        if api_key:
            credential_source = "stored_key"
            credential_masked = stored_masked

    if body.request_headers is not None:
        incoming_headers = _normalize_incoming_headers(body.request_headers)
        request_headers = dict(
            merge_request_headers_for_update(
                stored_headers.items(), incoming_headers
            )
        )
    else:
        request_headers = dict(stored_headers)

    if db.in_transaction():
        db.rollback()

    payload = await discover_upstream_models(
        protocol=body.protocol,
        vendor=body.vendor,
        base_url=body.base_url,
        api_key=api_key,
        request_headers=request_headers,
        credential_source=credential_source,
        credential_masked=credential_masked,
        timeout_seconds=body.timeout_seconds,
        allow_private=settings.GATEWAY_ALLOW_PRIVATE_UPSTREAM_DISCOVERY,
    )
    return ProviderModelDiscoverOut.model_validate(payload)


async def discover_models_for_provider(
    db: Session,
    tenant_id: uuid.UUID,
    provider_id: uuid.UUID,
) -> ProviderModelDiscoverOut:
    p = (
        db.query(Provider)
        .options(selectinload(Provider.keys))
        .filter(Provider.tenant_id == tenant_id, Provider.id == provider_id)
        .first()
    )
    if not p:
        raise GatewayHttpError(404, "Provider not found", "not_found")

    protocol = p.protocol
    vendor = p.vendor or ""
    base_url = p.base_url or ""
    timeout_seconds = min(15.0, max(2.0, float(p.timeout_seconds or 10.0)))
    api_key, masked, request_headers = _select_provider_discovery_key(p)
    credential_source = "stored_key" if api_key else "none"
    credential_masked = masked if api_key else ""

    if db.in_transaction():
        db.rollback()

    payload = await discover_upstream_models(
        protocol=protocol,
        vendor=vendor,
        base_url=base_url,
        api_key=api_key,
        request_headers=request_headers,
        credential_source=credential_source,
        credential_masked=credential_masked,
        timeout_seconds=timeout_seconds,
        allow_private=settings.GATEWAY_ALLOW_PRIVATE_UPSTREAM_DISCOVERY,
    )
    return ProviderModelDiscoverOut.model_validate(payload)


# --- Route Groups ---


def list_groups(db: Session, tenant_id: uuid.UUID) -> list[RouteGroupOut]:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=True)
    groups = (
        db.query(RouteGroup)
        .options(selectinload(RouteGroup.members).selectinload(RouteGroupMember.provider))
        .filter(RouteGroup.tenant_id == tenant_id)
        .order_by(RouteGroup.created_at.asc())
        .all()
    )
    return [_group_to_out(g) for g in groups]


def create_group(
    db: Session, tenant_id: uuid.UUID, body: RouteGroupCreate
) -> RouteGroupOut:
    existing = (
        db.query(RouteGroup)
        .filter(RouteGroup.tenant_id == tenant_id, RouteGroup.slug == body.slug)
        .first()
    )
    if existing:
        raise GatewayHttpError(
            409, f"Route group slug '{body.slug}' already exists", "conflict"
        )
    g = RouteGroup(
        tenant_id=tenant_id,
        name=body.name.strip(),
        slug=body.slug.strip(),
        description=body.description.strip(),
        strategy=body.strategy,
        enabled=body.enabled,
        semantic_pii_enabled=body.semantic_pii_enabled,
    )
    db.add(g)
    db.flush()
    for idx, m in enumerate(body.members):
        prov = (
            db.query(Provider)
            .filter(Provider.tenant_id == tenant_id, Provider.id == m.provider_id)
            .first()
        )
        if prov is None:
            raise GatewayHttpError(
                404, f"Provider '{m.provider_id}' not found", "not_found"
            )
        db.add(
            RouteGroupMember(
                tenant_id=tenant_id,
                group_id=g.id,
                provider_id=m.provider_id,
                model_id=m.model_id.strip(),
                weight=m.weight,
                position=m.position if m.position else idx,
                enabled=m.enabled,
            )
        )
    commit_and_rebind(db, tenant_id)
    loaded = (
        db.query(RouteGroup)
        .options(selectinload(RouteGroup.members).selectinload(RouteGroupMember.provider))
        .filter(RouteGroup.tenant_id == tenant_id, RouteGroup.id == g.id)
        .one()
    )
    return _group_to_out(loaded)


def update_group(
    db: Session,
    tenant_id: uuid.UUID,
    group_id: uuid.UUID,
    body: RouteGroupUpdate,
) -> RouteGroupOut:
    g = (
        db.query(RouteGroup)
        .options(selectinload(RouteGroup.members).selectinload(RouteGroupMember.provider))
        .filter(RouteGroup.tenant_id == tenant_id, RouteGroup.id == group_id)
        .first()
    )
    if not g:
        raise GatewayHttpError(404, "Route group not found", "not_found")
    if body.name is not None:
        g.name = body.name.strip()
    if body.description is not None:
        g.description = body.description.strip()
    if body.strategy is not None:
        g.strategy = body.strategy
    if body.enabled is not None:
        g.enabled = body.enabled
    if body.semantic_pii_enabled is not None:
        g.semantic_pii_enabled = body.semantic_pii_enabled
    if body.members is not None:
        for existing_m in list(g.members):
            db.delete(existing_m)
        db.flush()
        for idx, m in enumerate(body.members):
            prov = (
                db.query(Provider)
                .filter(Provider.tenant_id == tenant_id, Provider.id == m.provider_id)
                .first()
            )
            if prov is None:
                raise GatewayHttpError(
                    404, f"Provider '{m.provider_id}' not found", "not_found"
                )
            db.add(
                RouteGroupMember(
                    tenant_id=tenant_id,
                    group_id=g.id,
                    provider_id=m.provider_id,
                    model_id=m.model_id.strip(),
                    weight=m.weight,
                    position=idx,
                    enabled=m.enabled,
                )
            )
    commit_and_rebind(db, tenant_id)
    loaded = (
        db.query(RouteGroup)
        .options(selectinload(RouteGroup.members).selectinload(RouteGroupMember.provider))
        .filter(RouteGroup.tenant_id == tenant_id, RouteGroup.id == group_id)
        .one()
    )
    return _group_to_out(loaded)


def delete_group(
    db: Session, tenant_id: uuid.UUID, group_id: uuid.UUID
) -> dict[str, bool]:
    g = (
        db.query(RouteGroup)
        .filter(RouteGroup.tenant_id == tenant_id, RouteGroup.id == group_id)
        .first()
    )
    if not g:
        raise GatewayHttpError(404, "Route group not found", "not_found")
    db.delete(g)
    commit_and_rebind(db, tenant_id)
    return {"deleted": True}


# --- API Keys ---


WORKSPACE_ROUTE_KEY_PREFIX = "syn-ws-rt"


def ensure_workspace_route_api_key(
    db: Session,
    tenant_id: uuid.UUID,
    workspace_id: uuid.UUID,
    *,
    actor_user_id: uuid.UUID | None = None,
) -> ApiKey:
    """Lazily provision a system-managed Gateway API key for workspace route-group calls."""
    key_hash = hash_api_key(f"synapse-ws-route:{tenant_id}:{workspace_id}")
    existing = (
        db.query(ApiKey)
        .filter(
            ApiKey.tenant_id == tenant_id,
            ApiKey.key_hash == key_hash,
        )
        .first()
    )
    if existing is not None:
        if not existing.enabled or existing.workspace_id != workspace_id or existing.allowed_groups:
            existing.enabled = True
            existing.workspace_id = workspace_id
            existing.allowed_groups = []
            commit_and_rebind(db, tenant_id)
        return existing

    managed = ApiKey(
        tenant_id=tenant_id,
        workspace_id=workspace_id,
        created_by=actor_user_id,
        name=f"Workspace Route ({str(workspace_id)[:8]})",
        key_prefix=WORKSPACE_ROUTE_KEY_PREFIX,
        key_hash=key_hash,
        enabled=True,
        allowed_groups=[],
        rate_limit_rpm=600,
        semantic_pii_enabled=False,
    )
    db.add(managed)
    commit_and_rebind(db, tenant_id)
    return managed


def list_api_keys(
    db: Session, tenant_id: uuid.UUID, *, workspace_id: uuid.UUID | None = None
) -> list[ApiKeyOut]:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=True)
    q = db.query(ApiKey).filter(
        ApiKey.tenant_id == tenant_id,
        ApiKey.key_prefix != WORKSPACE_ROUTE_KEY_PREFIX,
    )
    if workspace_id is not None:
        q = q.filter(ApiKey.workspace_id == workspace_id)
    rows = q.order_by(ApiKey.created_at.desc()).all()
    return [ApiKeyOut.model_validate(r) for r in rows]


def create_api_key(
    db: Session,
    tenant_id: uuid.UUID,
    body: ApiKeyCreate,
    *,
    actor_user_id: uuid.UUID | None = None,
) -> ApiKeyCreatedOut:
    raw_key, prefix, key_hash = generate_api_key()
    k = ApiKey(
        tenant_id=tenant_id,
        workspace_id=body.workspace_id,
        created_by=actor_user_id,
        name=body.name.strip(),
        key_prefix=prefix,
        key_hash=key_hash,
        enabled=body.enabled,
        allowed_groups=[g.strip() for g in body.allowed_groups if g.strip()],
        rate_limit_rpm=body.rate_limit_rpm,
        semantic_pii_enabled=body.semantic_pii_enabled,
    )
    db.add(k)
    commit_and_rebind(db, tenant_id)
    return ApiKeyCreatedOut(
        **ApiKeyOut.model_validate(k).model_dump(),
        raw_key=raw_key,
    )


def update_api_key(
    db: Session,
    tenant_id: uuid.UUID,
    key_id: uuid.UUID,
    body: ApiKeyUpdate,
) -> ApiKeyOut:
    k = (
        db.query(ApiKey)
        .filter(ApiKey.tenant_id == tenant_id, ApiKey.id == key_id)
        .first()
    )
    if not k:
        raise GatewayHttpError(404, "API key not found", "not_found")
    if body.name is not None:
        k.name = body.name.strip()
    if body.clear_workspace:
        k.workspace_id = None
    elif body.workspace_id is not None:
        k.workspace_id = body.workspace_id
    if body.allowed_groups is not None:
        k.allowed_groups = [g.strip() for g in body.allowed_groups if g.strip()]
    if body.rate_limit_rpm is not None:
        k.rate_limit_rpm = body.rate_limit_rpm
    if body.enabled is not None:
        k.enabled = body.enabled
    if body.semantic_pii_enabled is not None:
        k.semantic_pii_enabled = body.semantic_pii_enabled
    commit_and_rebind(db, tenant_id)
    return ApiKeyOut.model_validate(k)


def delete_api_key(
    db: Session, tenant_id: uuid.UUID, key_id: uuid.UUID
) -> dict[str, bool]:
    k = (
        db.query(ApiKey)
        .filter(ApiKey.tenant_id == tenant_id, ApiKey.id == key_id)
        .first()
    )
    if not k:
        raise GatewayHttpError(404, "API key not found", "not_found")
    db.delete(k)
    commit_and_rebind(db, tenant_id)
    return {"deleted": True}


# --- Privacy Masking / Redaction ---


def _build_masking_config_out(db: Session, tenant_id: uuid.UUID) -> RedactionConfigOut:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
    cfg = (
        db.query(RedactionConfig)
        .filter(RedactionConfig.tenant_id == tenant_id)
        .first()
    )
    rules = (
        db.query(RedactionRule)
        .filter(
            RedactionRule.tenant_id == tenant_id,
            RedactionRule.enabled.is_(True),
        )
        .all()
    )
    rule_dicts = [
        {
            "name": r.name,
            "pattern": r.pattern,
            "placeholder_prefix": r.placeholder_prefix,
            "validator": r.validator or "",
            "enabled": r.enabled,
        }
        for r in rules
    ]
    cstats = redaction_scan_cache.stats()
    return RedactionConfigOut(
        enabled=bool(cfg.enabled) if cfg else False,
        fail_closed=bool(cfg.fail_closed) if cfg else True,
        ttl_seconds=cfg.ttl_seconds if cfg else 3600,
        semantic_pii_url=(cfg.semantic_pii_url or "") if cfg else "",
        active_mappings=gateway_runtime_state.active_count(f"t:{tenant_id}:"),
        cache_hits=cstats["hits"],
        cache_misses=cstats["misses"],
        cache_entries=cstats["entries"],
        rules_version=compute_rules_version(
            rule_dicts, (cfg.semantic_pii_url or "") if cfg else ""
        ),
    )


def get_masking_config(db: Session, tenant_id: uuid.UUID) -> RedactionConfigOut:
    return _build_masking_config_out(db, tenant_id)


def update_masking_config(
    db: Session, tenant_id: uuid.UUID, body: RedactionConfigUpdate
) -> RedactionConfigOut:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
    cfg = (
        db.query(RedactionConfig)
        .filter(RedactionConfig.tenant_id == tenant_id)
        .one()
    )
    if body.enabled is not None:
        cfg.enabled = body.enabled
    if body.fail_closed is not None:
        cfg.fail_closed = body.fail_closed
    if body.ttl_seconds is not None:
        cfg.ttl_seconds = body.ttl_seconds
    if body.semantic_pii_url is not None:
        cfg.semantic_pii_url = body.semantic_pii_url.strip()
    commit_and_rebind(db, tenant_id)
    return _build_masking_config_out(db, tenant_id)


def clear_masking_cache() -> dict[str, bool]:
    redaction_scan_cache.clear()
    return {"cleared": True}


def list_masking_rules(db: Session, tenant_id: uuid.UUID) -> list[RedactionRuleOut]:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
    rows = (
        db.query(RedactionRule)
        .filter(RedactionRule.tenant_id == tenant_id)
        .order_by(RedactionRule.is_builtin.desc(), RedactionRule.created_at.asc())
        .all()
    )
    return [RedactionRuleOut.model_validate(r) for r in rows]


def create_masking_rule(
    db: Session, tenant_id: uuid.UUID, body: RedactionRuleCreate
) -> RedactionRuleOut:
    try:
        re.compile(body.pattern)
    except re.error as exc:
        raise GatewayHttpError(400, f"Invalid regex pattern: {exc}", "validation_error") from exc
    rule = RedactionRule(
        tenant_id=tenant_id,
        name=body.name.strip(),
        category=body.category,
        pattern=body.pattern,
        placeholder_prefix=body.placeholder_prefix.upper().strip(),
        validator=body.validator.strip(),
        enabled=body.enabled,
        is_builtin=False,
        description=body.description.strip(),
    )
    db.add(rule)
    commit_and_rebind(db, tenant_id)
    return RedactionRuleOut.model_validate(rule)


def update_masking_rule(
    db: Session,
    tenant_id: uuid.UUID,
    rule_id: uuid.UUID,
    body: RedactionRuleUpdate,
) -> RedactionRuleOut:
    rule = (
        db.query(RedactionRule)
        .filter(RedactionRule.tenant_id == tenant_id, RedactionRule.id == rule_id)
        .first()
    )
    if not rule:
        raise GatewayHttpError(404, "Redaction rule not found", "not_found")
    if body.pattern is not None:
        try:
            re.compile(body.pattern)
        except re.error as exc:
            raise GatewayHttpError(
                400, f"Invalid regex pattern: {exc}", "validation_error"
            ) from exc
        rule.pattern = body.pattern
    if body.name is not None:
        rule.name = body.name.strip()
    if body.category is not None:
        rule.category = body.category
    if body.placeholder_prefix is not None:
        rule.placeholder_prefix = body.placeholder_prefix.upper().strip()
    if body.validator is not None:
        rule.validator = body.validator.strip()
    if body.enabled is not None:
        rule.enabled = body.enabled
    if body.description is not None:
        rule.description = body.description.strip()
    commit_and_rebind(db, tenant_id)
    return RedactionRuleOut.model_validate(rule)


def delete_masking_rule(
    db: Session, tenant_id: uuid.UUID, rule_id: uuid.UUID
) -> dict[str, bool]:
    rule = (
        db.query(RedactionRule)
        .filter(RedactionRule.tenant_id == tenant_id, RedactionRule.id == rule_id)
        .first()
    )
    if not rule:
        raise GatewayHttpError(404, "Redaction rule not found", "not_found")
    if rule.is_builtin:
        raise GatewayHttpError(
            400, "Built-in rules can be disabled but not deleted", "validation_error"
        )
    db.delete(rule)
    commit_and_rebind(db, tenant_id)
    return {"deleted": True}


def test_masking(
    db: Session, tenant_id: uuid.UUID, body: RedactionTestRequest
) -> RedactionTestResponse:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
    _, engine = build_redaction_engine(db, tenant_id)
    if engine is None:
        cfg = (
            db.query(RedactionConfig)
            .filter(RedactionConfig.tenant_id == tenant_id)
            .one()
        )
        rules = (
            db.query(RedactionRule)
            .filter(
                RedactionRule.tenant_id == tenant_id,
                RedactionRule.enabled.is_(True),
            )
            .all()
        )
        engine = RedactionEngine(
            rules=[
                {
                    "name": r.name,
                    "category": r.category,
                    "pattern": r.pattern,
                    "placeholder_prefix": r.placeholder_prefix,
                    "validator": r.validator or "",
                    "enabled": r.enabled,
                }
                for r in rules
            ],
            hmac_salt=cfg.hmac_salt,
            vault=gateway_runtime_state,
            ttl_seconds=cfg.ttl_seconds,
            fail_closed=cfg.fail_closed,
            semantic_pii_url=cfg.semantic_pii_url or "",
        )
    scope = f"t:{tenant_id}:sandbox:{body.session_id}"
    redacted, matches, cache_hit = engine.redact_text_with_meta(
        body.text, scope, use_semantic_pii=body.use_semantic_pii
    )
    restored = engine.unredact_text(redacted, scope)
    return RedactionTestResponse(
        original=body.text,
        redacted=redacted,
        restored=restored,
        redaction_count=len(matches),
        cache_hit=cache_hit,
        semantic_used=body.use_semantic_pii,
        matches=[
            RedactionMatchOut(
                rule_name=m.rule_name,
                category=m.category,
                placeholder=m.placeholder,
                original_preview=m.original_preview,
                layer=m.layer,
            )
            for m in matches
        ],
    )


# --- Usage & Context ---


def _period_cutoff(period: str) -> datetime | None:
    now = datetime.now(UTC)
    p = (period or "7d").lower()
    if p == "24h":
        return now - timedelta(hours=24)
    if p == "7d":
        return now - timedelta(days=7)
    if p == "30d":
        return now - timedelta(days=30)
    return None


def _filter_requests_rows(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    period: str = "7d",
    status: str = "all",
    provider: str = "",
    model: str = "",
    api_key: str = "",
    agent: str = "",
    session_id: str = "",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
) -> tuple[list[GatewayRequest], list[GatewayRequest]]:
    cutoff = _period_cutoff(period)
    q = (
        db.query(GatewayRequest)
        .options(selectinload(GatewayRequest.attempts))
        .filter(GatewayRequest.tenant_id == tenant_id)
    )
    if cutoff is not None:
        q = q.filter(GatewayRequest.created_at >= cutoff)
    if workspace_id is not None:
        q = q.filter(GatewayRequest.workspace_id == workspace_id)
    period_rows = q.order_by(desc(GatewayRequest.created_at)).limit(2000).all()

    st = (status or "all").lower()
    prov = (provider or "").strip().lower()
    mod = (model or "").strip().lower()
    key = (api_key or "").strip().lower()
    ag = (agent or "").strip().lower()
    sess = (session_id or "").strip().lower()
    kw = (search or "").strip().lower()

    filtered: list[GatewayRequest] = []
    for r in period_rows:
        if st == "succeeded" and r.status != "succeeded":
            continue
        if st == "failed" and r.status != "failed":
            continue
        if st == "blocked" and r.status != "blocked":
            continue
        if st == "retried" and len(r.attempts or []) <= 1:
            continue
        if prov and (r.final_provider_slug or "").lower() != prov:
            continue
        if (
            mod
            and mod not in (r.requested_model or "").lower()
            and mod not in (r.final_model or "").lower()
        ):
            continue
        if key and (r.api_key_name or "").lower() != key:
            continue
        if ag and (r.agent_name or r.api_key_name or "").lower() != ag:
            continue
        if sess and (r.session_id or "").lower() != sess:
            continue
        if kw:
            haystack = " ".join(
                [
                    r.id or "",
                    r.requested_model or "",
                    r.final_model or "",
                    r.final_provider_slug or "",
                    r.resolved_group or "",
                    r.api_key_name or "",
                    r.agent_name or "",
                    r.session_id or "",
                    r.error_message or "",
                ]
            ).lower()
            if kw not in haystack:
                continue
        filtered.append(r)
    return period_rows, filtered


def list_usage_requests(
    db: Session,
    tenant_id: uuid.UUID,
    *,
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
) -> UsageRequestsPageOut:
    period_rows, filtered = _filter_requests_rows(
        db,
        tenant_id,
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

    page = max(1, page)
    page_size = max(1, min(100, page_size))
    total = len(filtered)
    start = (page - 1) * page_size
    page_items = [
        GatewayRequestOut.model_validate(r) for r in filtered[start : start + page_size]
    ]

    succeeded = sum(1 for r in filtered if r.status == "succeeded")
    failed = sum(1 for r in filtered if r.status == "failed")
    blocked = sum(1 for r in filtered if r.status == "blocked")
    retried = sum(1 for r in filtered if len(r.attempts or []) > 1)
    prompt_tokens = sum(r.prompt_tokens or 0 for r in filtered)
    completion_tokens = sum(r.completion_tokens or 0 for r in filtered)
    total_tokens = sum(r.total_tokens or 0 for r in filtered)
    cache_read = sum(r.cache_read_tokens or 0 for r in filtered)
    cache_write = sum(r.cache_write_tokens or 0 for r in filtered)
    cache_denom = prompt_tokens + cache_read + cache_write
    cache_hit_rate = (
        round(cache_read / cache_denom, 4)
        if (cache_denom > 0 and (cache_read > 0 or cache_write > 0))
        else None
    )
    total_redactions = sum(r.redaction_count or 0 for r in filtered)
    avg_latency = (
        int(round(sum(r.latency_ms or 0 for r in filtered) / total))
        if total > 0
        else 0
    )
    ttfts = [r.ttft_ms for r in filtered if r.ttft_ms is not None]
    avg_ttft = int(round(sum(ttfts) / len(ttfts))) if ttfts else None
    tps_vals = [r.tps for r in filtered if r.tps is not None and r.tps > 0]
    avg_tps = round(sum(tps_vals) / len(tps_vals), 1) if tps_vals else None

    bucket_unit = "hour" if (period or "").lower() == "24h" else "day"
    buckets: dict[str, dict[str, int]] = defaultdict(
        lambda: {
            "requests": 0,
            "failed": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "cache_read_tokens": 0,
            "total_tokens": 0,
        }
    )
    for r in filtered:
        dt = r.created_at
        if dt is None:
            continue
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        key_str = (
            dt.strftime("%m-%d %H:00")
            if bucket_unit == "hour"
            else dt.strftime("%Y-%m-%d")
        )
        b = buckets[key_str]
        b["requests"] += 1
        if r.status != "succeeded":
            b["failed"] += 1
        b["prompt_tokens"] += r.prompt_tokens or 0
        b["completion_tokens"] += r.completion_tokens or 0
        b["cache_read_tokens"] += r.cache_read_tokens or 0
        b["total_tokens"] += r.total_tokens or 0

    series = [
        UsageSeriesPointOut(bucket=k, **v)
        for k, v in sorted(buckets.items(), key=lambda kv: kv[0])
    ]

    providers_set = sorted(
        {r.final_provider_slug for r in period_rows if r.final_provider_slug}
    )
    models_set = sorted({r.requested_model for r in period_rows if r.requested_model})
    keys_set = sorted({r.api_key_name for r in period_rows if r.api_key_name})
    agents_set = sorted(
        {
            (r.agent_name or r.api_key_name)
            for r in period_rows
            if (r.agent_name or r.api_key_name)
        }
    )

    return UsageRequestsPageOut(
        period=period,
        page=page,
        page_size=page_size,
        total=total,
        items=page_items,
        summary=UsageRequestsSummaryOut(
            total_requests=total,
            succeeded=succeeded,
            failed=failed,
            blocked=blocked,
            retried=retried,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=total_tokens,
            cache_read_tokens=cache_read,
            cache_write_tokens=cache_write,
            cache_hit_rate=cache_hit_rate,
            total_redactions=total_redactions,
            avg_latency_ms=avg_latency,
            avg_ttft_ms=avg_ttft,
            avg_tps=avg_tps,
        ),
        bucket_unit=bucket_unit,
        series=series,
        filters=UsageFilterOptionsOut(
            providers=providers_set,
            models=models_set,
            api_keys=keys_set,
            agents=agents_set,
        ),
    )


def export_usage_requests_csv(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    period: str = "7d",
    status: str = "all",
    provider: str = "",
    model: str = "",
    api_key: str = "",
    agent: str = "",
    session_id: str = "",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
) -> tuple[str, str]:
    _, filtered = _filter_requests_rows(
        db,
        tenant_id,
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
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "request_id",
            "created_at",
            "workspace_id",
            "status",
            "http_status",
            "api_key",
            "agent",
            "session_id",
            "requested_model",
            "resolved_group",
            "final_provider",
            "final_model",
            "stream",
            "attempts",
            "redactions",
            "prompt_tokens",
            "completion_tokens",
            "total_tokens",
            "cache_read_tokens",
            "cache_write_tokens",
            "context_window",
            "latency_ms",
            "ttft_ms",
            "tps",
            "error_message",
        ]
    )
    for r in filtered:
        writer.writerow(
            [
                r.id,
                r.created_at.isoformat() if r.created_at else "",
                str(r.workspace_id) if r.workspace_id else "",
                r.status,
                r.http_status,
                r.api_key_name,
                r.agent_name or r.api_key_name,
                r.session_id,
                r.requested_model,
                r.resolved_group or "",
                r.final_provider_slug or "",
                r.final_model or "",
                "true" if r.stream else "false",
                len(r.attempts or []),
                r.redaction_count,
                r.prompt_tokens,
                r.completion_tokens,
                r.total_tokens,
                r.cache_read_tokens,
                r.cache_write_tokens,
                r.context_window,
                r.latency_ms,
                r.ttft_ms if r.ttft_ms is not None else "",
                r.tps if r.tps is not None else "",
                r.error_message or "",
            ]
        )
    stamp = datetime.now(UTC).strftime("%Y-%m-%d")
    filename = f"synapse-gateway-requests-{period}-{stamp}.csv"
    return filename, buf.getvalue()


def get_usage_context(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    period: str = "7d",
    workspace_id: uuid.UUID | None = None,
    search: str = "",
) -> UsageContextOut:
    _, rows = _filter_requests_rows(
        db, tenant_id, period=period, workspace_id=workspace_id, search=search
    )
    eval_records: list[EvalRequestRecord] = []
    grouped: dict[tuple[str, str], list[GatewayRequest]] = defaultdict(list)
    for r in rows:
        sess = r.session_id or "default"
        agent = r.agent_name or r.api_key_name or "playground"
        model_used = r.final_model or r.requested_model
        win = r.context_window or lookup_context_window(model_used)
        bd = r.prompt_breakdown if isinstance(r.prompt_breakdown, dict) else None
        eval_records.append(
            EvalRequestRecord(
                request_id=r.id,
                created_at=r.created_at or datetime.min.replace(tzinfo=UTC),
                agent_name=agent,
                session_id=sess,
                model=model_used,
                provider_slug=r.final_provider_slug,
                status=r.status,
                http_status=r.http_status or 200,
                error_message=r.error_message,
                prompt_tokens=r.prompt_tokens or 0,
                cache_read_tokens=r.cache_read_tokens or 0,
                cache_write_tokens=r.cache_write_tokens or 0,
                context_window=win,
                prompt_breakdown=bd,
            )
        )
        grouped[(sess, agent)].append(r)

    eval_result = evaluate_agents(eval_records)
    agents_out = [
        AgentEvaluationOut(
            agent=a.agent,
            requests=a.requests,
            sessions=a.sessions,
            calls=a.calls,
            errors=a.errors,
            median_prompt=a.median_prompt,
            p90_prompt=a.p90_prompt,
            baseline=a.baseline,
            growth=a.growth,
            window=a.window,
            cache_hit_rate=a.cache_hit_rate,
            peak_fill=a.peak_fill,
            compacts=a.compacts,
            mcp_tokens=a.mcp_tokens,
            shares=a.shares,
            score=a.score,
            grade=a.grade,
            scores=[
                AgentScoreDimensionOut(key=s.key, points=s.points, most=s.most)
                for s in a.scores
            ],
            tags=[
                AgentTagOut(key=t.key, tone=t.tone, value=t.value)
                for t in a.tags
            ],
            models=a.models,
            latest_request_id=a.latest_request_id,
            latest_session_id=a.latest_session_id,
            latest_time=a.latest_time,
        )
        for a in eval_result.agents
    ]

    sessions_out: list[ContextSessionOut] = []
    total_cache_read_all = 0
    total_cache_denom_all = 0

    for (sess_id, agent_name), sess_rows in grouped.items():
        chrono = sorted(
            sess_rows,
            key=lambda x: x.created_at or datetime.min.replace(tzinfo=UTC),
        )
        points: list[ContextTurnPointOut] = []
        series_tokens: list[int] = []
        peak_tokens = 0
        peak_fill = 0.0
        sess_cache_read = 0
        sess_cache_write = 0
        sess_prompt_total = 0

        for r in chrono:
            model_used = r.final_model or r.requested_model
            win = r.context_window or lookup_context_window(model_used)
            bd = r.prompt_breakdown if isinstance(r.prompt_breakdown, dict) else None
            raw_p_toks = r.prompt_tokens or (int(bd.get("tokens") or 0) if bd else 0)
            p_toks = effective_prompt_tokens(
                raw_p_toks, r.cache_read_tokens or 0, r.cache_write_tokens or 0
            )
            fill = round(p_toks / max(1, win), 4)
            health = compute_health(fill)

            series_tokens.append(p_toks)
            peak_tokens = max(peak_tokens, p_toks)
            peak_fill = max(peak_fill, fill)
            cr = r.cache_read_tokens or 0
            cw = r.cache_write_tokens or 0
            sess_cache_read += min(cr, p_toks) if p_toks > 0 else cr
            sess_cache_write += cw
            sess_prompt_total += p_toks

            points.append(
                ContextTurnPointOut(
                    request_id=r.id,
                    created_at=r.created_at,
                    prompt_tokens=p_toks,
                    completion_tokens=r.completion_tokens or 0,
                    cache_read_tokens=cr,
                    cache_write_tokens=cw,
                    context_window=win,
                    fill_ratio=fill,
                    health=health,
                    model=model_used,
                    provider_slug=r.final_provider_slug,
                    status=r.status,
                    latency_ms=r.latency_ms or 0,
                    prompt_breakdown=bd,
                )
            )

        latest = chrono[-1]
        latest_pt = points[-1]
        free_tokens = max(0, latest_pt.context_window - latest_pt.prompt_tokens)
        headroom = estimate_headroom_turns(series_tokens, free_tokens)

        sess_cache_rate = (
            round(min(sess_cache_read, sess_prompt_total) / sess_prompt_total, 4)
            if (sess_prompt_total > 0 and (sess_cache_read > 0 or sess_cache_write > 0))
            else None
        )
        if sess_prompt_total > 0 and (sess_cache_read > 0 or sess_cache_write > 0):
            total_cache_read_all += min(sess_cache_read, sess_prompt_total)
            total_cache_denom_all += sess_prompt_total

        sessions_out.append(
            ContextSessionOut(
                session_id=sess_id,
                agent_name=agent_name,
                api_key_name=latest.api_key_name or "playground",
                latest_request_id=latest.id,
                latest_model=latest_pt.model,
                latest_provider_slug=latest.final_provider_slug,
                request_count=len(chrono),
                compacts=eval_result.session_compacts.get((agent_name, sess_id), 0),
                latest_prompt_tokens=latest_pt.prompt_tokens,
                peak_prompt_tokens=peak_tokens,
                context_window=latest_pt.context_window,
                fill_ratio=latest_pt.fill_ratio,
                peak_fill_ratio=peak_fill,
                health=latest_pt.health,
                headroom_turns=headroom,
                cache_hit_rate=sess_cache_rate,
                total_cache_read=sess_cache_read,
                total_prompt_tokens=sess_prompt_total,
                last_active_at=latest.created_at,
                latest_breakdown=latest_pt.prompt_breakdown,
                series=points[-60:],
            )
        )

    sessions_out.sort(
        key=lambda s: s.last_active_at or datetime.min.replace(tzinfo=UTC),
        reverse=True,
    )
    healthy_n = sum(1 for s in sessions_out if s.health == "healthy")
    filling_n = sum(1 for s in sessions_out if s.health == "filling")
    near_full_n = sum(1 for s in sessions_out if s.health == "near_full")
    avg_fill = (
        round(sum(s.fill_ratio for s in sessions_out) / len(sessions_out), 4)
        if sessions_out
        else 0.0
    )
    overall_cache = (
        round(total_cache_read_all / total_cache_denom_all, 4)
        if total_cache_denom_all > 0
        else None
    )
    return UsageContextOut(
        period=period,
        total_sessions=len(sessions_out),
        healthy_sessions=healthy_n,
        filling_sessions=filling_n,
        near_full_sessions=near_full_n,
        avg_fill_ratio=avg_fill,
        overall_cache_hit_rate=overall_cache,
        agents=agents_out,
        sessions=sessions_out[:100],
    )


# --- Playground ---


async def playground_chat(
    db: Session,
    tenant_id: uuid.UUID,
    body: PlaygroundChatRequest,
) -> dict[str, Any]:
    api_key: ApiKey | None = None
    if body.api_key:
        api_key = (
            db.query(ApiKey)
            .filter(
                ApiKey.tenant_id == tenant_id,
                ApiKey.key_hash == hash_api_key(body.api_key.strip()),
            )
            .first()
        )
        if api_key is None or not api_key.enabled:
            raise GatewayHttpError(
                401, "Provided API key is invalid or disabled", "unauthorized"
            )

    payload = {
        "model": body.model,
        "messages": [
            {"role": "system", "content": body.system_prompt},
            {"role": "user", "content": body.message},
        ],
        "stream": False,
    }
    try:
        return await execute_non_stream_chat(
            db,
            tenant_id,
            payload,
            api_key,
            body.session_id,
            body.agent_name,
            workspace_id=body.workspace_id,
        )
    except GatewayHttpError as exc:
        if exc.status_code == 401 or (
            exc.status_code == 403 and exc.error_type != "permission_denied"
        ):
            raise GatewayHttpError(
                502,
                "Upstream provider rejected the request credentials or permissions; "
                "verify the provider API key and model access.",
                "upstream_auth_failed",
            ) from exc
        raise


# --- Alerts (reuses Synapse Platform MailAccount) ---


def _alert_cfg_to_out(
    cfg: AlertConfig | None,
    *,
    available_accounts: list[PlatformMailAccountSummary] | None = None,
) -> AlertConfigOut:
    accounts = available_accounts or []
    if cfg is None:
        return AlertConfigOut(
            enabled=False,
            mail_account_id=None,
            to_emails=[],
            cooldown_minutes=15,
            alert_on_failover=True,
            alert_on_all_failed=True,
            alert_on_low_balance=True,
            available_mail_accounts=accounts,
        )
    return AlertConfigOut(
        enabled=cfg.enabled,
        mail_account_id=cfg.mail_account_id,
        to_emails=list(cfg.to_emails or []),
        cooldown_minutes=cfg.cooldown_minutes,
        alert_on_failover=cfg.alert_on_failover,
        alert_on_all_failed=cfg.alert_on_all_failed,
        alert_on_low_balance=cfg.alert_on_low_balance,
        available_mail_accounts=accounts,
    )


def _safe_list_platform_mail_accounts(
    tenant_id: uuid.UUID,
) -> list[PlatformMailAccountSummary]:
    try:
        raw = list_tenant_mail_accounts_sync(tenant_id)
        return [PlatformMailAccountSummary.model_validate(item) for item in raw]
    except Exception:
        return []


def get_alert_config(
    db: Session,
    tenant_id: uuid.UUID,
    *,
    include_mail_accounts: bool = True,
) -> AlertConfigOut:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
    cfg = db.query(AlertConfig).filter(AlertConfig.tenant_id == tenant_id).first()
    accounts = (
        _safe_list_platform_mail_accounts(tenant_id) if include_mail_accounts else []
    )
    return _alert_cfg_to_out(cfg, available_accounts=accounts)


def update_alert_config(
    db: Session,
    tenant_id: uuid.UUID,
    body: AlertConfigUpdate,
    *,
    include_mail_accounts: bool = True,
) -> AlertConfigOut:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
    cfg = db.query(AlertConfig).filter(AlertConfig.tenant_id == tenant_id).one()
    if body.enabled is not None:
        cfg.enabled = body.enabled
    if body.clear_mail_account:
        cfg.mail_account_id = None
    elif body.mail_account_id is not None:
        cfg.mail_account_id = body.mail_account_id
    if body.to_emails is not None:
        cfg.to_emails = [e.strip() for e in body.to_emails if e and e.strip()]
    if body.cooldown_minutes is not None:
        cfg.cooldown_minutes = body.cooldown_minutes
    if body.alert_on_failover is not None:
        cfg.alert_on_failover = body.alert_on_failover
    if body.alert_on_all_failed is not None:
        cfg.alert_on_all_failed = body.alert_on_all_failed
    if body.alert_on_low_balance is not None:
        cfg.alert_on_low_balance = body.alert_on_low_balance
    commit_and_rebind(db, tenant_id)
    accounts = (
        _safe_list_platform_mail_accounts(tenant_id) if include_mail_accounts else []
    )
    return _alert_cfg_to_out(cfg, available_accounts=accounts)


async def send_test_alert(db: Session, tenant_id: uuid.UUID) -> dict[str, object]:
    ensure_tenant_gateway_defaults(db, tenant_id, seed_local_demo=False)
    return await alert_service.send_test_email(db, tenant_id)


def list_alert_logs(
    db: Session, tenant_id: uuid.UUID, *, limit: int = 50
) -> list[AlertLogOut]:
    rows = (
        db.query(AlertLog)
        .filter(AlertLog.tenant_id == tenant_id)
        .order_by(desc(AlertLog.created_at))
        .limit(max(1, min(200, limit)))
        .all()
    )
    return [AlertLogOut.model_validate(r) for r in rows]
