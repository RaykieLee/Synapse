import { apiRequest } from '@/lib/api-client'
import type {
  ToolAuditListResponse,
  ToolPolicyListResponse,
  ToolPolicyPublic,
  ToolPolicyUpsertRequest,
} from './generated'
import { createClientRequestId } from './request-meta'

export type {
  ToolAuditListResponse,
  ToolAuditPublic,
  ToolPolicyListResponse,
  ToolPolicyPublic,
  ToolPolicyUpsertRequest,
} from './generated'

export async function listToolPolicies(params: {
  workspaceId: string
}): Promise<ToolPolicyListResponse> {
  return apiRequest<ToolPolicyListResponse>('/ai/tool-policies', {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function upsertToolPolicy(params: {
  workspaceId: string
  body: ToolPolicyUpsertRequest
  requestId?: string
}): Promise<ToolPolicyPublic> {
  return apiRequest<ToolPolicyPublic>('/ai/tool-policies', {
    method: 'PUT',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function deleteToolPolicy(params: {
  workspaceId: string
  toolName: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(
    `/ai/tool-policies/${encodeURIComponent(params.toolName)}`,
    {
      method: 'DELETE',
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function listToolAudits(params: {
  workspaceId: string
  toolName?: string
  decision?: string
  requestIdFilter?: string
  fromDt?: string
  toDt?: string
  page?: number
  pageSize?: number
}): Promise<ToolAuditListResponse> {
  return apiRequest<ToolAuditListResponse>('/ai/tool-audits', {
    workspaceId: params.workspaceId,
    query: {
      tool_name: params.toolName?.trim() || undefined,
      decision: params.decision?.trim() || undefined,
      request_id: params.requestIdFilter?.trim() || undefined,
      from_dt: params.fromDt || undefined,
      to_dt: params.toDt || undefined,
      page: params.page ?? 1,
      page_size: params.pageSize ?? 20,
    },
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}
