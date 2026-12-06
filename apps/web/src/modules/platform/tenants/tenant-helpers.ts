import type { QueryClient } from '@tanstack/react-query'
import type {
  TenantLifecycleAction,
  TenantLifecycleStatus,
  TenantModuleEntitlementOverridePublic,
} from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export const GOVERNANCE_PAGE_SIZES = [10, 20, 50] as const
export type GovernancePageSize = (typeof GOVERNANCE_PAGE_SIZES)[number]

const VALID_LIFECYCLE_STATUSES: readonly TenantLifecycleStatus[] = [
  'trial',
  'formal',
  'frozen',
  'expired',
  'archived',
]

// 1. Search param types, parsers & merge helpers ('key' in next convention)
export type TenantsListSearchParams = {
  keyword?: string
  lifecycle_status?: TenantLifecycleStatus
  plan_id?: string
  initialization_template_id?: string
  owner_name?: string
  customer_source?: string
  expiring_in_days?: 7 | 30 | 90
  expires_before?: string
  page?: number
  page_size?: GovernancePageSize
}

export function parseTenantsListSearch(
  search: Record<string, unknown>,
): TenantsListSearchParams {
  const result: TenantsListSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (
    typeof search.lifecycle_status === 'string' &&
    VALID_LIFECYCLE_STATUSES.includes(
      search.lifecycle_status as TenantLifecycleStatus,
    )
  ) {
    result.lifecycle_status = search.lifecycle_status as TenantLifecycleStatus
  }
  if (typeof search.plan_id === 'string' && search.plan_id.trim()) {
    result.plan_id = search.plan_id.trim()
  }
  if (
    typeof search.initialization_template_id === 'string' &&
    search.initialization_template_id.trim()
  ) {
    result.initialization_template_id = search.initialization_template_id.trim()
  }
  if (typeof search.owner_name === 'string' && search.owner_name.trim()) {
    result.owner_name = search.owner_name.trim()
  }
  if (
    typeof search.customer_source === 'string' &&
    search.customer_source.trim()
  ) {
    result.customer_source = search.customer_source.trim()
  }
  const expDays = Number(search.expiring_in_days)
  if (expDays === 7 || expDays === 30 || expDays === 90) {
    result.expiring_in_days = expDays
  } else if (
    typeof search.expires_before === 'string' &&
    search.expires_before.trim()
  ) {
    result.expires_before = search.expires_before.trim()
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if ((sizeNum === 10 || sizeNum === 20 || sizeNum === 50) && sizeNum !== 20) {
    result.page_size = sizeNum
  }
  return result
}

export function mergeTenantsListSearch(
  prev: TenantsListSearchParams,
  next: Partial<TenantsListSearchParams>,
): TenantsListSearchParams {
  const keyword =
    'keyword' in next ? next.keyword?.trim() || undefined : prev.keyword
  const lifecycle_status =
    'lifecycle_status' in next
      ? next.lifecycle_status || undefined
      : prev.lifecycle_status
  const plan_id =
    'plan_id' in next ? next.plan_id?.trim() || undefined : prev.plan_id
  const initialization_template_id =
    'initialization_template_id' in next
      ? next.initialization_template_id?.trim() || undefined
      : prev.initialization_template_id
  const owner_name =
    'owner_name' in next
      ? next.owner_name?.trim() || undefined
      : prev.owner_name
  const customer_source =
    'customer_source' in next
      ? next.customer_source?.trim() || undefined
      : prev.customer_source

  let expiring_in_days =
    'expiring_in_days' in next ? next.expiring_in_days : prev.expiring_in_days
  let expires_before =
    'expires_before' in next
      ? next.expires_before?.trim() || undefined
      : prev.expires_before
  if ('expiring_in_days' in next && next.expiring_in_days) {
    expires_before = undefined
  }
  if ('expires_before' in next && next.expires_before) {
    expiring_in_days = undefined
  }

  const pageVal = 'page' in next ? next.page : prev.page
  const page = pageVal && pageVal > 1 ? pageVal : undefined
  const sizeVal = 'page_size' in next ? next.page_size : prev.page_size
  const page_size =
    sizeVal && (sizeVal === 10 || sizeVal === 50) ? sizeVal : undefined

  return {
    ...(keyword ? { keyword } : {}),
    ...(lifecycle_status ? { lifecycle_status } : {}),
    ...(plan_id ? { plan_id } : {}),
    ...(initialization_template_id ? { initialization_template_id } : {}),
    ...(owner_name ? { owner_name } : {}),
    ...(customer_source ? { customer_source } : {}),
    ...(expiring_in_days ? { expiring_in_days } : {}),
    ...(expires_before ? { expires_before } : {}),
    ...(page ? { page } : {}),
    ...(page_size ? { page_size } : {}),
  }
}

export type TenantPlansSearchParams = {
  keyword?: string
  is_active?: boolean
  published?: 0 | 1
  type?: 0 | 1
  page?: number
  page_size?: GovernancePageSize
}

export function parseTenantPlansSearch(
  search: Record<string, unknown>,
): TenantPlansSearchParams {
  const result: TenantPlansSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (search.is_active === true || search.is_active === 'true') {
    result.is_active = true
  } else if (search.is_active === false || search.is_active === 'false') {
    result.is_active = false
  }
  if (search.published === 0 || search.published === '0') {
    result.published = 0
  } else if (search.published === 1 || search.published === '1') {
    result.published = 1
  }
  if (search.type === 0 || search.type === '0') {
    result.type = 0
  } else if (search.type === 1 || search.type === '1') {
    result.type = 1
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if ((sizeNum === 10 || sizeNum === 20 || sizeNum === 50) && sizeNum !== 20) {
    result.page_size = sizeNum
  }
  return result
}

export function mergeTenantPlansSearch(
  prev: TenantPlansSearchParams,
  next: Partial<TenantPlansSearchParams>,
): TenantPlansSearchParams {
  const keyword =
    'keyword' in next ? next.keyword?.trim() || undefined : prev.keyword
  const is_active = 'is_active' in next ? next.is_active : prev.is_active
  const published = 'published' in next ? next.published : prev.published
  const type = 'type' in next ? next.type : prev.type
  const pageVal = 'page' in next ? next.page : prev.page
  const page = pageVal && pageVal > 1 ? pageVal : undefined
  const sizeVal = 'page_size' in next ? next.page_size : prev.page_size
  const page_size =
    sizeVal && (sizeVal === 10 || sizeVal === 50) ? sizeVal : undefined

  return {
    ...(keyword ? { keyword } : {}),
    ...(is_active !== undefined ? { is_active } : {}),
    ...(published !== undefined ? { published } : {}),
    ...(type !== undefined ? { type } : {}),
    ...(page ? { page } : {}),
    ...(page_size ? { page_size } : {}),
  }
}

export type TenantTemplatesSearchParams = {
  keyword?: string
  is_active?: boolean
  page?: number
  page_size?: GovernancePageSize
}

export function parseTenantTemplatesSearch(
  search: Record<string, unknown>,
): TenantTemplatesSearchParams {
  const result: TenantTemplatesSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (search.is_active === true || search.is_active === 'true') {
    result.is_active = true
  } else if (search.is_active === false || search.is_active === 'false') {
    result.is_active = false
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if ((sizeNum === 10 || sizeNum === 20 || sizeNum === 50) && sizeNum !== 20) {
    result.page_size = sizeNum
  }
  return result
}

export function mergeTenantTemplatesSearch(
  prev: TenantTemplatesSearchParams,
  next: Partial<TenantTemplatesSearchParams>,
): TenantTemplatesSearchParams {
  const keyword =
    'keyword' in next ? next.keyword?.trim() || undefined : prev.keyword
  const is_active = 'is_active' in next ? next.is_active : prev.is_active
  const pageVal = 'page' in next ? next.page : prev.page
  const page = pageVal && pageVal > 1 ? pageVal : undefined
  const sizeVal = 'page_size' in next ? next.page_size : prev.page_size
  const page_size =
    sizeVal && (sizeVal === 10 || sizeVal === 50) ? sizeVal : undefined

  return {
    ...(keyword ? { keyword } : {}),
    ...(is_active !== undefined ? { is_active } : {}),
    ...(page ? { page } : {}),
    ...(page_size ? { page_size } : {}),
  }
}

export type TenantModulesSearchParams = {
  tab?: 'registry' | 'tenants'
  tenant_id?: string
}

export function parseTenantModulesSearch(
  search: Record<string, unknown>,
): TenantModulesSearchParams {
  const result: TenantModulesSearchParams = {}
  if (search.tab === 'tenants' || search.tab === 'registry') {
    result.tab = search.tab
  }
  if (typeof search.tenant_id === 'string' && search.tenant_id.trim()) {
    result.tenant_id = search.tenant_id.trim()
  }
  return result
}

export function mergeTenantModulesSearch(
  prev: TenantModulesSearchParams,
  next: Partial<TenantModulesSearchParams>,
): TenantModulesSearchParams {
  const tab = 'tab' in next ? next.tab : prev.tab
  const tenant_id =
    'tenant_id' in next ? next.tenant_id?.trim() || undefined : prev.tenant_id
  return {
    ...(tab ? { tab } : {}),
    ...(tenant_id ? { tenant_id } : {}),
  }
}

// 2. Formatting & domain helpers
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || Number.isNaN(bytes)) return '—'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx += 1
  }
  return `${val >= 10 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`
}

export function computeQuotaPercent(
  used: number,
  limit: number | null | undefined,
): number | null {
  if (limit == null || limit <= 0) return null
  return Math.min(100, Math.round((used / limit) * 100))
}

export function daysUntilIso(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  return Math.ceil((ms - nowMs) / (24 * 60 * 60 * 1000))
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toISOString().slice(0, 10)
}

export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function localDatetimeToIso(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const d = new Date(trimmed)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

export function dateStrToUtcIso(dateStr: string): string | undefined {
  const trimmed = dateStr.trim()
  if (!trimmed) return undefined
  const parts = trimmed.split('-').map(Number)
  if (parts.length !== 3 || parts.some(Number.isNaN)) return undefined
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 23, 59, 59)).toISOString()
}

export function getAllowedLifecycleActions(
  status: TenantLifecycleStatus | undefined,
): TenantLifecycleAction[] {
  switch (status ?? 'formal') {
    case 'trial':
      return ['convert_to_formal', 'renew', 'freeze', 'archive']
    case 'formal':
      return ['renew', 'freeze', 'archive']
    case 'expired':
      return ['renew', 'freeze', 'archive']
    case 'frozen':
      return ['unfreeze', 'renew', 'archive']
    case 'archived':
    default:
      return []
  }
}

export function getOverrideWindowStatus(
  override: Pick<TenantModuleEntitlementOverridePublic, 'starts_at' | 'ends_at'>,
  nowMs: number = Date.now(),
): 'active' | 'scheduled' | 'expired' {
  if (override.starts_at) {
    const starts = Date.parse(override.starts_at)
    if (!Number.isNaN(starts) && starts > nowMs) return 'scheduled'
  }
  if (override.ends_at) {
    const ends = Date.parse(override.ends_at)
    if (!Number.isNaN(ends) && ends <= nowMs) return 'expired'
  }
  return 'active'
}

export function getGovernanceErrorMessage(
  error: unknown,
  t: (key: string) => string,
): string {
  if (error instanceof ApiError) {
    return error.message || t('common.retry')
  }
  return error instanceof Error ? error.message : t('common.retry')
}

export async function invalidateActorAccessCaches(
  queryClient: QueryClient,
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
): Promise<void> {
  if (!actorId) return
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: synapseQueryKey(actorId, tenantId, null, 'menus-me'),
    }),
    queryClient.invalidateQueries({
      queryKey: synapseQueryKey(actorId, tenantId, null, 'permissions-me'),
    }),
    queryClient.invalidateQueries({
      queryKey: synapseQueryKey(actorId, tenantId, null, 'workspaces'),
    }),
    queryClient.invalidateQueries({
      queryKey: synapseQueryKey(actorId, tenantId, null, 'tenants-me'),
    }),
  ])
}
