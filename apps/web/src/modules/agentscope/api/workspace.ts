import { apiRequest } from '@/lib/api-client'
import type { FileDownloadLink, FileListing, FileText, FileWrite, HubCard, HubInstall, HubPage, ManagedResourcePublic, MountOutcome } from './generated'

export type HubKind = 'skill' | 'mcp'

export const workspaceHub = {
  list: (workspaceId: string, kind: HubKind, q: string, cursor?: string) =>
    apiRequest<HubPage>('/ai/hub/' + kind, { workspaceId, query: { q: q.trim() || undefined, cursor } }),
  detail: (workspaceId: string, kind: HubKind, cardId: string) =>
    apiRequest<HubCard>('/ai/hub/' + kind + '/detail', { workspaceId, query: { card_id: cardId } }),
  install: (workspaceId: string, kind: HubKind, body: HubInstall) =>
    apiRequest<ManagedResourcePublic>('/ai/hub/' + kind + '/install', { workspaceId, method: 'POST', body }),
}

function filePath(sessionId: string, suffix = '') {
  return '/ai/sessions/' + sessionId + '/files' + suffix
}

export const workspaceFiles = {
  list: (workspaceId: string, sessionId: string, path: string) =>
    apiRequest<FileListing>(filePath(sessionId), { workspaceId, query: { path } }),
  text: (workspaceId: string, sessionId: string, path: string) =>
    apiRequest<FileText>(filePath(sessionId, '/text'), { workspaceId, query: { path } }),
  write: (workspaceId: string, sessionId: string, path: string, body: FileWrite) =>
    apiRequest<void>(filePath(sessionId, '/text'), { workspaceId, query: { path }, body, method: 'PUT' }),
  delete: (workspaceId: string, sessionId: string, path: string) =>
    apiRequest<void>(filePath(sessionId), { workspaceId, query: { path }, method: 'DELETE' }),
  download: (workspaceId: string, sessionId: string, path: string) =>
    apiRequest<FileDownloadLink>(filePath(sessionId, '/download-token'), { workspaceId, query: { path }, method: 'POST' }),
  sync: (workspaceId: string, sessionId: string) =>
    apiRequest<MountOutcome>('/ai/sessions/' + sessionId + '/mounts', { workspaceId, method: 'PUT' }),
}
