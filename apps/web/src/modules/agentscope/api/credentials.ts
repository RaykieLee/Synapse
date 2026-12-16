import { apiRequest } from '@/lib/api-client'
import type {
  CredentialCreateRequest,
  CredentialListResponse,
  CredentialPublic,
  CredentialUpdateRequest,
  GatewayModelsResponse,
} from './generated'
import { createClientRequestId } from './request-meta'

export type {
  CredentialCreateRequest,
  CredentialListResponse,
  CredentialPublic,
  CredentialUpdateRequest,
  GatewayModelsResponse,
  GatewayModelPublic,
} from './generated'

export async function listCredentials(params: {
  workspaceId: string
  scope?: 'personal' | 'workspace'
}): Promise<CredentialListResponse> {
  return apiRequest<CredentialListResponse>('/ai/credentials', {
    workspaceId: params.workspaceId,
    query: params.scope ? { scope: params.scope } : undefined,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createCredential(params: {
  workspaceId: string
  body: CredentialCreateRequest
  requestId?: string
}): Promise<CredentialPublic> {
  return apiRequest<CredentialPublic>('/ai/credentials', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateCredential(params: {
  workspaceId: string
  credentialId: string
  body: CredentialUpdateRequest
  requestId?: string
}): Promise<CredentialPublic> {
  return apiRequest<CredentialPublic>(
    `/ai/credentials/${params.credentialId}`,
    {
      method: 'PATCH',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function deleteCredential(params: {
  workspaceId: string
  credentialId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(`/ai/credentials/${params.credentialId}`, {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listGatewayModels(params: {
  workspaceId: string
  credentialId?: string
  signal?: AbortSignal
}): Promise<GatewayModelsResponse> {
  return apiRequest<GatewayModelsResponse>('/ai/models', {
    workspaceId: params.workspaceId,
    query: params.credentialId ? { credential_id: params.credentialId } : undefined,
    signal: params.signal,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}
