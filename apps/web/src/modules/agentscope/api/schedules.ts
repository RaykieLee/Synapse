import { apiRequest } from '@/lib/api-client'
import type {
  ScheduleCreateRequest,
  ScheduleDispatchListResponse,
  ScheduleDispatchPublic,
  ScheduleListResponse,
  SchedulePublic,
  ScheduleUpdateRequest,
} from './generated'
import { createClientRequestId } from './request-meta'

export type {
  ScheduleCreateRequest,
  ScheduleDispatchListResponse,
  ScheduleDispatchPublic,
  ScheduleListResponse,
  SchedulePublic,
  ScheduleUpdateRequest,
} from './generated'

export async function listSchedules(params: {
  workspaceId: string
}): Promise<ScheduleListResponse> {
  return apiRequest<ScheduleListResponse>('/ai/schedules', {
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createSchedule(params: {
  workspaceId: string
  body: ScheduleCreateRequest
  requestId?: string
}): Promise<SchedulePublic> {
  return apiRequest<SchedulePublic>('/ai/schedules', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateSchedule(params: {
  workspaceId: string
  scheduleId: string
  body: ScheduleUpdateRequest
  requestId?: string
}): Promise<SchedulePublic> {
  return apiRequest<SchedulePublic>(`/ai/schedules/${params.scheduleId}`, {
    method: 'PATCH',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function deleteSchedule(params: {
  workspaceId: string
  scheduleId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(`/ai/schedules/${params.scheduleId}`, {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function runScheduleNow(params: {
  workspaceId: string
  scheduleId: string
  requestId?: string
}): Promise<ScheduleDispatchPublic> {
  return apiRequest<ScheduleDispatchPublic>(
    `/ai/schedules/${params.scheduleId}/run`,
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function listScheduleDispatches(params: {
  workspaceId: string
  scheduleId: string
}): Promise<ScheduleDispatchListResponse> {
  return apiRequest<ScheduleDispatchListResponse>(
    `/ai/schedules/${params.scheduleId}/runs`,
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export function previewSchedule(workspaceId: string, cron: string, timezone: string, signal: AbortSignal) {
  return apiRequest<{ next_run_at: string }>('/ai/schedules/preview', {
    workspaceId, query: { cron_expr: cron, timezone }, signal,
  })
}
