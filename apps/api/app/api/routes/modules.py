import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlmodel import col, select

from app.api.deps import SessionDep, get_current_active_superuser
from app.core.cache import CacheNamespace, redis_cache
from app.core.clock import get_datetime_utc
from app.modules.access import (
    _active_override,
    evaluate_module_access,
    get_runtime_manifest,
    record_module_state_audit,
    tenant_has_module_entitlement,
)
from app.modules.outbox import dispatch_pending_events, requeue_dead_letter
from app.platform.core.identity_models import User
from app.platform.core.runtime_models import (
    ModuleDesiredStateUpdate,
    ModuleRegistry,
    ModuleRegistryPublic,
    OutboxEvent,
    OutboxEventPublic,
    OutboxEventStatus,
    TenantModule,
    TenantModuleAccessPublic,
    TenantModuleEntitlementOverride,
    TenantModuleEntitlementOverrideCreate,
    TenantModuleEntitlementOverridePublic,
    TenantModuleUpdate,
    TenantPlanModule,
    TenantPlanModulePublic,
    TenantPlanModuleUpdate,
)
from app.platform.core.tenancy_models import Tenant, TenantPlan
from app.platform.tenant_uow import PlatformTenantUnitOfWork

router = APIRouter(prefix="/platform/modules", tags=["platform-modules"])


def current_build_manifest() -> dict[str, Any]:
    return get_runtime_manifest().public_payload()


@router.get("/manifest")
def read_build_manifest() -> dict[str, Any]:
    """Return the non-sensitive manifest used to assemble this API."""
    return current_build_manifest()


def get_registry_or_404(*, session: SessionDep, module_code: str) -> ModuleRegistry:
    registry = session.get(ModuleRegistry, module_code)
    if registry is None:
        raise HTTPException(status_code=404, detail="Module is not installed")
    return registry


@router.get(
    "",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=list[ModuleRegistryPublic],
)
def read_module_registry(session: SessionDep) -> list[ModuleRegistryPublic]:
    modules = session.exec(select(ModuleRegistry).order_by(col(ModuleRegistry.code))).all()
    return [ModuleRegistryPublic.model_validate(module) for module in modules]


@router.patch(
    "/{module_code}",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=ModuleRegistryPublic,
)
def update_module_desired_state(
    *,
    session: SessionDep,
    current_user: User = Depends(get_current_active_superuser),
    module_code: str,
    body: ModuleDesiredStateUpdate,
) -> ModuleRegistryPublic:
    module = get_registry_or_404(session=session, module_code=module_code)
    if module.code == "platform" and body.desired_state.value != "enabled":
        raise HTTPException(status_code=400, detail="Platform module cannot be disabled")
    previous = module.desired_state
    module.desired_state = body.desired_state
    module.updated_at = get_datetime_utc()
    session.add(module)
    record_module_state_audit(
        session=session,
        module_code=module.code,
        action="module.desired_state.changed",
        previous_value=previous,
        next_value=module.desired_state,
        reason=body.reason,
        actor=current_user,
    )
    session.commit()
    session.refresh(module)
    redis_cache.bump_namespace(CacheNamespace.RBAC)
    redis_cache.bump_namespace(CacheNamespace.MODULE_ACCESS)
    return ModuleRegistryPublic.model_validate(module)


def reject_platform_entitlement_management(module_code: str) -> None:
    if module_code == "platform":
        raise HTTPException(
            status_code=400,
            detail="Platform module entitlement cannot be managed",
        )


def _normalize_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


@router.get(
    "/plans/{plan_id}",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=list[TenantPlanModulePublic],
)
def read_plan_module_entitlements(
    *,
    session: SessionDep,
    plan_id: uuid.UUID,
) -> list[TenantPlanModulePublic]:
    plan = session.get(TenantPlan, plan_id)
    if plan is None:
        raise HTTPException(status_code=404, detail="Tenant plan not found")
    registries = session.exec(
        select(ModuleRegistry).order_by(col(ModuleRegistry.code))
    ).all()
    mappings = {
        mapping.module_code: mapping
        for mapping in session.exec(
            select(TenantPlanModule).where(TenantPlanModule.plan_id == plan_id)
        ).all()
    }
    results: list[TenantPlanModulePublic] = []
    for registry in registries:
        mapping = mappings.get(registry.code)
        if registry.code == "platform":
            results.append(
                TenantPlanModulePublic(
                    plan_id=plan_id,
                    module_code=registry.code,
                    is_enabled=True,
                    is_locked=True,
                    updated_at=registry.updated_at,
                )
            )
        else:
            results.append(
                TenantPlanModulePublic(
                    plan_id=plan_id,
                    module_code=registry.code,
                    is_enabled=mapping.is_enabled if mapping is not None else False,
                    is_locked=False,
                    updated_at=mapping.updated_at if mapping is not None else None,
                )
            )
    return results


@router.put(
    "/plans/{plan_id}/{module_code}",
    dependencies=[Depends(get_current_active_superuser)],
)
def update_plan_module_entitlement(
    *,
    session: SessionDep,
    current_user: User = Depends(get_current_active_superuser),
    plan_id: uuid.UUID,
    module_code: str,
    body: TenantPlanModuleUpdate,
) -> dict[str, Any]:
    get_registry_or_404(session=session, module_code=module_code)
    reject_platform_entitlement_management(module_code)
    plan = session.get(TenantPlan, plan_id)
    if plan is None:
        raise HTTPException(status_code=404, detail="Tenant plan not found")
    mapping = session.get(TenantPlanModule, (plan_id, module_code))
    previous = mapping.is_enabled if mapping is not None else None
    if mapping is None:
        mapping = TenantPlanModule(plan_id=plan_id, module_code=module_code)
    mapping.is_enabled = body.is_enabled
    mapping.updated_at = get_datetime_utc()
    session.add(mapping)
    record_module_state_audit(
        session=session,
        module_code=module_code,
        action="plan.module_entitlement.changed",
        previous_value=str(previous).lower() if previous is not None else None,
        next_value=str(body.is_enabled).lower(),
        reason=f"plan_id={plan_id}",
        actor=current_user,
    )
    session.commit()
    redis_cache.bump_namespace(CacheNamespace.RBAC)
    redis_cache.bump_namespace(CacheNamespace.MODULE_ACCESS)
    return {
        "plan_id": plan_id,
        "module_code": module_code,
        "is_enabled": mapping.is_enabled,
    }


@router.get(
    "/tenants/{tenant_id}",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=list[TenantModuleAccessPublic],
)
def read_tenant_module_access(
    *,
    session: SessionDep,
    tenant_id: uuid.UUID,
) -> list[TenantModuleAccessPublic]:
    tenant = session.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    now = get_datetime_utc()
    registries = session.exec(
        select(ModuleRegistry).order_by(col(ModuleRegistry.code))
    ).all()
    plan_mappings = {
        mapping.module_code: mapping.is_enabled
        for mapping in session.exec(
            select(TenantPlanModule).where(
                TenantPlanModule.plan_id == tenant.plan_id
            )
        ).all()
    }
    results: list[TenantModuleAccessPublic] = []
    with PlatformTenantUnitOfWork(session, tenant_id, privileged=True):
        preferences = {
            pref.module_code: pref.is_enabled
            for pref in session.exec(
                select(TenantModule).where(TenantModule.tenant_id == tenant_id)
            ).all()
        }
        for registry in registries:
            if registry.code == "platform":
                plan_enabled = True
                active_override_effect = None
                preference_enabled = True
            else:
                plan_enabled = bool(plan_mappings.get(registry.code, False))
                active_override = _active_override(
                    session=session,
                    tenant_id=tenant_id,
                    module_code=registry.code,
                    now=now,
                )
                active_override_effect = (
                    active_override.effect if active_override is not None else None
                )
                preference_enabled = preferences.get(registry.code, True)
            decision = evaluate_module_access(
                session=session,
                tenant_id=tenant_id,
                module_code=registry.code,
            )
            results.append(
                TenantModuleAccessPublic(
                    module_code=registry.code,
                    version=registry.version,
                    desired_state=registry.desired_state,
                    observed_state=registry.observed_state,
                    plan_enabled=plan_enabled,
                    active_override_effect=active_override_effect,
                    preference_enabled=preference_enabled,
                    effective_allowed=decision.allowed,
                    error_code=decision.error_code,
                )
            )
    return results


@router.get(
    "/tenants/{tenant_id}/overrides",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=list[TenantModuleEntitlementOverridePublic],
)
def read_tenant_module_overrides(
    *,
    session: SessionDep,
    tenant_id: uuid.UUID,
) -> list[TenantModuleEntitlementOverridePublic]:
    if session.get(Tenant, tenant_id) is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    with PlatformTenantUnitOfWork(session, tenant_id, privileged=True):
        overrides = session.exec(
            select(TenantModuleEntitlementOverride)
            .where(TenantModuleEntitlementOverride.tenant_id == tenant_id)
            .order_by(col(TenantModuleEntitlementOverride.created_at).desc())
        ).all()
        return [
            TenantModuleEntitlementOverridePublic.model_validate(override)
            for override in overrides
        ]


@router.post(
    "/tenants/{tenant_id}/overrides/{module_code}",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=TenantModuleEntitlementOverridePublic,
)
def create_tenant_module_entitlement_override(
    *,
    session: SessionDep,
    current_user: User = Depends(get_current_active_superuser),
    tenant_id: uuid.UUID,
    module_code: str,
    body: TenantModuleEntitlementOverrideCreate,
) -> TenantModuleEntitlementOverridePublic:
    get_registry_or_404(session=session, module_code=module_code)
    reject_platform_entitlement_management(module_code)
    if session.get(Tenant, tenant_id) is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    starts_at = _normalize_utc(body.starts_at)
    ends_at = _normalize_utc(body.ends_at)
    if ends_at is not None and starts_at is not None and ends_at <= starts_at:
        raise HTTPException(
            status_code=400, detail="Override end time must be after start time"
        )
    with PlatformTenantUnitOfWork(session, tenant_id, privileged=True):
        override = TenantModuleEntitlementOverride(
            tenant_id=tenant_id,
            module_code=module_code,
            effect=body.effect,
            starts_at=starts_at,
            ends_at=ends_at,
            reason=body.reason,
            operator_user_id=current_user.id,
        )
        session.add(override)
        record_module_state_audit(
            session=session,
            module_code=module_code,
            tenant_id=tenant_id,
            action="tenant.module_entitlement_override.created",
            previous_value=None,
            next_value=body.effect,
            reason=body.reason,
            actor=current_user,
        )
        session.commit()
        session.refresh(override)
        result = TenantModuleEntitlementOverridePublic.model_validate(override)
    redis_cache.bump_namespace(CacheNamespace.RBAC)
    redis_cache.bump_namespace(CacheNamespace.MODULE_ACCESS)
    return result


@router.delete(
    "/tenants/{tenant_id}/overrides/{override_id}",
    dependencies=[Depends(get_current_active_superuser)],
    status_code=204,
)
def delete_tenant_module_entitlement_override(
    *,
    session: SessionDep,
    current_user: User = Depends(get_current_active_superuser),
    tenant_id: uuid.UUID,
    override_id: uuid.UUID,
) -> Response:
    if session.get(Tenant, tenant_id) is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    with PlatformTenantUnitOfWork(session, tenant_id, privileged=True):
        override = session.exec(
            select(TenantModuleEntitlementOverride).where(
                TenantModuleEntitlementOverride.id == override_id,
                TenantModuleEntitlementOverride.tenant_id == tenant_id,
            )
        ).first()
        if override is None:
            raise HTTPException(
                status_code=404, detail="Module entitlement override not found"
            )
        record_module_state_audit(
            session=session,
            module_code=override.module_code,
            tenant_id=tenant_id,
            action="tenant.module_entitlement_override.deleted",
            previous_value=override.effect,
            next_value=None,
            reason=override.reason,
            actor=current_user,
        )
        session.delete(override)
        session.commit()
    redis_cache.bump_namespace(CacheNamespace.RBAC)
    redis_cache.bump_namespace(CacheNamespace.MODULE_ACCESS)
    return Response(status_code=204)


@router.put(
    "/tenants/{tenant_id}/{module_code}",
    dependencies=[Depends(get_current_active_superuser)],
)
def update_tenant_module_preference(
    *,
    session: SessionDep,
    current_user: User = Depends(get_current_active_superuser),
    tenant_id: uuid.UUID,
    module_code: str,
    body: TenantModuleUpdate,
) -> dict[str, Any]:
    get_registry_or_404(session=session, module_code=module_code)
    reject_platform_entitlement_management(module_code)
    tenant = session.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status_code=404, detail="Tenant not found")
    with PlatformTenantUnitOfWork(session, tenant_id, privileged=True):
        if body.is_enabled and not tenant_has_module_entitlement(
            session=session,
            tenant=tenant,
            module_code=module_code,
        ):
            raise HTTPException(
                status_code=403, detail="Tenant module entitlement is required"
            )
        preference = session.get(TenantModule, (tenant_id, module_code))
        previous = preference.is_enabled if preference is not None else None
        if preference is None:
            preference = TenantModule(tenant_id=tenant_id, module_code=module_code)
        preference.is_enabled = body.is_enabled
        preference.updated_at = get_datetime_utc()
        session.add(preference)
        record_module_state_audit(
            session=session,
            module_code=module_code,
            tenant_id=tenant_id,
            action="tenant.module_preference.changed",
            previous_value=str(previous).lower() if previous is not None else None,
            next_value=str(body.is_enabled).lower(),
            reason=None,
            actor=current_user,
        )
        session.commit()
    redis_cache.bump_namespace(CacheNamespace.RBAC)
    redis_cache.bump_namespace(CacheNamespace.MODULE_ACCESS)
    return {
        "tenant_id": tenant_id,
        "module_code": module_code,
        "is_enabled": preference.is_enabled,
    }


@router.get(
    "/events/dead-letter",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=list[OutboxEventPublic],
)
def read_dead_letter_events(session: SessionDep) -> list[OutboxEventPublic]:
    events = session.exec(
        select(OutboxEvent)
        .where(OutboxEvent.status == OutboxEventStatus.DEAD_LETTER)
        .order_by(col(OutboxEvent.dead_lettered_at).desc())
    ).all()
    return [OutboxEventPublic.model_validate(event) for event in events]


@router.post(
    "/events/{event_id}/retry",
    dependencies=[Depends(get_current_active_superuser)],
)
def retry_dead_letter_event(*, session: SessionDep, event_id: uuid.UUID) -> dict[str, Any]:
    event = session.get(OutboxEvent, event_id)
    if event is None:
        raise HTTPException(status_code=404, detail="Outbox event not found")
    if event.status != OutboxEventStatus.DEAD_LETTER:
        raise HTTPException(status_code=400, detail="Outbox event is not dead lettered")
    requeue_dead_letter(session=session, event=event)
    session.commit()
    return {"id": event.id, "status": event.status}


@router.post(
    "/events/dispatch",
    dependencies=[Depends(get_current_active_superuser)],
)
def dispatch_events_once(session: SessionDep) -> dict[str, int]:
    delivered, failed = dispatch_pending_events(session=session)
    session.commit()
    return {"delivered": delivered, "failed": failed}
