import { apiRequest } from '@/lib/api-client'
import type {
  NativeBaseCreate, NativeBasePage, NativeBasePublic, NativeBaseUpdate,
  NativeChunkPage, NativeDocumentPage, NativeDocumentPublic, NativeSearchRequest,
  NativeSearchResult, RagBinding,
} from './generated'

const root = '/ai/knowledge-bases'
const kb = (id: string) => root + '/' + encodeURIComponent(id)
const doc = (id: string, documentId: string) => kb(id) + '/documents/' + encodeURIComponent(documentId)

export function formatPlatformFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function hasKnowledgeRerankConfig(
  base: Pick<NativeBasePublic, 'rerank_credential_id' | 'rerank_model'>,
): boolean {
  return Boolean(base.rerank_credential_id && base.rerank_model?.trim())
}

export function buildKnowledgePayload(params: {
  name: string
  description: string
  shared: boolean
  rerankEnabled: boolean
  rerankCredentialId: string
  rerankModel: string
}): Pick<
  NativeBaseUpdate,
  'name' | 'description' | 'scope' | 'rerank_credential_id' | 'rerank_model'
> {
  const scope = params.shared ? ('workspace' as const) : ('personal' as const)
  const trimmedRerankModel = params.rerankModel.trim()
  return {
    name: params.name,
    description: params.description,
    scope,
    rerank_credential_id: params.rerankEnabled ? params.rerankCredentialId || null : null,
    rerank_model: params.rerankEnabled ? trimmedRerankModel || null : null,
  }
}

export function resolveEffectiveUseRerank(
  hasRerank: boolean,
  override: boolean | null,
): boolean {
  return hasRerank ? (override ?? true) : false
}

export const nativeKnowledge = {
  list: (workspaceId: string, scope?: string, page = 1, pageSize = 20) =>
    apiRequest<NativeBasePage>(root, { workspaceId, query: { scope, page, page_size: pageSize } }),
  detail: (workspaceId: string, id: string) => apiRequest<NativeBasePublic>(kb(id), { workspaceId }),
  create: (workspaceId: string, body: NativeBaseCreate) =>
    apiRequest<NativeBasePublic>(root, { workspaceId, method: 'POST', body }),
  update: (workspaceId: string, id: string, body: NativeBaseUpdate) =>
    apiRequest<NativeBasePublic>(kb(id), { workspaceId, method: 'PATCH', body }),
  remove: (workspaceId: string, id: string) => apiRequest<void>(kb(id), { workspaceId, method: 'DELETE' }),
  documents: (workspaceId: string, id: string, page: number) =>
    apiRequest<NativeDocumentPage>(kb(id) + '/documents', { workspaceId, query: { page } }),
  upload: (workspaceId: string, id: string, file: File) => {
    const body = new FormData()
    body.set('file', file)
    return apiRequest<NativeDocumentPublic>(kb(id) + '/documents', { workspaceId, method: 'POST', body })
  },
  retry: (workspaceId: string, id: string, documentId: string) =>
    apiRequest<NativeDocumentPublic>(doc(id, documentId) + '/retry', { workspaceId, method: 'POST' }),
  removeDocument: (workspaceId: string, id: string, documentId: string) =>
    apiRequest<void>(doc(id, documentId), { workspaceId, method: 'DELETE' }),
  chunks: (workspaceId: string, id: string, documentId: string, page: number) =>
    apiRequest<NativeChunkPage>(doc(id, documentId) + '/chunks', { workspaceId, query: { page } }),
  search: (workspaceId: string, id: string, body: NativeSearchRequest) =>
    apiRequest<NativeSearchResult>(kb(id) + '/search', { workspaceId, method: 'POST', body }),
  override: (workspaceId: string, sessionId: string) =>
    apiRequest<RagBinding | null>('/ai/sessions/' + sessionId + '/knowledge', { workspaceId }),
  saveOverride: (workspaceId: string, sessionId: string, body: RagBinding | null) =>
    apiRequest<RagBinding | null>('/ai/sessions/' + sessionId + '/knowledge', { workspaceId, method: 'PUT', body }),
}
