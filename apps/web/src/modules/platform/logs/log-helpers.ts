import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export const LOGIN_LOG_STATUSES = ['success', 'failure'] as const
export type LoginLogStatus = (typeof LOGIN_LOG_STATUSES)[number]

export const LOG_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type LogMethod = (typeof LOG_METHODS)[number]

export type LoginLogsSearchParams = {
  keyword?: string
  status?: LoginLogStatus
  created_from?: string
  created_to?: string
}

export type OperationLogsSearchParams = {
  keyword?: string
  method?: LogMethod
  status_code?: number
  created_from?: string
  created_to?: string
}

export function isLogMethod(value: unknown): value is LogMethod {
  return (
    typeof value === 'string' &&
    (LOG_METHODS as readonly string[]).includes(value)
  )
}

export function isLoginLogStatus(value: unknown): value is LoginLogStatus {
  return (
    typeof value === 'string' &&
    (LOGIN_LOG_STATUSES as readonly string[]).includes(value)
  )
}

export function parseLoginLogsSearch(
  search: Record<string, unknown>
): LoginLogsSearchParams {
  const result: LoginLogsSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (isLoginLogStatus(search.status)) {
    result.status = search.status
  }
  if (typeof search.created_from === 'string' && search.created_from.trim()) {
    result.created_from = search.created_from.trim()
  }
  if (typeof search.created_to === 'string' && search.created_to.trim()) {
    result.created_to = search.created_to.trim()
  }
  return result
}

export function mergeLoginLogsSearch(
  previous: LoginLogsSearchParams,
  next: Partial<LoginLogsSearchParams>
): LoginLogsSearchParams {
  const merged: Record<string, unknown> = { ...previous, ...next }
  for (const key of [
    'keyword',
    'status',
    'created_from',
    'created_to',
  ] as const) {
    const val = merged[key]
    if (val === undefined || val === null || val === '') {
      delete merged[key]
    }
  }
  return merged as LoginLogsSearchParams
}

export function parseOperationLogsSearch(
  search: Record<string, unknown>
): OperationLogsSearchParams {
  const result: OperationLogsSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (isLogMethod(search.method)) {
    result.method = search.method
  }
  if (
    typeof search.status_code === 'number' &&
    Number.isFinite(search.status_code)
  ) {
    result.status_code = search.status_code
  }
  if (typeof search.created_from === 'string' && search.created_from.trim()) {
    result.created_from = search.created_from.trim()
  }
  if (typeof search.created_to === 'string' && search.created_to.trim()) {
    result.created_to = search.created_to.trim()
  }
  return result
}

export function mergeOperationLogsSearch(
  previous: OperationLogsSearchParams,
  next: Partial<OperationLogsSearchParams>
): OperationLogsSearchParams {
  const merged: Record<string, unknown> = { ...previous, ...next }
  for (const key of [
    'keyword',
    'method',
    'status_code',
    'created_from',
    'created_to',
  ] as const) {
    const val = merged[key]
    if (val === undefined || val === null || val === '') {
      delete merged[key]
    }
  }
  return merged as OperationLogsSearchParams
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '—'
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

export type StatusCodeTone = 'success' | 'warning' | 'danger' | 'neutral'

export function statusCodeTone(
  code: number | null | undefined
): StatusCodeTone {
  if (code === null || code === undefined || Number.isNaN(code)) {
    return 'neutral'
  }
  if (code < 300) return 'success'
  if (code < 500) return 'warning'
  return 'danger'
}

export function statusCodeBadgeClass(code: number | null | undefined): string {
  switch (statusCodeTone(code)) {
    case 'success':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
    case 'warning':
      return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300'
    case 'danger':
      return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300'
    default:
      return 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
  }
}

export function methodTone(method: string | null | undefined): string {
  switch ((method ?? '').toUpperCase()) {
    case 'GET':
      return 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300'
    case 'POST':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
    case 'PUT':
    case 'PATCH':
      return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300'
    case 'DELETE':
      return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300'
    default:
      return ''
  }
}

export function formatLogDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

export function toBoundaryIso(
  dateStr: string | undefined,
  boundary: 'start' | 'end'
): string | undefined {
  if (!dateStr) return undefined
  if (dateStr.includes('T')) return dateStr
  return boundary === 'start' ? `${dateStr}T00:00:00` : `${dateStr}T23:59:59`
}

export function loginLogsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(actorId, tenantId, null, 'login-logs', params)
}

export function operationLogsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(actorId, tenantId, null, 'operation-logs', params)
}

export function getLogsErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return translate('logs.error.forbidden')
    if (error.status === 404) return translate('logs.error.notFound')
  }
  return translate('logs.error.generic')
}
