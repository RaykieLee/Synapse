import { apiRequest } from '@/lib/api-client'
import type {
  AgentCreateRequest,
  AgentListResponse,
  AgentPublic,
  AgentUpdateRequest,
} from './generated'
import { createClientRequestId } from './request-meta'

export type {
  AgentCreateRequest,
  AgentListResponse,
  AgentPublic,
  AgentUpdateRequest,
} from './generated'

export async function listAgents(params: {
  workspaceId: string
  scope?: 'personal' | 'workspace'
  q?: string
}): Promise<AgentListResponse> {
  return apiRequest<AgentListResponse>('/ai/agents', {
    workspaceId: params.workspaceId,
    query: {
      scope: params.scope,
      q: params.q?.trim() || undefined,
    },
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function getAgent(params: {
  workspaceId: string
  agentId: string
}): Promise<AgentPublic> {
  return apiRequest<AgentPublic>(`/ai/agents/${params.agentId}`, {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createAgent(params: {
  workspaceId: string
  body: AgentCreateRequest
  requestId?: string
}): Promise<AgentPublic> {
  return apiRequest<AgentPublic>('/ai/agents', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateAgent(params: {
  workspaceId: string
  agentId: string
  body: AgentUpdateRequest
  requestId?: string
}): Promise<AgentPublic> {
  return apiRequest<AgentPublic>(`/ai/agents/${params.agentId}`, {
    method: 'PATCH',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function deleteAgent(params: {
  workspaceId: string
  agentId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(`/ai/agents/${params.agentId}`, {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}
