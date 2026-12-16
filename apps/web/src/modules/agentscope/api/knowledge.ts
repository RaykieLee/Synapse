import { API_BASE_URL, apiRequest } from '@/lib/api-client'
import type { ResourceScope } from '../permissions'
import type {
  KnowledgeBaseCreateRequest,
  KnowledgeBaseListResponse,
  KnowledgeBasePublic,
  KnowledgeBaseUpdateRequest,
  KnowledgeDocumentCreateRequest,
  KnowledgeDocumentDownloadResponse,
  KnowledgeDocumentListResponse,
  KnowledgeDocumentPublic,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  PlatformFileOptionListResponse,
} from './generated'
import { createClientRequestId } from './request-meta'

export type {
  KnowledgeBaseCreateRequest,
  KnowledgeBaseListResponse,
  KnowledgeBasePublic,
  KnowledgeBaseUpdateRequest,
  KnowledgeDocumentCreateRequest,
  KnowledgeDocumentDownloadResponse,
  KnowledgeDocumentListResponse,
  KnowledgeDocumentPublic,
  KnowledgeSearchHitPublic,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  PlatformFileOptionListResponse,
  PlatformFileOptionPublic,
} from './generated'

export function resolveSignedDownloadUrl(
  rawUrl: string,
  apiBaseUrl: string = API_BASE_URL,
): string {
  const trimmed = rawUrl.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed
  }
  if (/^https?:\/\//i.test(apiBaseUrl) && trimmed.startsWith('/')) {
    try {
      const origin = new URL(apiBaseUrl).origin
      return `${origin}${trimmed}`
    } catch {
      return trimmed
    }
  }
  return trimmed
}

export function clampKnowledgeTopK(raw: number): number {
  if (!Number.isFinite(raw)) return 5
  return Math.max(1, Math.min(20, Math.trunc(raw)))
}

export function formatPlatformFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export async function listPlatformFiles(params: {
  workspaceId: string
  q?: string
}): Promise<PlatformFileOptionListResponse> {
  return apiRequest<PlatformFileOptionListResponse>('/ai/knowledge/files', {
    workspaceId: params.workspaceId,
    query: {
      q: params.q?.trim() || undefined,
    },
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function listKnowledgeBases(params: {
  workspaceId: string
  scope?: ResourceScope
}): Promise<KnowledgeBaseListResponse> {
  return apiRequest<KnowledgeBaseListResponse>('/ai/knowledge/bases', {
    workspaceId: params.workspaceId,
    query: params.scope ? { scope: params.scope } : undefined,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function createKnowledgeBase(params: {
  workspaceId: string
  body: KnowledgeBaseCreateRequest
  requestId?: string
}): Promise<KnowledgeBasePublic> {
  return apiRequest<KnowledgeBasePublic>('/ai/knowledge/bases', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function updateKnowledgeBase(params: {
  workspaceId: string
  kbId: string
  body: KnowledgeBaseUpdateRequest
  requestId?: string
}): Promise<KnowledgeBasePublic> {
  return apiRequest<KnowledgeBasePublic>(
    `/ai/knowledge/bases/${params.kbId}`,
    {
      method: 'PATCH',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function deleteKnowledgeBase(params: {
  workspaceId: string
  kbId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(`/ai/knowledge/bases/${params.kbId}`, {
    method: 'DELETE',
    workspaceId: params.workspaceId,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}

export async function listKnowledgeDocuments(params: {
  workspaceId: string
  kbId: string
}): Promise<KnowledgeDocumentListResponse> {
  return apiRequest<KnowledgeDocumentListResponse>(
    `/ai/knowledge/bases/${params.kbId}/documents`,
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function addKnowledgeDocument(params: {
  workspaceId: string
  kbId: string
  body: KnowledgeDocumentCreateRequest
  requestId?: string
}): Promise<KnowledgeDocumentPublic> {
  return apiRequest<KnowledgeDocumentPublic>(
    `/ai/knowledge/bases/${params.kbId}/documents`,
    {
      method: 'POST',
      workspaceId: params.workspaceId,
      body: params.body,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function deleteKnowledgeDocument(params: {
  workspaceId: string
  kbId: string
  docId: string
  requestId?: string
}): Promise<void> {
  await apiRequest<void>(
    `/ai/knowledge/bases/${params.kbId}/documents/${params.docId}`,
    {
      method: 'DELETE',
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
    },
  )
}

export async function issueKnowledgeDocumentDownload(params: {
  workspaceId: string
  kbId: string
  docId: string
}): Promise<KnowledgeDocumentDownloadResponse> {
  return apiRequest<KnowledgeDocumentDownloadResponse>(
    `/ai/knowledge/bases/${params.kbId}/documents/${params.docId}/download`,
    {
      workspaceId: params.workspaceId,
      headers: { 'X-Request-ID': createClientRequestId() },
    },
  )
}

export async function searchKnowledgeBases(params: {
  workspaceId: string
  body: KnowledgeSearchRequest
  requestId?: string
}): Promise<KnowledgeSearchResponse> {
  return apiRequest<KnowledgeSearchResponse>('/ai/knowledge/search', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': params.requestId ?? createClientRequestId() },
  })
}
