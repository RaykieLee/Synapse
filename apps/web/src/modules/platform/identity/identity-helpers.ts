import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export const IDENTITY_PAGE_SIZES = [10, 20, 50] as const
export type IdentityPageSize = (typeof IDENTITY_PAGE_SIZES)[number]

export type IdentitySearchParams = {
  keyword?: string
  social_type?: string
  login_enabled?: 'enabled' | 'disabled'
  sync_enabled?: 'enabled' | 'disabled'
  last_sync_status?: string
  page?: number
  page_size?: IdentityPageSize
}

export type ExternalAccountsSearchParams = {
  keyword?: string
  connection_id?: string
  status?: string
  page?: number
  page_size?: IdentityPageSize
}

function normalizedSearch(search: Record<string, unknown>) {
  const result: Record<string, string | number> = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  for (const key of [
    'social_type',
    'last_sync_status',
    'connection_id',
    'status',
  ]) {
    if (typeof search[key] === 'string' && search[key].trim()) {
      result[key] = search[key].trim()
    }
  }
  if (
    search.login_enabled === 'enabled' ||
    search.login_enabled === 'disabled'
  ) {
    result.login_enabled = search.login_enabled
  }
  if (search.sync_enabled === 'enabled' || search.sync_enabled === 'disabled') {
    result.sync_enabled = search.sync_enabled
  }
  const page = Number(search.page)
  if (Number.isInteger(page) && page > 1) result.page = page
  const pageSize = Number(search.page_size)
  if (IDENTITY_PAGE_SIZES.includes(pageSize as IdentityPageSize)) {
    result.page_size = pageSize
  }
  return result
}

export function parseIdentitySearch(
  search: Record<string, unknown>
): IdentitySearchParams {
  return normalizedSearch(search) as IdentitySearchParams
}

export function parseExternalAccountsSearch(
  search: Record<string, unknown>
): ExternalAccountsSearchParams {
  return normalizedSearch(search) as ExternalAccountsSearchParams
}

export function mergeIdentitySearch<T extends Record<string, unknown>>(
  previous: T,
  next: Partial<T>
): T {
  const merged: Record<string, unknown> = { ...previous, ...next }
  if ('page' in next && next.page === 1) delete merged.page
  return normalizedSearch(merged) as T
}

export function identityListPrefixKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'external-identity-connections'
  )
}

export function identityListKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: IdentitySearchParams
) {
  return [...identityListPrefixKey(actorId, tenantId), params] as const
}

export function identityDetailKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  connectionId: string
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'external-identity-connection',
    connectionId
  )
}

export function identityRunsPrefixKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  connectionId: string
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'external-identity-runs',
    connectionId
  )
}

export function identityRunsKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  connectionId: string,
  page: number
) {
  return [
    ...identityRunsPrefixKey(actorId, tenantId, connectionId),
    page,
  ] as const
}

export function identityRunKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  connectionId: string,
  runId: string
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'external-identity-run',
    connectionId,
    runId
  )
}

export function externalAccountsPrefixKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined
) {
  return synapseQueryKey(actorId, tenantId, null, 'external-identity-accounts')
}

export function externalAccountsKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: ExternalAccountsSearchParams
) {
  return [...externalAccountsPrefixKey(actorId, tenantId), params] as const
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function getIdentityErrorMessage(
  error: unknown,
  translate: (key: string) => string,
  fallbackKey = 'identity.errors.generic'
): string {
  if (error instanceof ApiError) {
    const codeKey = `identity.errors.${error.code}`
    const translated = translate(codeKey)
    if (translated !== codeKey) return translated
    if (error.status === 403) return translate('identity.errors.forbidden')
    if (error.status === 404) return translate('identity.errors.notFound')
  }
  return translate(fallbackKey)
}

export function isActiveSyncStatus(status: string | null | undefined): boolean {
  return Boolean(
    status &&
    ['queued', 'pending', 'running', 'collecting', 'applying'].includes(status)
  )
}

export function formatIdentityTimestamp(
  value: string | null | undefined
): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}
