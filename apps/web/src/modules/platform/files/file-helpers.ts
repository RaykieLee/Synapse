import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export type FilesSearchParams = {
  keyword?: string
  storage_provider?: string
  is_public?: boolean
}

export function parseFilesSearch(
  search: Record<string, unknown>
): FilesSearchParams {
  const result: FilesSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (
    typeof search.storage_provider === 'string' &&
    search.storage_provider.trim()
  ) {
    result.storage_provider = search.storage_provider.trim()
  }
  if (typeof search.is_public === 'boolean') {
    result.is_public = search.is_public
  }
  return result
}

export function mergeFilesSearch(
  previous: FilesSearchParams,
  next: Partial<FilesSearchParams>
): FilesSearchParams {
  const merged: Record<string, unknown> = { ...previous, ...next }
  for (const key of ['keyword', 'storage_provider', 'is_public'] as const) {
    if (merged[key] === undefined || merged[key] === '') delete merged[key]
  }
  return merged as FilesSearchParams
}

export function formatFileSize(bytes: number | null | undefined): string {
  const size = Number(bytes ?? 0)
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = size
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${unitIndex === 0 ? value : value.toFixed(1)} ${units[unitIndex]}`
}

export const STORAGE_PROVIDERS = ['local', 's3'] as const
export type StorageProvider = (typeof STORAGE_PROVIDERS)[number]

export function isStorageProvider(value: string): value is StorageProvider {
  return (STORAGE_PROVIDERS as readonly string[]).includes(value)
}

export function parseAllowedExtensions(
  raw: string | null | undefined
): string[] {
  return (raw ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0)
}

export function joinAllowedExtensions(extensions: string[]): string {
  return extensions
    .map((item) => item.trim().toLowerCase())
    .filter(
      (item, index, array) => item.length > 0 && array.indexOf(item) === index
    )
    .join(',')
}

export function validateUploadConfig(draft: {
  max_size_mb: number
  presigned_url_expire_seconds: number
  allowed_extensions: string
}): string | null {
  if (
    !Number.isInteger(draft.max_size_mb) ||
    draft.max_size_mb < 1 ||
    draft.max_size_mb > 1024
  ) {
    return 'MAX_SIZE_RANGE'
  }
  if (
    !Number.isInteger(draft.presigned_url_expire_seconds) ||
    draft.presigned_url_expire_seconds < 60 ||
    draft.presigned_url_expire_seconds > 86_400
  ) {
    return 'EXPIRE_RANGE'
  }
  if (!parseAllowedExtensions(draft.allowed_extensions).length) {
    return 'EXTENSIONS_REQUIRED'
  }
  return null
}

export function storageChannelToDraft(channel: {
  name: string
  code: string
  provider?: string | null
  endpoint_url?: string | null
  region?: string | null
  bucket?: string | null
  access_key_id?: string | null
  secret_access_key?: string | null
  object_prefix?: string | null
  addressing_style?: string | null
  auto_create_bucket?: boolean
  is_default?: boolean
  is_active?: boolean
  remark?: string | null
}) {
  return {
    name: channel.name,
    code: channel.code,
    provider: channel.provider ?? 'local',
    endpoint_url: channel.endpoint_url ?? '',
    region: channel.region ?? '',
    bucket: channel.bucket ?? '',
    access_key_id: channel.access_key_id ?? '',
    secret_access_key: '',
    object_prefix: channel.object_prefix ?? '',
    addressing_style: channel.addressing_style ?? 'auto',
    auto_create_bucket: Boolean(channel.auto_create_bucket),
    is_default: Boolean(channel.is_default),
    is_active: channel.is_active !== false,
    remark: channel.remark ?? '',
  }
}

export function buildStorageChannelPayload(draft: {
  name: string
  code: string
  provider: string
  endpoint_url: string
  region: string
  bucket: string
  access_key_id: string
  secret_access_key: string
  object_prefix: string
  addressing_style: string
  auto_create_bucket: boolean
  is_default: boolean
  is_active: boolean
  remark: string
}) {
  const payload: Record<string, unknown> = {
    name: draft.name.trim(),
    code: draft.code.trim(),
    provider: draft.provider,
    endpoint_url: draft.endpoint_url.trim() || null,
    region: draft.region.trim() || null,
    bucket: draft.bucket.trim() || null,
    access_key_id: draft.access_key_id.trim() || null,
    object_prefix: draft.object_prefix.trim() || null,
    addressing_style: draft.addressing_style,
    auto_create_bucket: draft.auto_create_bucket,
    is_default: draft.is_default,
    is_active: draft.is_active,
    remark: draft.remark.trim() || null,
  }
  if (draft.secret_access_key.trim()) {
    payload.secret_access_key = draft.secret_access_key.trim()
  }
  return payload
}

export function filesQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: FilesSearchParams & { page?: number; page_size?: number }
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-files', params)
}

export function storageChannelsQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  params: Record<string, unknown> = {}
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-storage-channels',
    params
  )
}

export function getFileErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 409)
      return translate('files.error.channelCodeConflict')
    if (error.status === 400) {
      if (/default/i.test(error.message)) {
        return translate('files.error.defaultChannel')
      }
      if (/extension|unsupported/i.test(error.message)) {
        return translate('files.error.extensionNotAllowed')
      }
      if (/size|large/i.test(error.message)) {
        return translate('files.error.fileTooLarge')
      }
    }
    if (error.status === 403) return translate('files.error.forbidden')
    if (error.status === 404) return translate('files.error.notFound')
  }
  return translate('files.error.generic')
}
