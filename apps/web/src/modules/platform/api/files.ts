import type {
  FileAssetPublic,
  FileAssetsPublic,
  FileDownloadUrl,
  FileStorageChannelCreate,
  FileStorageChannelPublic,
  FileStorageChannelsPublic,
  FileStorageChannelUpdate,
  StorageConfigPublic,
  UploadConfigPublic,
  UploadConfigUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListFilesQuery = {
  page?: number
  page_size?: number
  keyword?: string
  storage_provider?: string
  is_public?: boolean
}

export function listFiles(
  query: ListFilesQuery = {}
): Promise<FileAssetsPublic> {
  return apiRequest<FileAssetsPublic>('/files', { query: { ...query } })
}

export function uploadFile(
  file: File,
  isPublic: boolean
): Promise<FileAssetPublic> {
  const form = new FormData()
  form.append('file', file)
  form.append('is_public', String(isPublic))
  return apiRequest<FileAssetPublic>('/files/upload', {
    method: 'POST',
    body: form,
  })
}

export function getFileDownloadUrl(fileId: string): Promise<FileDownloadUrl> {
  return apiRequest<FileDownloadUrl>(
    `/files/${encodeURIComponent(fileId)}/download-url`
  )
}

export function deleteFile(fileId: string): Promise<void> {
  return apiRequest<void>(`/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
  })
}

export type ListStorageChannelsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  provider?: string
  is_active?: boolean
}

export function listStorageChannels(
  query: ListStorageChannelsQuery = {}
): Promise<FileStorageChannelsPublic> {
  return apiRequest<FileStorageChannelsPublic>('/files/storage-channels', {
    query: { ...query },
  })
}

export function getStorageConfig(): Promise<StorageConfigPublic> {
  return apiRequest<StorageConfigPublic>('/files/storage-config')
}

export function createStorageChannel(
  body: FileStorageChannelCreate
): Promise<FileStorageChannelPublic> {
  return apiRequest<FileStorageChannelPublic>('/files/storage-channels', {
    method: 'POST',
    body,
  })
}

export function updateStorageChannel(
  channelId: string,
  body: FileStorageChannelUpdate
): Promise<FileStorageChannelPublic> {
  return apiRequest<FileStorageChannelPublic>(
    `/files/storage-channels/${encodeURIComponent(channelId)}`,
    { method: 'PATCH', body }
  )
}

export function testStorageChannel(
  channelId: string
): Promise<{ message: string }> {
  return apiRequest<{ message: string }>(
    `/files/storage-channels/${encodeURIComponent(channelId)}/test`,
    { method: 'POST' }
  )
}

export function deleteStorageChannel(channelId: string): Promise<void> {
  return apiRequest<void>(
    `/files/storage-channels/${encodeURIComponent(channelId)}`,
    { method: 'DELETE' }
  )
}

export function getUploadConfig(): Promise<UploadConfigPublic> {
  return apiRequest<UploadConfigPublic>('/files/upload-config')
}

export function updateUploadConfig(
  body: UploadConfigUpdate
): Promise<UploadConfigPublic> {
  return apiRequest<UploadConfigPublic>('/files/upload-config', {
    method: 'PATCH',
    body,
  })
}
