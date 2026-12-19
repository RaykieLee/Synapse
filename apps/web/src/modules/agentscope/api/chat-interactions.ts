import { apiRequest } from '@/lib/api-client'
import type {
  AskUserResultRequest,
  AskUserResultResponse,
  BackgroundTaskListResponse,
  BackgroundTaskPublic,
  ChatQueueResponse,
} from './generated'

export function submitAskUser(
  workspaceId: string,
  sessionId: string,
  body: AskUserResultRequest
) {
  return apiRequest<AskUserResultResponse>(
    '/ai/sessions/' + sessionId + '/external-results',
    { workspaceId, method: 'POST', body }
  )
}

type QueueChange =
  | { kind: 'edit'; id: string; content: string }
  | { kind: 'delete'; id: string }
  | { kind: 'order'; ids: string[] }
  | { kind: 'steer'; id: string; replyId: string }

export function chatQueue(
  workspaceId: string,
  sessionId: string,
  change?: QueueChange
) {
  const base = '/ai/sessions/' + sessionId + '/queue'
  if (!change) return apiRequest<ChatQueueResponse>(base, { workspaceId })
  if (change.kind === 'order') {
    return apiRequest<ChatQueueResponse>(base + '/order', {
      workspaceId,
      method: 'PATCH',
      body: { item_ids: change.ids },
    })
  }
  const path = base + '/' + encodeURIComponent(change.id)
  if (change.kind === 'delete') {
    return apiRequest<ChatQueueResponse>(path, {
      workspaceId,
      method: 'DELETE',
    })
  }
  if (change.kind === 'steer') {
    return apiRequest<ChatQueueResponse>(path + '/steer', {
      workspaceId,
      method: 'POST',
      body: { reply_id: change.replyId },
    })
  }
  return apiRequest<ChatQueueResponse>(path, {
    workspaceId,
    method: 'PATCH',
    body: { content: change.content },
  })
}

export function listBackgroundTasks(workspaceId: string, sessionId?: string) {
  return apiRequest<BackgroundTaskListResponse>('/ai/background-tasks', {
    workspaceId,
    query: { session_id: sessionId },
  })
}

export function backgroundTask(
  workspaceId: string,
  taskId: string,
  cancel = false
) {
  const path = '/ai/background-tasks/' + encodeURIComponent(taskId)
  return apiRequest<BackgroundTaskPublic>(cancel ? path + '/cancel' : path, {
    workspaceId,
    method: cancel ? 'POST' : 'GET',
  })
}
