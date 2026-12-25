import type {
  ModuleDesiredStateUpdate,
  ModuleRegistryPublic,
  TenantModuleAccessPublic,
  TenantModuleEntitlementOverrideCreate,
  TenantModuleEntitlementOverridePublic,
  TenantModuleUpdate,
  TenantPlanModulePublic,
  TenantPlanModuleUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export function listModuleRegistry(): Promise<ModuleRegistryPublic[]> {
  return apiRequest<ModuleRegistryPublic[]>('/platform/modules')
}

export function updateModuleDesiredState(
  moduleCode: string,
  body: ModuleDesiredStateUpdate,
): Promise<ModuleRegistryPublic> {
  return apiRequest<ModuleRegistryPublic>(`/platform/modules/${moduleCode}`, {
    method: 'PATCH',
    body,
  })
}

export function listPlanModules(
  planId: string,
): Promise<TenantPlanModulePublic[]> {
  return apiRequest<TenantPlanModulePublic[]>(
    `/platform/modules/plans/${planId}`,
  )
}

export function updatePlanModuleEntitlement(
  planId: string,
  moduleCode: string,
  body: TenantPlanModuleUpdate,
): Promise<{ plan_id: string; module_code: string; is_enabled: boolean }> {
  return apiRequest<{
    plan_id: string
    module_code: string
    is_enabled: boolean
  }>(`/platform/modules/plans/${planId}/${moduleCode}`, {
    method: 'PUT',
    body,
  })
}

export function listTenantModuleAccess(
  tenantId: string,
): Promise<TenantModuleAccessPublic[]> {
  return apiRequest<TenantModuleAccessPublic[]>(
    `/platform/modules/tenants/${tenantId}`,
  )
}

export function updateTenantModulePreference(
  tenantId: string,
  moduleCode: string,
  body: TenantModuleUpdate,
): Promise<{ tenant_id: string; module_code: string; is_enabled: boolean }> {
  return apiRequest<{
    tenant_id: string
    module_code: string
    is_enabled: boolean
  }>(`/platform/modules/tenants/${tenantId}/${moduleCode}`, {
    method: 'PUT',
    body,
  })
}

export function listTenantModuleOverrides(
  tenantId: string,
): Promise<TenantModuleEntitlementOverridePublic[]> {
  return apiRequest<TenantModuleEntitlementOverridePublic[]>(
    `/platform/modules/tenants/${tenantId}/overrides`,
  )
}

export function createTenantModuleOverride(
  tenantId: string,
  moduleCode: string,
  body: TenantModuleEntitlementOverrideCreate,
): Promise<TenantModuleEntitlementOverridePublic> {
  return apiRequest<TenantModuleEntitlementOverridePublic>(
    `/platform/modules/tenants/${tenantId}/overrides/${moduleCode}`,
    { method: 'POST', body },
  )
}

export function deleteTenantModuleOverride(
  tenantId: string,
  overrideId: string,
): Promise<void> {
  return apiRequest<void>(
    `/platform/modules/tenants/${tenantId}/overrides/${overrideId}`,
    { method: 'DELETE' },
  )
}
