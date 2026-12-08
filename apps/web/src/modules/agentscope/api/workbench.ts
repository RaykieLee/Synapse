import { useAuthStore } from '@/stores/auth-store'
import {
  API_BASE_URL,
  apiRequest,
  parseErrorEnvelope,
  triggerAuthExpirationOnce,
} from '@/lib/api-client'
import type {
  RunConfirm,
  RunPage,
  RunStart,
  RunView,
  WorkflowPage,
  WorkflowView,
  WorkflowWrite,
} from './generated'

export type RunEvent = {
  sequence: number
  kind: string
  data: Record<string, unknown>
  created_at: string
}

export const listWorkflows = (
  workspaceId: string,
  page: number,
  kind?: WorkflowWrite['workflow']['kind'],
  pageSize = 10
) =>
  apiRequest<WorkflowPage>('/ai/workflows', {
    workspaceId,
    query: { page, page_size: pageSize, kind },
  })

export const saveWorkflow = (
  workspaceId: string,
  body: WorkflowWrite,
  id?: string
) =>
  apiRequest<WorkflowView>(id ? `/ai/workflows/${id}` : '/ai/workflows', {
    workspaceId,
    method: id ? 'PUT' : 'POST',
    body,
  })

export const deleteWorkflow = (workspaceId: string, id: string) =>
  apiRequest<void>(`/ai/workflows/${id}`, { workspaceId, method: 'DELETE' })

export const listRuns = (
  workspaceId: string,
  page: number,
  kind?: WorkflowWrite['workflow']['kind']
) =>
  apiRequest<RunPage>('/ai/runs', {
    workspaceId,
    query: { page, page_size: 10, kind },
  })

export const getRun = (workspaceId: string, id: string, signal?: AbortSignal) =>
  apiRequest<RunView>(`/ai/runs/${id}`, { workspaceId, signal })

export const startRun = (workspaceId: string, body: RunStart) =>
  apiRequest<RunView>('/ai/runs', { workspaceId, method: 'POST', body })

export const confirmRun = (workspaceId: string, id: string, body: RunConfirm) =>
  apiRequest<RunView>(`/ai/runs/${id}/confirm`, {
    workspaceId,
    method: 'POST',
    body,
  })

export const cancelRun = (workspaceId: string, id: string) =>
  apiRequest<RunView>(`/ai/runs/${id}/cancel`, { workspaceId, method: 'POST' })

export async function readRunEvents(
  workspaceId: string,
  id: string,
  cursor: number,
  signal: AbortSignal,
  onEvent: (event: RunEvent) => void
) {
  const token = useAuthStore.getState().accessToken
  const headers = new Headers({
    'X-Workspace-ID': workspaceId,
    'Last-Event-ID': String(cursor),
  })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`${API_BASE_URL}/ai/runs/${id}/events`, {
    headers,
    signal,
    cache: 'no-store',
  })
  if (!response.ok) {
    if (response.status === 401) triggerAuthExpirationOnce()
    throw parseErrorEnvelope(
      response.status,
      await response.json().catch(() => null)
    )
  }
  if (!response.body) throw new Error('运行事件连接暂不可用')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      buffer += chunk.value
      let end = buffer.indexOf('\n\n')
      while (end !== -1) {
        const frame = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const data = frame.split('\n').find((line) => line.startsWith('data: '))
        if (data) onEvent(JSON.parse(data.slice(6)) as RunEvent)
        end = buffer.indexOf('\n\n')
      }
    }
  } finally {
    reader.releaseLock()
  }
}
