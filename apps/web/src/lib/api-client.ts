import { useAuthStore } from '@/stores/auth-store'

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || '/api/v1'
).replace(/\/$/, '')

export function resolveAssetUrl(
  rawUrl: string | null | undefined,
  apiBaseUrl: string = API_BASE_URL
): string | undefined {
  const trimmed = rawUrl?.trim() ?? ''
  if (!trimmed) return undefined
  if (/^(https?:\/\/|blob:|data:)/i.test(trimmed)) {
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

export interface ErrorEnvelope {
  code?: unknown
  message?: unknown
  details?: unknown
  detail?: unknown
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: Record<string, unknown>
  readonly isNetworkError: boolean

  constructor(params: {
    status: number
    code: string
    message: string
    details?: Record<string, unknown>
    isNetworkError?: boolean
  }) {
    super(params.message)
    this.name = 'ApiError'
    this.status = params.status
    this.code = params.code
    this.details = params.details ?? {}
    this.isNetworkError = params.isNetworkError ?? false
  }
}

export function parseErrorEnvelope(status: number, body: unknown): ApiError {
  if (body && typeof body === 'object') {
    const envelope = body as ErrorEnvelope
    const code =
      typeof envelope.code === 'string' && envelope.code.trim()
        ? envelope.code.trim()
        : status === 401
          ? 'AUTH_TOKEN_INVALID'
          : `HTTP_${status}`
    const message =
      typeof envelope.message === 'string' && envelope.message.trim()
        ? envelope.message
        : typeof envelope.detail === 'string' && envelope.detail.trim()
          ? envelope.detail
          : `Request failed with status ${status}`
    const details =
      envelope.details &&
      typeof envelope.details === 'object' &&
      !Array.isArray(envelope.details)
        ? (envelope.details as Record<string, unknown>)
        : {}
    return new ApiError({ status, code, message, details })
  }
  return new ApiError({
    status,
    code: status === 401 ? 'AUTH_TOKEN_INVALID' : `HTTP_${status}`,
    message: `Request failed with status ${status}`,
  })
}

export function isAuthExpirationError(error: ApiError): boolean {
  if (error.status === 401) return true
  // Defensive handling for legacy 403 AUTH_TOKEN_INVALID (UX spec §2.4 / G3)
  if (error.status === 403 && error.code === 'AUTH_TOKEN_INVALID') return true
  return false
}

export function isSafeRedirectPath(path: string | null | undefined): boolean {
  if (!path) return false
  const trimmed = path.trim()
  if (!trimmed.startsWith('/')) return false
  if (trimmed.startsWith('//') || trimmed.includes('\\')) return false
  if (/^\/auth(\/|$|\?)/.test(trimmed)) return false
  return true
}

type UnauthorizedHandler = () => void

let unauthorizedHandler: UnauthorizedHandler | null = null
let authExpirationInFlight = false

export function registerUnauthorizedHandler(
  handler: UnauthorizedHandler | null
): void {
  unauthorizedHandler = handler
}

export function resetAuthExpirationGuard(): void {
  authExpirationInFlight = false
}

export function triggerAuthExpirationOnce(): boolean {
  if (authExpirationInFlight) return false
  authExpirationInFlight = true
  try {
    unauthorizedHandler?.()
  } finally {
    // Allow future expirations after the next login completes
    queueMicrotask(() => {
      authExpirationInFlight = false
    })
  }
  return true
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  formBody?: Record<string, string | undefined | null>
  query?: Record<string, string | number | boolean | null | undefined>
  headers?: Record<string, string>
  workspaceId?: string | null
  skipAuth?: boolean
  skipAuthRedirect?: boolean
  signal?: AbortSignal
  responseType?: 'blob'
  credentials?: RequestCredentials
}

function buildUrl(
  path: string,
  query?: Record<string, string | number | boolean | null | undefined>
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const base = normalizedPath.startsWith('/api/')
    ? normalizedPath
    : `${API_BASE_URL}${normalizedPath}`
  if (!query) return base
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value))
    }
  }
  const qs = params.toString()
  return qs ? `${base}?${qs}` : base
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const {
    method = 'GET',
    body,
    formBody,
    query,
    headers: customHeaders,
    workspaceId,
    skipAuth = false,
    skipAuthRedirect = false,
    signal,
    credentials,
    responseType,
  } = options

  const headers = new Headers(customHeaders)
  if (!skipAuth) {
    const token = useAuthStore.getState().accessToken
    if (token) {
      headers.set('Authorization', `Bearer ${token}`)
    }
  }
  if (workspaceId) {
    headers.set('X-Workspace-ID', workspaceId)
  }

  let requestBody: BodyInit | undefined
  if (formBody) {
    const form = new URLSearchParams()
    for (const [key, value] of Object.entries(formBody)) {
      if (value !== undefined && value !== null && value !== '') {
        form.set(key, value)
      }
    }
    headers.set('Content-Type', 'application/x-www-form-urlencoded')
    requestBody = form.toString()
  } else if (body instanceof FormData) {
    requestBody = body
  } else if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
    requestBody = JSON.stringify(body)
  }

  let response: Response
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: requestBody,
      signal,
      credentials,
    })
  } catch (err) {
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: err instanceof Error ? err.message : 'Network request failed',
      isNetworkError: true,
    })
  }

  if (response.status === 204) {
    return undefined as T
  }

  if (response.ok && responseType === 'blob') return await response.blob() as T

  const contentType = response.headers.get('content-type') ?? ''
  const isJson = contentType.includes('application/json')
  const parsed = isJson
    ? await response.json().catch(() => null)
    : await response.text().catch(() => null)

  if (!response.ok) {
    const error = parseErrorEnvelope(response.status, parsed)
    if (!skipAuthRedirect && isAuthExpirationError(error)) {
      triggerAuthExpirationOnce()
    }
    throw error
  }

  return parsed as T
}
