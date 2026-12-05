import type { WorkspacePublic, WorkspacesPublic } from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export function listWorkspaces(params?: {
  page?: number
  page_size?: number
  include_archived?: boolean
  keyword?: string
}): Promise<WorkspacesPublic> {
  return apiRequest<WorkspacesPublic>('/workspaces', {
    query: {
      page: params?.page ?? 1,
      page_size: params?.page_size ?? 100,
      include_archived: params?.include_archived ?? true,
      keyword: params?.keyword,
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
