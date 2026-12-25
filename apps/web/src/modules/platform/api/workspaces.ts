import type {
  WorkspaceCreate,
  WorkspaceMemberBatchAdd,
  WorkspaceMemberBatchResult,
  WorkspaceMemberCandidatesPublic,
  WorkspaceMemberOrganization,
  WorkspaceMemberPublic,
  WorkspaceMembershipStatus,
  WorkspaceMembersPublic,
  WorkspaceMemberUpsert,
  WorkspacePublic,
  WorkspacesPublic,
  WorkspaceTransferOwnershipRequest,
  WorkspaceUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export interface ListWorkspacesParams {
  page?: number
  page_size?: number
  include_archived?: boolean
  keyword?: string
}

export function listWorkspaces(
  params?: ListWorkspacesParams,
): Promise<WorkspacesPublic> {
  return apiRequest<WorkspacesPublic>('/workspaces', {
    query: {
      page: params?.page ?? 1,
      page_size: params?.page_size ?? 100,
      include_archived: params?.include_archived ?? false,
      keyword: params?.keyword?.trim() || undefined,
    },
  })
}

export function getWorkspace(
  workspaceId: string,
  options?: { sendHeader?: boolean },
): Promise<WorkspacePublic> {
  return apiRequest<WorkspacePublic>(
    `/workspaces/${encodeURIComponent(workspaceId)}`,
    {
      workspaceId: options?.sendHeader === false ? undefined : workspaceId,
    },
  )
}

export function createWorkspace(
  body: WorkspaceCreate,
): Promise<WorkspacePublic> {
  return apiRequest<WorkspacePublic>('/workspaces', {
    method: 'POST',
    body,
  })
}

export function updateWorkspace(
  workspaceId: string,
  body: WorkspaceUpdate,
): Promise<WorkspacePublic> {
  return apiRequest<WorkspacePublic>(
    `/workspaces/${encodeURIComponent(workspaceId)}`,
    {
      method: 'PATCH',
      workspaceId,
      body,
    },
  )
}

export interface ListWorkspaceMembersParams {
  page?: number
  page_size?: number
  status?: WorkspaceMembershipStatus
  keyword?: string
}

export function listWorkspaceMembers(
  workspaceId: string,
  params?: ListWorkspaceMembersParams,
): Promise<WorkspaceMembersPublic> {
  return apiRequest<WorkspaceMembersPublic>(
    `/workspaces/${encodeURIComponent(workspaceId)}/members`,
    {
      workspaceId,
      query: {
        page: params?.page ?? 1,
        page_size: params?.page_size ?? 20,
        status: params?.status,
        keyword: params?.keyword?.trim() || undefined,
      },
    },
  )
}

export interface ListWorkspaceMemberCandidatesParams {
  page?: number
  page_size?: number
  keyword?: string
}

export function listWorkspaceMemberCandidates(
  workspaceId: string,
  params?: ListWorkspaceMemberCandidatesParams,
): Promise<WorkspaceMemberCandidatesPublic> {
  return apiRequest<WorkspaceMemberCandidatesPublic>(
    `/workspaces/${encodeURIComponent(workspaceId)}/member-candidates`,
    {
      workspaceId,
      query: {
        page: params?.page ?? 1,
        page_size: params?.page_size ?? 20,
        keyword: params?.keyword?.trim() || undefined,
      },
    },
  )
}

export function upsertWorkspaceMember(
  workspaceId: string,
  userId: string,
  body: WorkspaceMemberUpsert,
): Promise<WorkspaceMemberPublic> {
  return apiRequest<WorkspaceMemberPublic>(
    `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'PUT',
      workspaceId,
      body,
    },
  )
}

export function getWorkspaceMemberOrganization(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<WorkspaceMemberOrganization> {
  return apiRequest<WorkspaceMemberOrganization>(
    `/workspaces/${encodeURIComponent(workspaceId)}/member-organization`,
    { workspaceId, signal },
  )
}

export function batchAddWorkspaceMembers(
  workspaceId: string,
  body: WorkspaceMemberBatchAdd,
): Promise<WorkspaceMemberBatchResult> {
  return apiRequest<WorkspaceMemberBatchResult>(
    `/workspaces/${encodeURIComponent(workspaceId)}/members/batch`,
    { workspaceId, method: 'POST', body },
  )
}

export function removeWorkspaceMember(
  workspaceId: string,
  userId: string,
): Promise<void> {
  return apiRequest<void>(
    `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
      workspaceId,
    },
  )
}

export function transferWorkspaceOwnership(
  workspaceId: string,
  body: WorkspaceTransferOwnershipRequest,
): Promise<WorkspacePublic> {
  return apiRequest<WorkspacePublic>(
    `/workspaces/${encodeURIComponent(workspaceId)}/transfer-ownership`,
    {
      method: 'POST',
      workspaceId,
      body,
    },
  )
}
