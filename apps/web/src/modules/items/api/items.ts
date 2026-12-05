import type { ItemsPublic } from './generated'
import { apiRequest } from '@/lib/api-client'

export function listWorkspaceItems(params: {
  workspaceId: string
  page?: number
  page_size?: number
  keyword?: string
}): Promise<ItemsPublic> {
  return apiRequest<ItemsPublic>('/items', {
    workspaceId: params.workspaceId,
    query: {
      page: params.page ?? 1,
      page_size: params.page_size ?? 20,
      keyword: params.keyword,
    },
  })
}
