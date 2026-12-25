import { apiRequest } from '@/lib/api-client'
import type {
  SessionCreateRequest,
  SessionInterruptResponse,
  SessionListResponse,
  SessionMessageAcceptedResponse,
  SessionMessageCreateRequest,
  SessionMessagesResponse,
  SessionPublic,
  SessionUpdateRequest,
  ToolApprovalRequest,
  ToolApprovalResponse,
} from './generated'
import { createClientRequestId } from './request-meta'

export type {
  SessionCreateRequest,
  SessionInterruptResponse,
  SessionListResponse,
  SessionMessageAcceptedResponse,
  SessionMessageCreateRequest,
  SessionMessagePublic,
  SessionMessagesResponse,
  SessionPublic,
  SessionUpdateRequest,
  ToolApprovalRequest,
  ToolApprovalResponse,
} from './generated'

export async function listSessions(params: {
  workspaceId: string
  q?: string
  page?: number
  pageSize?: number
}): Promise<SessionListResponse> {
  return apiRequest<SessionListResponse>('/ai/sessions', {
    workspaceId: params.workspaceId,
    query: {
      q: params.q?.trim() || undefined,
      page: params.page ?? 1,
      page_size: params.pageSize ?? 20,
    },
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function getSession(params: {
  workspaceId: string
  sessionId: string
}): Promise<SessionPublic> {
  return apiRequest<SessionPublic>(`/ai/sessions/${params.sessionId}`, {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createSession(params: {
  workspaceId: string
  body: SessionCreateRequest
  requestId?: string
}): Promise<SessionPublic> {
  return apiRequest<SessionPublic>('/ai/sessions', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateSession(params: {
  workspaceId: string
  sessionId: string
  body: SessionUpdateRequest
  requestId?: string
}): Promise<SessionPublic> {
  return apiRequest<SessionPublic>(`/ai/sessions/${params.sessionId}`, {
    method: 'PATCH',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function deleteSession(params: {
  workspaceId: string
  sessionId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(`/ai/sessions/${params.sessionId}`, {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listSessionMessages(params: {
  workspaceId: string
  sessionId: string
}): Promise<SessionMessagesResponse> {
  return apiRequest<SessionMessagesResponse>(
    `/ai/sessions/${params.sessionId}/messages`,
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function sendSessionMessage(params: {
  workspaceId: string
  sessionId: string
  body: SessionMessageCreateRequest
  requestId?: string
}): Promise<SessionMessageAcceptedResponse> {
  return apiRequest<SessionMessageAcceptedResponse>(
    `/ai/sessions/${params.sessionId}/messages`,
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function interruptSession(params: {
  workspaceId: string
  sessionId: string
  requestId?: string
}): Promise<SessionInterruptResponse> {
  return apiRequest<SessionInterruptResponse>(
    `/ai/sessions/${params.sessionId}/interrupt`,
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function submitToolApproval(params: {
  workspaceId: string
  sessionId: string
  approvalId: string
  body: ToolApprovalRequest
  requestId?: string
}): Promise<ToolApprovalResponse> {
  return apiRequest<ToolApprovalResponse>(
    `/ai/sessions/${params.sessionId}/approvals/${encodeURIComponent(params.approvalId)}`,
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}
