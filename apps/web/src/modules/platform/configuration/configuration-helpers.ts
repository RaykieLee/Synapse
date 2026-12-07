import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export type SettingsSearchParams = {
  keyword?: string
  group?: string
}

type SettingsQueryParams = SettingsSearchParams & {
  page?: number
  page_size?: number
  facet?: string
}

export type SettingDraft = {
  name: string
  value: string
  value_type: string
  group: string
  description: string
  is_public: boolean
}

export const SETTING_VALUE_TYPES = [
  'string',
  'number',
  'boolean',
  'json',
] as const
export type SettingValueType = (typeof SETTING_VALUE_TYPES)[number]

export function parseSettingsSearch(
  search: Record<string, unknown>
): SettingsSearchParams {
  const result: SettingsSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (typeof search.group === 'string' && search.group.trim()) {
    result.group = search.group.trim()
  }
  return result
}

export function mergeSettingsSearch(
  previous: SettingsSearchParams,
  next: Partial<SettingsSearchParams>
): SettingsSearchParams {
  const merged: Record<string, unknown> = { ...previous, ...next }
  for (const key of ['keyword', 'group'] as const) {
    if (merged[key] === undefined || merged[key] === '') delete merged[key]
  }
  return merged as SettingsSearchParams
}

export function settingToDraft(setting: {
  name: string
  value?: string | null
  value_type?: string
  group?: string
  description?: string | null
  is_public?: boolean
}): SettingDraft {
  return {
    name: setting.name,
    value: setting.value ?? '',
    value_type: setting.value_type ?? 'string',
    group: setting.group ?? '',
    description: setting.description ?? '',
    is_public: Boolean(setting.is_public),
  }
}

export function validateSettingDraft(draft: SettingDraft): string | null {
  if (!draft.name.trim()) return 'NAME_REQUIRED'
  if (draft.value_type === 'json') {
    try {
      JSON.parse(draft.value)
    } catch {
      return 'VALUE_INVALID_JSON'
    }
  }
  if (
    draft.value_type === 'number' &&
    draft.value.trim() &&
    Number.isNaN(Number(draft.value))
  ) {
    return 'VALUE_INVALID_NUMBER'
  }
  if (
    draft.value_type === 'boolean' &&
    !['true', 'false', ''].includes(draft.value.trim().toLowerCase())
  ) {
    return 'VALUE_INVALID_BOOLEAN'
  }
  return null
}

export function maskSettingValue(setting: {
  is_public?: boolean
  is_system?: boolean
  key: string
  value?: string | null
}): string {
  const sensitive = /secret|password|token|key|credential/i.test(setting.key)
  if (!sensitive) return setting.value ?? ''
  return setting.value ? '••••••••' : ''
}

export function isSensitiveSettingKey(key: string): boolean {
  return /secret|password|token|key|credential/i.test(key)
}

export function dictionariesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-dictionary-types')
}

export function dictionaryItemsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  typeId: string,
  ...rest: Array<string | number | boolean | null | undefined>
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-dictionary-items',
    typeId,
    ...rest
  )
}

export function settingsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: SettingsQueryParams
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-settings', params)
}

export function settingsQueryPrefix(
  actorId: string | null | undefined,
  tenantId: string | null | undefined
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-settings')
}

export function getConfigurationErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 409) {
      if (/value/i.test(error.message)) {
        return translate('configuration.error.itemValueConflict')
      }
      return translate('configuration.error.typeCodeConflict')
    }
    if (error.status === 400) {
      if (/items/i.test(error.message)) {
        return translate('configuration.error.typeHasItems')
      }
      if (/json/i.test(error.message)) {
        return translate('configuration.error.valueInvalidJson')
      }
    }
    if (error.status === 403) return translate('configuration.error.forbidden')
    if (error.status === 404) return translate('configuration.error.notFound')
  }
  return translate('configuration.error.generic')
}
