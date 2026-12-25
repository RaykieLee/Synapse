import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export const SMS_PROVIDERS = ['debug', 'aliyun', 'tencent'] as const
export type SmsProvider = (typeof SMS_PROVIDERS)[number]

export function smsChannelToDraft(channel: {
  name: string
  code: string
  provider?: string | null
  signature: string
  api_key?: string | null
  api_secret?: string | null
  callback_url?: string | null
  is_default?: boolean
  is_active?: boolean
  remark?: string | null
}) {
  return {
    name: channel.name,
    code: channel.code,
    provider: channel.provider ?? 'debug',
    signature: channel.signature,
    api_key: channel.api_key ?? '',
    api_secret: '',
    callback_url: channel.callback_url ?? '',
    is_default: Boolean(channel.is_default),
    is_active: channel.is_active !== false,
    remark: channel.remark ?? '',
  }
}

export function buildSmsChannelPayload(draft: {
  name: string
  code: string
  provider: string
  signature: string
  api_key: string
  api_secret: string
  callback_url: string
  is_default: boolean
  is_active: boolean
  remark: string
}) {
  const payload: Record<string, unknown> = {
    name: draft.name.trim(),
    code: draft.code.trim(),
    provider: draft.provider,
    signature: draft.signature.trim(),
    api_key: draft.api_key.trim() || null,
    callback_url: draft.callback_url.trim() || null,
    is_default: draft.is_default,
    is_active: draft.is_active,
    remark: draft.remark.trim() || null,
  }
  if (draft.api_secret.trim()) {
    payload.api_secret = draft.api_secret.trim()
  }
  return payload
}

export function extractSmsTemplateVariables(content: string): string[] {
  const matches = content.match(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g) ?? []
  const names = matches.map((match) =>
    match.replace(/^\{\{\s*|\s*\}\}$/g, '').trim()
  )
  return Array.from(new Set(names))
}

export function smsStatusTone(status: string | null | undefined): string {
  switch (status) {
    case 'success':
    case 'delivered':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700'
    case 'failed':
      return 'border-rose-200 bg-rose-50 text-rose-700'
    default:
      return 'border-slate-200 bg-slate-50 text-slate-600'
  }
}

export function validateSmsChannelDraft(draft: {
  name: string
  code: string
  signature: string
}): string | null {
  if (!draft.name.trim()) return 'NAME_REQUIRED'
  if (!draft.code.trim()) return 'CODE_REQUIRED'
  if (!draft.signature.trim()) return 'SIGNATURE_REQUIRED'
  return null
}

export function smsChannelsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-sms-channels',
    params
  )
}

export function smsTemplatesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-sms-templates',
    params
  )
}

export function smsLogsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-sms-logs', params)
}

export function getSmsErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return translate('sms.error.conflict')
    if (error.status === 400) {
      if (/provider/i.test(error.message)) {
        return translate('sms.error.unsupportedProvider')
      }
      if (/param/i.test(error.message)) {
        return translate('sms.error.templateParams')
      }
      if (/default/i.test(error.message)) {
        return translate('sms.error.defaultChannel')
      }
    }
    if (error.status === 403) return translate('sms.error.forbidden')
    if (error.status === 404) return translate('sms.error.notFound')
  }
  return translate('sms.error.generic')
}
