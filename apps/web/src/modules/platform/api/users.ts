import type {
  Message,
  PostPublic,
  RolePublic,
  UpdatePassword,
  UserCreate,
  UserMfaDisable,
  UserMfaEnable,
  UserMfaEnableResult,
  UserMfaSetup,
  UserMfaStatus,
  UserPostUpdate,
  UserPublic,
  UserRoleUpdate,
  UsersPublic,
  UserUpdate,
  UserUpdateMe,
} from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { API_BASE_URL, apiRequest, parseErrorEnvelope } from '@/lib/api-client'

export const AVATAR_MAX_SIZE_BYTES = 5 * 1024 * 1024
export const AVATAR_ACCEPTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
])
export const AVATAR_ACCEPTED_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
])

export type AvatarValidationError = 'empty' | 'type' | 'size'

export function validateAvatarFile(
  file: Pick<File, 'name' | 'type' | 'size'>
): AvatarValidationError | null {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return 'empty'
  }
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  const mime = file.type.trim().toLowerCase()
  const extValid = AVATAR_ACCEPTED_EXTENSIONS.has(extension)
  const mimeValid = !mime || AVATAR_ACCEPTED_MIME_TYPES.has(mime)
  if (!extValid || !mimeValid) {
    return 'type'
  }
  if (file.size > AVATAR_MAX_SIZE_BYTES) {
    return 'size'
  }
  return null
}

export function getMe(): Promise<UserPublic> {
  return apiRequest<UserPublic>('/users/me')
}

export function updateMe(body: UserUpdateMe): Promise<UserPublic> {
  return apiRequest<UserPublic>('/users/me', {
    method: 'PATCH',
    body,
  })
}

export function uploadMyAvatar(file: File): Promise<UserPublic> {
  const formData = new FormData()
  formData.append('file', file)
  return apiRequest<UserPublic>('/files/avatar', {
    method: 'POST',
    body: formData,
  })
}

export function deleteMyAvatar(): Promise<UserPublic> {
  return apiRequest<UserPublic>('/files/avatar', {
    method: 'DELETE',
  })
}

export function updateMyPassword(body: UpdatePassword): Promise<Message> {
  return apiRequest<Message>('/users/me/password', {
    method: 'PATCH',
    body,
  })
}

export function getMyMfaStatus(): Promise<UserMfaStatus> {
  return apiRequest<UserMfaStatus>('/users/me/mfa')
}

export function setupMyMfa(): Promise<UserMfaSetup> {
  return apiRequest<UserMfaSetup>('/users/me/mfa/setup', {
    method: 'POST',
  })
}

export function enableMyMfa(body: UserMfaEnable): Promise<UserMfaEnableResult> {
  return apiRequest<UserMfaEnableResult>('/users/me/mfa/enable', {
    method: 'POST',
    body,
  })
}

export function disableMyMfa(body: UserMfaDisable): Promise<Message> {
  return apiRequest<Message>('/users/me/mfa/disable', {
    method: 'POST',
    body,
  })
}

// Tenant User Administration (/users, tenant-scoped, no X-Workspace-ID)
export type ListUsersQuery = {
  page?: number
  page_size?: number
  keyword?: string
  department_id?: string
  connection_id?: string
  include_inactive_memberships?: boolean
  is_active?: boolean
}

export function listUsers(query: ListUsersQuery = {}): Promise<UsersPublic> {
  return apiRequest<UsersPublic>('/users', {
    query: { ...query },
  })
}

export function createUser(body: UserCreate): Promise<UserPublic> {
  return apiRequest<UserPublic>('/users', {
    method: 'POST',
    body,
  })
}

export function updateUser(
  userId: string,
  body: UserUpdate
): Promise<UserPublic> {
  return apiRequest<UserPublic>(`/users/${userId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteUser(userId: string): Promise<void> {
  return apiRequest<void>(`/users/${userId}`, {
    method: 'DELETE',
  })
}

export function resetUserMfa(userId: string): Promise<Message> {
  return apiRequest<Message>(`/users/${userId}/mfa/reset`, {
    method: 'POST',
  })
}

export function getUserRoles(userId: string): Promise<RolePublic[]> {
  return apiRequest<RolePublic[]>(`/users/${userId}/roles`)
}

export function updateUserRoles(
  userId: string,
  body: UserRoleUpdate
): Promise<string[]> {
  return apiRequest<string[]>(`/users/${userId}/roles`, {
    method: 'PUT',
    body,
  })
}

export function getUserPosts(userId: string): Promise<PostPublic[]> {
  return apiRequest<PostPublic[]>(`/users/${userId}/posts`)
}

export function updateUserPosts(
  userId: string,
  body: UserPostUpdate
): Promise<string[]> {
  return apiRequest<string[]>(`/users/${userId}/posts`, {
    method: 'PUT',
    body,
  })
}

export type CsvImportResult = {
  total: number
  success: number
  failed: number
  errors: Array<{ row: number; error: string }>
}

export function importUsersCsv(file: File): Promise<CsvImportResult> {
  const formData = new FormData()
  formData.append('file', file)
  return apiRequest<CsvImportResult>('/users/import', {
    method: 'POST',
    body: formData,
  })
}

async function fetchCsvBlob(path: string, filename: string): Promise<void> {
  const token = useAuthStore.getState().accessToken
  const headers = new Headers()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  const response = await fetch(`${API_BASE_URL}${path}`, { headers })
  if (!response.ok) {
    const parsed = await response.json().catch(() => null)
    throw parseErrorEnvelope(response.status, parsed)
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function exportUsersCsv(): Promise<void> {
  return fetchCsvBlob('/users/export', 'users.csv')
}

export function downloadUserImportTemplateCsv(): Promise<void> {
  return fetchCsvBlob('/users/import-template', 'users-import-template.csv')
}
