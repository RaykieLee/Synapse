import { apiRequest } from '@/lib/api-client'

export type DirectoryObjectType = 'user' | 'department' | 'post'

export interface DirectorySource {
  id: string
  connection_id: string
  connection_name: string
  object_type: DirectoryObjectType
  external_id: string
  internal_id: string | null
  identity_id: string | null
  user_no: string | null
  external_username: string | null
  email: string | null
  display_name: string | null
  external_enabled: boolean
  source_managed: boolean
  status: string
  reason_code: string | null
  last_seen_at: string | null
}

export interface DirectoryMetadata {
  items: DirectorySource[]
}

export interface DirectoryUserDetail {
  user_id: string
  departments: DirectorySource[]
  posts: DirectorySource[]
}

export function getDirectoryMetadata(
  objectType: DirectoryObjectType,
  internalIds: string[]
): Promise<DirectoryMetadata> {
  return apiRequest<DirectoryMetadata>('/social/directory/metadata', {
    query: { object_type: objectType, internal_ids: internalIds.join(',') },
  })
}

export function getDirectoryUserDetail(
  userId: string
): Promise<DirectoryUserDetail> {
  return apiRequest<DirectoryUserDetail>(`/social/directory/users/${userId}`)
}

export function listDirectoryConnections(): Promise<
  Array<{ id: string; name: string }>
> {
  return apiRequest('/social/directory/connections')
}
