import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export type NoticesSearchParams = {
  keyword?: string
  status?: string
}

export function parseNoticesSearch(
  search: Record<string, unknown>
): NoticesSearchParams {
  const result: NoticesSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (typeof search.status === 'string' && search.status.trim()) {
    result.status = search.status.trim()
  }
  return result
}

export const NOTICE_STATUSES = ['draft', 'published', 'withdrawn'] as const
export type NoticeStatus = (typeof NOTICE_STATUSES)[number]

export function isNoticeStatus(value: string): value is NoticeStatus {
  return (NOTICE_STATUSES as readonly string[]).includes(value)
}

export function noticeStatusTone(status: string | null | undefined): string {
  switch (status) {
    case 'published':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700'
    case 'withdrawn':
      return 'border-amber-200 bg-amber-50 text-amber-700'
    default:
      return 'border-slate-200 bg-slate-50 text-slate-600'
  }
}

export function extractTemplateVariables(content: string): string[] {
  const matches = content.match(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g) ?? []
  const names = matches.map((match) =>
    match.replace(/^\{\{\s*|\s*\}\}$/g, '').trim()
  )
  return Array.from(new Set(names))
}

export function renderTemplate(
  content: string,
  params: Record<string, string>
): string {
  return content.replace(
    /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
    (whole, name: string) => params[name] ?? whole
  )
}

export function noticesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: NoticesSearchParams & { page?: number; page_size?: number }
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-notices', params)
}

export function myMessagesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown>
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-my-messages',
    params
  )
}

export function siteMessageTemplatesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-site-message-templates',
    params
  )
}

export function siteMessagesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-site-messages',
    params
  )
}

export function getNoticesErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return translate('notices.error.conflict')
    if (error.status === 400) {
      if (/param/i.test(error.message)) {
        return translate('notices.error.templateParams')
      }
      if (/status|published|draft/i.test(error.message)) {
        return translate('notices.error.invalidStatus')
      }
    }
    if (error.status === 403) return translate('notices.error.forbidden')
    if (error.status === 404) return translate('notices.error.notFound')
  }
  return translate('notices.error.generic')
}
