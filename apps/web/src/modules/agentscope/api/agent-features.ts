import { apiRequest } from '@/lib/api-client'
import type { PrivateMemory, SessionObservations, SessionTeam, TeamTranscript } from './generated'

const sessionPath = (sessionId: string) => '/ai/sessions/' + encodeURIComponent(sessionId)

export const agentFeatures = {
  team: (workspaceId: string, sessionId: string) =>
    apiRequest<SessionTeam>(sessionPath(sessionId) + '/team', { workspaceId }),
  transcript: (workspaceId: string, sessionId: string, memberId: string, before?: string) =>
    apiRequest<TeamTranscript>(sessionPath(sessionId) + '/team/' + encodeURIComponent(memberId) + '/messages', {
      workspaceId, query: { before },
    }),
  observations: (workspaceId: string, sessionId: string) =>
    apiRequest<SessionObservations>(sessionPath(sessionId) + '/observations', { workspaceId }),
  memory: (workspaceId: string, q: string) =>
    apiRequest<PrivateMemory>('/ai/memory', { workspaceId, query: { q } }),
}
