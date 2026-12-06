import type {
  MenusPublic,
  TenantCreate,
  TenantInitializationTemplateCreate,
  TenantInitializationTemplatePublic,
  TenantInitializationTemplatesPublic,
  TenantInitializationTemplateUpdate,
  TenantLifecycleActionRequest,
  TenantLifecycleStatus,
  TenantMembershipPublic,
  TenantMenuSyncResult,
  TenantPlanCreate,
  TenantPlanMenuUpdate,
  TenantPlanPublic,
  TenantPlansPublic,
  TenantPlanUpdate,
  TenantPublic,
  TenantsPublic,
  TenantUpdate,
  TenantUsagePublic,
  Token,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export function getMyTenants(): Promise<TenantMembershipPublic[]> {
  return apiRequest<TenantMembershipPublic[]>('/tenants/me')
}

export function switchTenant(tenantId: string): Promise<Token> {
  return apiRequest<Token>('/tenants/switch', {
    method: 'POST',
    body: { tenant_id: tenantId },
  })
}

export interface ListTenantsQuery {
  page?: number
  page_size?: number
  keyword?: string
  lifecycle_status?: TenantLifecycleStatus
  plan_id?: string
  initialization_template_id?: string
  owner_name?: string
  customer_source?: string
  expires_before?: string
  expiring_in_days?: number
}

export function listTenants(query: ListTenantsQuery = {}): Promise<TenantsPublic> {
  return apiRequest<TenantsPublic>('/tenants', {
    query: { ...query },
  })
}

export function getTenant(tenantId: string): Promise<TenantPublic> {
  return apiRequest<TenantPublic>(`/tenants/${tenantId}`)
}

export function createTenant(body: TenantCreate): Promise<TenantPublic> {
  return apiRequest<TenantPublic>('/tenants', {
    method: 'POST',
    body,
  })
}

export function updateTenant(
  tenantId: string,
  body: TenantUpdate,
): Promise<TenantPublic> {
  return apiRequest<TenantPublic>(`/tenants/${tenantId}`, {
    method: 'PATCH',
    body,
  })
}

export function getTenantUsage(tenantId: string): Promise<TenantUsagePublic> {
  return apiRequest<TenantUsagePublic>(`/tenants/${tenantId}/usage`)
}

export function operateTenantLifecycle(
  tenantId: string,
  body: TenantLifecycleActionRequest,
): Promise<TenantPublic> {
  return apiRequest<TenantPublic>(`/tenants/${tenantId}/lifecycle`, {
    method: 'POST',
    body,
  })
}

export function syncTenantMenus(tenantId: string): Promise<TenantMenuSyncResult> {
  return apiRequest<TenantMenuSyncResult>(`/tenants/${tenantId}/sync-menus`, {
    method: 'POST',
  })
}

export function archiveTenant(tenantId: string): Promise<void> {
  return apiRequest<void>(`/tenants/${tenantId}`, {
    method: 'DELETE',
  })
}

// Plans
export interface ListTenantPlansQuery {
  page?: number
  page_size?: number
  keyword?: string
  is_active?: boolean
  type?: number
  published?: number
}

export function listTenantPlans(
  query: ListTenantPlansQuery = {},
): Promise<TenantPlansPublic> {
  return apiRequest<TenantPlansPublic>('/tenants/plans', {
    query: { ...query },
  })
}

export function listSimpleTenantPlans(): Promise<TenantPlanPublic[]> {
  return apiRequest<TenantPlanPublic[]>('/tenants/plans/simple')
}

export function createTenantPlan(
  body: TenantPlanCreate,
): Promise<TenantPlanPublic> {
  return apiRequest<TenantPlanPublic>('/tenants/plans', {
    method: 'POST',
    body,
  })
}

export function updateTenantPlan(
  planId: string,
  body: TenantPlanUpdate,
): Promise<TenantPlanPublic> {
  return apiRequest<TenantPlanPublic>(`/tenants/plans/${planId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteTenantPlan(planId: string): Promise<void> {
  return apiRequest<void>(`/tenants/plans/${planId}`, {
    method: 'DELETE',
  })
}

export function getTenantPlanMenus(planId: string): Promise<string[]> {
  return apiRequest<string[]>(`/tenants/plans/${planId}/menus`)
}

export function updateTenantPlanMenus(
  planId: string,
  body: TenantPlanMenuUpdate,
): Promise<string[]> {
  return apiRequest<string[]>(`/tenants/plans/${planId}/menus`, {
    method: 'PUT',
    body,
  })
}

export function syncTenantPlanMenus(
  planId: string,
): Promise<TenantMenuSyncResult> {
  return apiRequest<TenantMenuSyncResult>(
    `/tenants/plans/${planId}/sync-menus`,
    { method: 'POST' },
  )
}

export async function listAllMenus(): Promise<MenusPublic> {
  const first = await apiRequest<MenusPublic>('/menus', {
    query: { page: 1, page_size: 500 },
  })
  if (first.items.length >= first.total) {
    return first
  }
  const items = [...first.items]
  let page = 2
  while (items.length < first.total) {
    const next = await apiRequest<MenusPublic>('/menus', {
      query: { page, page_size: 500 },
    })
    if (next.items.length === 0) break
    items.push(...next.items)
    page += 1
  }
  return {
    items,
    total: first.total,
    page: 1,
    page_size: items.length,
  }
}

// Templates
export interface ListTenantTemplatesQuery {
  page?: number
  page_size?: number
  keyword?: string
  is_active?: boolean
}

export function listTenantTemplates(
  query: ListTenantTemplatesQuery = {},
): Promise<TenantInitializationTemplatesPublic> {
  return apiRequest<TenantInitializationTemplatesPublic>(
    '/tenants/templates',
    { query: { ...query } },
  )
}

export function listSimpleTenantTemplates(): Promise<
  TenantInitializationTemplatePublic[]
> {
  return apiRequest<TenantInitializationTemplatePublic[]>(
    '/tenants/templates/simple',
  )
}

export function createTenantTemplate(
  body: TenantInitializationTemplateCreate,
): Promise<TenantInitializationTemplatePublic> {
  return apiRequest<TenantInitializationTemplatePublic>(
    '/tenants/templates',
    { method: 'POST', body },
  )
}

export function updateTenantTemplate(
  templateId: string,
  body: TenantInitializationTemplateUpdate,
): Promise<TenantInitializationTemplatePublic> {
  return apiRequest<TenantInitializationTemplatePublic>(
    `/tenants/templates/${templateId}`,
    { method: 'PATCH', body },
  )
}

export function deleteTenantTemplate(templateId: string): Promise<void> {
  return apiRequest<void>(`/tenants/templates/${templateId}`, {
    method: 'DELETE',
  })
}
