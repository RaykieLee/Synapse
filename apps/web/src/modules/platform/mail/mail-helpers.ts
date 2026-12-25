import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export const MAIL_SEND_STATUSES = ['pending', 'success', 'failed'] as const
export type MailSendStatus = (typeof MAIL_SEND_STATUSES)[number]

export function isMailSendStatus(value: string): value is MailSendStatus {
  return (MAIL_SEND_STATUSES as readonly string[]).includes(value)
}

export function mailStatusTone(status: string | null | undefined): string {
  switch (status) {
    case 'success':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700'
    case 'failed':
      return 'border-rose-200 bg-rose-50 text-rose-700'
    default:
      return 'border-slate-200 bg-slate-50 text-slate-600'
  }
}

export function mailAccountToDraft(account: {
  name: string
  code: string
  email: string
  username?: string | null
  password?: string | null
  host: string
  port?: number | null
  ssl_enable?: boolean
  starttls_enable?: boolean
  is_default?: boolean
  is_active?: boolean
  remark?: string | null
}) {
  return {
    name: account.name,
    code: account.code,
    email: account.email,
    username: account.username ?? '',
    password: '',
    host: account.host,
    port: String(account.port ?? 465),
    ssl_enable: account.ssl_enable !== false,
    starttls_enable: Boolean(account.starttls_enable),
    is_default: Boolean(account.is_default),
    is_active: account.is_active !== false,
    remark: account.remark ?? '',
  }
}

export function buildMailAccountPayload(draft: {
  name: string
  code: string
  email: string
  username: string
  password: string
  host: string
  port: string
  ssl_enable: boolean
  starttls_enable: boolean
  is_default: boolean
  is_active: boolean
  remark: string
}) {
  const payload: Record<string, unknown> = {
    name: draft.name.trim(),
    code: draft.code.trim(),
    email: draft.email.trim(),
    username: draft.username.trim() || null,
    host: draft.host.trim(),
    port: Number(draft.port) || 465,
    ssl_enable: draft.ssl_enable,
    starttls_enable: draft.starttls_enable,
    is_default: draft.is_default,
    is_active: draft.is_active,
    remark: draft.remark.trim() || null,
  }
  if (draft.password.trim()) {
    payload.password = draft.password
  }
  return payload
}

export function extractMailTemplateVariables(content: string): string[] {
  const matches = content.match(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g) ?? []
  const names = matches.map((match) =>
    match.replace(/^\{\{\s*|\s*\}\}$/g, '').trim()
  )
  return Array.from(new Set(names))
}

export function validateMailAccountDraft(draft: {
  name: string
  code: string
  email: string
  host: string
  port: string
}): string | null {
  if (!draft.name.trim()) return 'NAME_REQUIRED'
  if (!draft.code.trim()) return 'CODE_REQUIRED'
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.email.trim()))
    return 'EMAIL_INVALID'
  const host = draft.host.trim()
  if (!host) return 'HOST_REQUIRED'
  if (host.includes('://') || /[\s/?#]/.test(host)) return 'HOST_INVALID'
  const port = Number(draft.port)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return 'PORT_RANGE'
  }
  return null
}

export function mailAccountsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-mail-accounts',
    params
  )
}

export function mailTemplatesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-mail-templates',
    params
  )
}

export function mailLogsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-mail-logs', params)
}

export function getMailErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return translate('mail.error.conflict')
    if (error.status === 400) {
      if (/param/i.test(error.message))
        return translate('mail.error.templateParams')
      if (/default/i.test(error.message))
        return translate('mail.error.defaultAccount')
    }
    if (error.status === 403) return translate('mail.error.forbidden')
    if (error.status === 404) return translate('mail.error.notFound')
  }
  return translate('mail.error.generic')
}
