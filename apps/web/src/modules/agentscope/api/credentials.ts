import { apiRequest } from '@/lib/api-client'
import type { AgentCredentialView, AgentCredentialWrite } from './generated'

export type GatewayAuthorization =
  | { gateway_key: string }
  | { credential_id: string }

export function hasGatewayAuthorization(value: GatewayAuthorization) {
  return 'credential_id' in value
    ? Boolean(value.credential_id)
    : Boolean(value.gateway_key.trim())
}

export const listCredentials = (workspaceId: string, signal?: AbortSignal) =>
  apiRequest<AgentCredentialView[]>('/ai/credentials', { workspaceId, signal })

export const saveCredential = (
  workspaceId: string,
  body: AgentCredentialWrite
) =>
  apiRequest<AgentCredentialView>('/ai/credentials', {
    workspaceId,
    body,
    method: 'POST',
  })

export const deleteCredential = (workspaceId: string, id: string) =>
  apiRequest<void>(`/ai/credentials/${id}`, { workspaceId, method: 'DELETE' })
