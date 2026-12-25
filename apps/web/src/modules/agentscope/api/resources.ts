import { apiRequest } from '@/lib/api-client'
import type { ResourceScope } from '../permissions'
import type {
  ManagedResourceCreateRequest,
  ManagedResourceListResponse,
  ManagedResourcePublic,
  ManagedResourceUpdateRequest,
} from './generated'
import { createClientRequestId } from './request-meta'

export type ManagedResourceKindLiteral = 'mcp' | 'skill'

export type {
  ManagedResourceCreateRequest,
  ManagedResourceListResponse,
  ManagedResourcePublic,
  ManagedResourceUpdateRequest,
} from './generated'

export async function listManagedResources(params: {
  workspaceId: string
  kind: ManagedResourceKindLiteral
  scope?: ResourceScope
  q?: string
}): Promise<ManagedResourceListResponse> {
  return apiRequest<ManagedResourceListResponse>(
    `/ai/resources/${params.kind}`,
    {
      workspaceId: params.workspaceId,
      query: {
        scope: params.scope,
        q: params.q?.trim() || undefined,
      },
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function createManagedResource(params: {
  workspaceId: string
  kind: ManagedResourceKindLiteral
  body: ManagedResourceCreateRequest
  requestId?: string
}): Promise<ManagedResourcePublic> {
  return apiRequest<ManagedResourcePublic>(`/ai/resources/${params.kind}`, {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateManagedResource(params: {
  workspaceId: string
  kind: ManagedResourceKindLiteral
  resourceId: string
  body: ManagedResourceUpdateRequest
  requestId?: string
}): Promise<ManagedResourcePublic> {
  return apiRequest<ManagedResourcePublic>(
    `/ai/resources/${params.kind}/${params.resourceId}`,
    {
      method: 'PATCH',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function deleteManagedResource(params: {
  workspaceId: string
  kind: ManagedResourceKindLiteral
  resourceId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(`/ai/resources/${params.kind}/${params.resourceId}`, {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}
