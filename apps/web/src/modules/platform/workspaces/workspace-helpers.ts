import type { QueryClient } from '@tanstack/react-query'
import type {
  WorkspaceMemberPublic,
  WorkspacePublic,
  WorkspaceRole,
  WorkspaceStatus,
} from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey, workspaceQueryPrefix } from '@/lib/query-keys'
import {
  clearRecentWorkspaceId,
  getRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'

export const WORKSPACE_SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/

export const WORKSPACE_PAGE_SIZES = [10, 20, 50] as const
export type WorkspacePageSize = (typeof WORKSPACE_PAGE_SIZES)[number]

export type MemberStatusFilter = 'all' | 'active' | 'suspended' | 'removed'

export interface WorkspacesSearchParams {
  keyword?: string
  include_archived?: boolean
  page?: number
  page_size?: WorkspacePageSize
}

export interface WorkspaceMembersSearchParams {
  keyword?: string
  status?: MemberStatusFilter
  page?: number
  page_size?: WorkspacePageSize
}

export interface WorkspaceIconOption {
  value: string
  labelKey: string
}

export const WORKSPACE_ICON_OPTIONS: readonly WorkspaceIconOption[] = [
  { value: 'lucide:layers', labelKey: 'workspaces.icon.layers' },
  { value: 'lucide:rocket', labelKey: 'workspaces.icon.rocket' },
  { value: 'lucide:folder', labelKey: 'workspaces.icon.folder' },
  { value: 'lucide:building-2', labelKey: 'workspaces.icon.building-2' },
  {
    value: 'lucide:briefcase-business',
    labelKey: 'workspaces.icon.briefcase-business',
  },
  { value: 'lucide:package', labelKey: 'workspaces.icon.package' },
  { value: 'lucide:database', labelKey: 'workspaces.icon.database' },
  { value: 'lucide:shield', labelKey: 'workspaces.icon.shield' },
  { value: 'lucide:book-open', labelKey: 'workspaces.icon.book-open' },
  {
    value: 'lucide:clipboard-list',
    labelKey: 'workspaces.icon.clipboard-list',
  },
  {
    value: 'lucide:messages-square',
    labelKey: 'workspaces.icon.messages-square',
  },
  {
    value: 'lucide:layout-template',
    labelKey: 'workspaces.icon.layout-template',
  },
] as const

const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  owner: 4,
  admin: 3,
  member: 2,
  viewer: 1,
}

export function deriveWorkspaceSlug(name: string): string {
  const normalized = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '')
  return normalized
}

export function isValidWorkspaceSlug(slug: string): boolean {
  return WORKSPACE_SLUG_REGEX.test(slug.trim().toLowerCase())
}

export function parseWorkspacesSearch(
  search: Record<string, unknown>,
): WorkspacesSearchParams {
  const result: WorkspacesSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (
    search.include_archived === true ||
    search.include_archived === 'true' ||
    search.include_archived === '1'
  ) {
    result.include_archived = true
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if (
    sizeNum === 10 ||
    sizeNum === 20 ||
    sizeNum === 50
  ) {
    if (sizeNum !== 20) {
      result.page_size = sizeNum
    }
  }
  return result
}

const VALID_MEMBER_STATUSES = new Set<MemberStatusFilter>([
  'all',
  'active',
  'suspended',
  'removed',
])

export function parseWorkspaceMembersSearch(
  search: Record<string, unknown>,
): WorkspaceMembersSearchParams {
  const result: WorkspaceMembersSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (
    typeof search.status === 'string' &&
    VALID_MEMBER_STATUSES.has(search.status as MemberStatusFilter) &&
    search.status !== 'all'
  ) {
    result.status = search.status as MemberStatusFilter
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if (sizeNum === 10 || sizeNum === 20 || sizeNum === 50) {
    if (sizeNum !== 20) {
      result.page_size = sizeNum
    }
  }
  return result
}

export function mergeWorkspacesSearch(
  current: WorkspacesSearchParams,
  next: Partial<WorkspacesSearchParams>,
): WorkspacesSearchParams {
  const merged: WorkspacesSearchParams = {
    keyword: 'keyword' in next ? next.keyword : current.keyword,
    include_archived:
      'include_archived' in next
        ? next.include_archived
        : current.include_archived,
    page: 'page' in next ? next.page : current.page,
    page_size: 'page_size' in next ? next.page_size : current.page_size,
  }
  const clean: WorkspacesSearchParams = {}
  if (merged.keyword && merged.keyword.trim()) {
    clean.keyword = merged.keyword.trim()
  }
  if (merged.include_archived) {
    clean.include_archived = true
  }
  if (merged.page && merged.page > 1) {
    clean.page = merged.page
  }
  if (merged.page_size && merged.page_size !== 20) {
    clean.page_size = merged.page_size
  }
  return clean
}

export function mergeWorkspaceMembersSearch(
  current: WorkspaceMembersSearchParams,
  next: Partial<WorkspaceMembersSearchParams>,
): WorkspaceMembersSearchParams {
  const merged: WorkspaceMembersSearchParams = {
    keyword: 'keyword' in next ? next.keyword : current.keyword,
    status: 'status' in next ? next.status : current.status,
    page: 'page' in next ? next.page : current.page,
    page_size: 'page_size' in next ? next.page_size : current.page_size,
  }
  const clean: WorkspaceMembersSearchParams = {}
  if (merged.keyword && merged.keyword.trim()) {
    clean.keyword = merged.keyword.trim()
  }
  if (
    merged.status &&
    VALID_MEMBER_STATUSES.has(merged.status) &&
    merged.status !== 'all'
  ) {
    clean.status = merged.status
  }
  if (merged.page && merged.page > 1) {
    clean.page = merged.page
  }
  if (merged.page_size && merged.page_size !== 20) {
    clean.page_size = merged.page_size
  }
  return clean
}

// Role & action gating helpers (aligned with backend contract & UX spec §3)

export function canManageWorkspace(
  role: WorkspaceRole | null | undefined,
): boolean {
  return role === 'owner' || role === 'admin'
}

export function canEditWorkspace(
  workspace: Pick<WorkspacePublic, 'my_role' | 'status'>,
): boolean {
  return canManageWorkspace(workspace.my_role) && workspace.status === 'active'
}

export function canArchiveWorkspace(
  workspace: Pick<WorkspacePublic, 'my_role' | 'status'>,
): boolean {
  return canManageWorkspace(workspace.my_role) && workspace.status === 'active'
}

export function canRestoreWorkspace(
  workspace: Pick<WorkspacePublic, 'my_role' | 'status'>,
): boolean {
  return (
    canManageWorkspace(workspace.my_role) && workspace.status === 'archived'
  )
}

export function canManageMembers(
  workspace: Pick<WorkspacePublic, 'my_role' | 'status'>,
): boolean {
  return canManageWorkspace(workspace.my_role) && workspace.status === 'active'
}

export function canTransferOwnership(
  workspace: Pick<WorkspacePublic, 'my_role' | 'status'>,
): boolean {
  return workspace.my_role === 'owner' && workspace.status === 'active'
}

export function getAssignableRoles(
  actorRole: WorkspaceRole | null | undefined,
): WorkspaceRole[] {
  if (actorRole === 'owner') {
    return ['owner', 'admin', 'member', 'viewer']
  }
  if (actorRole === 'admin') {
    return ['admin', 'member', 'viewer']
  }
  return []
}

export function isRoleDemotion(
  fromRole: WorkspaceRole,
  toRole: WorkspaceRole,
): boolean {
  return ROLE_WEIGHT[toRole] < ROLE_WEIGHT[fromRole]
}

export function isLastActiveOwner(
  member: Pick<WorkspaceMemberPublic, 'role' | 'status'>,
  activeOwnerCount: number | undefined,
): boolean {
  return (
    member.role === 'owner' &&
    member.status === 'active' &&
    (activeOwnerCount ?? 0) <= 1
  )
}

export interface MemberActionPermission {
  allowed: boolean
  reason?: 'archived' | 'forbidden' | 'last_owner' | 'removed'
}

export function canModifyWorkspaceMember(params: {
  actorRole: WorkspaceRole
  workspaceStatus: WorkspaceStatus
  member: Pick<WorkspaceMemberPublic, 'role' | 'status'>
  activeOwnerCount: number | undefined
  action: 'role' | 'suspend' | 'reactivate' | 'remove'
}): MemberActionPermission {
  const { actorRole, workspaceStatus, member, activeOwnerCount, action } =
    params
  if (workspaceStatus !== 'active') {
    return { allowed: false, reason: 'archived' }
  }
  if (!canManageWorkspace(actorRole)) {
    return { allowed: false, reason: 'forbidden' }
  }
  if (actorRole !== 'owner' && member.role === 'owner') {
    return { allowed: false, reason: 'forbidden' }
  }
  if (action === 'reactivate') {
    return { allowed: member.status !== 'active' }
  }
  if (member.status === 'removed') {
    return { allowed: false, reason: 'removed' }
  }
  if (
    (action === 'role' || action === 'suspend' || action === 'remove') &&
    isLastActiveOwner(member, activeOwnerCount)
  ) {
    return { allowed: false, reason: 'last_owner' }
  }
  return { allowed: true }
}

// Canonical query keys & cache invalidation helpers (UX spec §3)

export function workspacesListPrefix(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
) {
  return synapseQueryKey(actorId, tenantId, null, 'workspaces')
}

export function workspaceDetailKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  workspaceId: string,
) {
  return synapseQueryKey(actorId, tenantId, workspaceId, 'workspace-detail')
}

export function workspaceMembersPrefix(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  workspaceId: string,
) {
  return synapseQueryKey(actorId, tenantId, workspaceId, 'workspace-members')
}

export function workspaceMemberCandidatesPrefix(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  workspaceId: string,
) {
  return synapseQueryKey(
    actorId,
    tenantId,
    workspaceId,
    'workspace-member-candidates',
  )
}

export async function invalidateWorkspaceMutationCaches(
  queryClient: QueryClient,
  params: {
    actorId: string | null | undefined
    tenantId: string | null | undefined
    workspaceId?: string
    includeMembers?: boolean
    includeCandidates?: boolean
  },
): Promise<void> {
  const tasks: Promise<void>[] = [
    queryClient.invalidateQueries({
      queryKey: workspacesListPrefix(params.actorId, params.tenantId),
    }),
  ]
  if (params.workspaceId) {
    tasks.push(
      queryClient.invalidateQueries({
        queryKey: workspaceDetailKey(
          params.actorId,
          params.tenantId,
          params.workspaceId,
        ),
      }),
    )
    if (params.includeMembers) {
      tasks.push(
        queryClient.invalidateQueries({
          queryKey: workspaceMembersPrefix(
            params.actorId,
            params.tenantId,
            params.workspaceId,
          ),
        }),
      )
    }
    if (params.includeCandidates) {
      tasks.push(
        queryClient.invalidateQueries({
          queryKey: workspaceMemberCandidatesPrefix(
            params.actorId,
            params.tenantId,
            params.workspaceId,
          ),
        }),
      )
    }
  }
  await Promise.all(tasks)
}

export async function purgeSelfRemovedWorkspace(
  queryClient: QueryClient,
  params: {
    actorId: string | null | undefined
    tenantId: string | null | undefined
    workspaceId: string
  },
): Promise<void> {
  const { actorId, tenantId, workspaceId } = params
  const prefix = workspaceQueryPrefix(actorId, tenantId, workspaceId)
  await queryClient.cancelQueries({ queryKey: prefix })
  queryClient.removeQueries({ queryKey: prefix })
  const contextState = useContextStore.getState()
  if (contextState.workspaceId === workspaceId) {
    contextState.setWorkspaceId(null)
  }
  contextState.setWorkspaces(
    contextState.workspaces.filter((ws) => ws.id !== workspaceId),
  )
  if (getRecentWorkspaceId(actorId, tenantId) === workspaceId) {
    clearRecentWorkspaceId(actorId, tenantId)
  }
  await queryClient.invalidateQueries({
    queryKey: workspacesListPrefix(actorId, tenantId),
  })
}

const KNOWN_ERROR_CODE_KEYS = new Set([
  'SLUG_CONFLICT',
  'WORKSPACE_INACTIVE',
  'LAST_OWNER_REQUIRED',
  'WORKSPACE_MEMBER_NOT_FOUND',
  'WORKSPACE_TRANSFER_SELF_NOT_ALLOWED',
  'WORKSPACE_MEMBER_NOT_ACTIVE',
  'TARGET_TENANT_MEMBERSHIP_INACTIVE',
  'USER_FORBIDDEN',
  'CONTEXT_MISMATCH',
  'VALIDATION_ERROR',
  'NETWORK_ERROR',
])

export function getWorkspaceErrorMessage(
  error: unknown,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError || error.code === 'NETWORK_ERROR') {
      return t('workspaces.error.NETWORK_ERROR')
    }
    if (KNOWN_ERROR_CODE_KEYS.has(error.code)) {
      return t(`workspaces.error.${error.code}`)
    }
    if (error.message) {
      return error.message
    }
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return t('common.retry')
}

export function formatWorkspaceTimestamp(
  value: string | null | undefined,
  locale: 'zh-CN' | 'en-US',
): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}
