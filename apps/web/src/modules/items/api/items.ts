import { apiRequest } from '@/lib/api-client'
import type {
  ItemCreate,
  ItemPublic,
  ItemsPublic,
  ItemUpdate,
} from './generated'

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

export function createWorkspaceItem(params: {
  workspaceId: string
  body: ItemCreate
}): Promise<ItemPublic> {
  return apiRequest<ItemPublic>('/items', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
  })
}

export function updateWorkspaceItem(params: {
  workspaceId: string
  itemId: string
  body: ItemUpdate
}): Promise<ItemPublic> {
  return apiRequest<ItemPublic>(`/items/${encodeURIComponent(params.itemId)}`, {
    method: 'PATCH',
    workspaceId: params.workspaceId,
    body: params.body,
  })
}

export function deleteWorkspaceItem(params: {
  workspaceId: string
  itemId: string
}): Promise<void> {
  return apiRequest<void>(`/items/${encodeURIComponent(params.itemId)}`, {
    method: 'DELETE',
    workspaceId: params.workspaceId,
  })
}

export async function exportWorkspaceItems(params: {
  workspaceId: string
}): Promise<Blob> {
  const csv = await apiRequest<string>('/items/export', {
    workspaceId: params.workspaceId,
  })
  return new Blob([csv ?? ''], { type: 'text/csv;charset=utf-8;' })
}

export async function downloadWorkspaceImportTemplate(params: {
  workspaceId: string
}): Promise<Blob> {
  const csv = await apiRequest<string>('/items/import-template', {
    workspaceId: params.workspaceId,
  })
  return new Blob([csv ?? ''], { type: 'text/csv;charset=utf-8;' })
}

export function importWorkspaceItems(params: {
  workspaceId: string
  file: File
}): Promise<{
  errors: Array<{ row: number; error: string }>
  failed: number
  success: number
  total: number
}> {
  const form = new FormData()
  form.append('file', params.file)
  return apiRequest('/items/import', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: form,
  })
}
