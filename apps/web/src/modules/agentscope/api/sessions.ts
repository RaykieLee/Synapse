import { apiRequest } from '@/lib/api-client'
import type {
  ConversationCreate,
  ConversationPage,
  ConversationView,
  RunPage,
  RunView,
  TurnStart,
} from './generated'

const base = '/ai/sessions'

export function listSessions(workspaceId: string, page: number) {
  return apiRequest<ConversationPage>(base, {
    workspaceId,
    query: { page, page_size: 20 },
  })
}

export function getSession(
  workspaceId: string,
  sessionId: string,
  signal?: AbortSignal
) {
  return apiRequest<ConversationView>(`${base}/${sessionId}`, {
    workspaceId,
    signal,
  })
}

export function createSession(workspaceId: string, body: ConversationCreate) {
  return apiRequest<ConversationView>(base, {
    workspaceId,
    body,
    method: 'POST',
  })
}

export function renameSession(
  workspaceId: string,
  sessionId: string,
  title: string
) {
  return apiRequest<ConversationView>(`${base}/${sessionId}`, {
    workspaceId,
    method: 'PATCH',
    body: { title },
  })
}

export function deleteSession(workspaceId: string, sessionId: string) {
  return apiRequest<void>(`${base}/${sessionId}`, {
    workspaceId,
    method: 'DELETE',
  })
}

export function listTurns(
  workspaceId: string,
  sessionId: string,
  page: number,
  signal?: AbortSignal
) {
  return apiRequest<RunPage>(`${base}/${sessionId}/turns`, {
    workspaceId,
    signal,
    query: { page, page_size: 20 },
  })
}

export function startTurn(
  workspaceId: string,
  sessionId: string,
  body: TurnStart
) {
  return apiRequest<RunView>(`${base}/${sessionId}/turns`, {
    workspaceId,
    body,
    method: 'POST',
  })
}
