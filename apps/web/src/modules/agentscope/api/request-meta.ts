import { ApiError } from '@/lib/api-client'

export function createClientRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

export function extractErrorCode(error: unknown): string | undefined {
  if (error instanceof ApiError) {
    return error.code
  }
  return undefined
}

export function extractErrorRequestId(
  error: unknown,
  fallback?: string,
): string | undefined {
  if (error instanceof ApiError) {
    const rid = error.details.request_id
    if (typeof rid === 'string' && rid.trim()) {
      return rid
    }
  }
  return fallback
}

export function formatApiErrorMessage(
  error: unknown,
  defaultMessage: string,
): string {
  if (error instanceof ApiError) {
    return error.message || defaultMessage
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  return defaultMessage
}
