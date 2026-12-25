import {
  API_BASE_URL,
  type ApiError,
  isAuthExpirationError,
  parseErrorEnvelope,
  triggerAuthExpirationOnce,
} from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import type { NativeSseEnvelope } from '../chat/stream-reducer'
import type { ImageAttachment } from './media'
import { createClientRequestId } from './request-meta'

export const RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 15000] as const
export const MAX_RECONNECT_ATTEMPTS = RECONNECT_BACKOFF_MS.length

const TERMINAL_HTTP_STATUSES = new Set([401, 403, 404, 409, 422])

export interface StreamErrorPayload {
  status?: number
  code: string
  message: string
  requestId: string
}

export interface StreamSessionOptions {
  workspaceId: string
  sessionId: string
  signal: AbortSignal
  lastEventId?: string | null
  initialContent?: string | null
  attachments?: ImageAttachment[]
  keepOpen?: boolean
  requestId?: string
  onOpen?: (requestId: string) => void
  onEvent: (envelope: NativeSseEnvelope, requestId: string) => void
  onReconnecting?: (attempt: number, maxAttempts: number, delayMs: number) => void
  onError: (error: StreamErrorPayload) => void
  onComplete: () => void
  fetchImpl?: typeof fetch
  sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>
}

function defaultAbortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function parseSseFrame(rawBlock: string): NativeSseEnvelope | null {
  const lines = rawBlock.split('\n')
  let id: string | undefined
  let event: string | undefined
  const dataLines: string[] = []

  for (const rawLine of lines) {
    if (!rawLine || rawLine.startsWith(':')) continue
    const sep = rawLine.indexOf(':')
    const field = sep === -1 ? rawLine : rawLine.slice(0, sep)
    let value = sep === -1 ? '' : rawLine.slice(sep + 1)
    if (value.startsWith(' ')) {
      value = value.slice(1)
    }
    if (field === 'id') {
      id = value
    } else if (field === 'event') {
      event = value
    } else if (field === 'data') {
      dataLines.push(value)
    }
  }

  if (!event && dataLines.length === 0) {
    return null
  }
  const joinedData = dataLines.join('\n').trim()
  let parsed: Record<string, unknown> = {}
  if (joinedData) {
    try {
      const jsonVal = JSON.parse(joinedData)
      if (jsonVal && typeof jsonVal === 'object' && !Array.isArray(jsonVal)) {
        parsed = jsonVal as Record<string, unknown>
      } else {
        parsed = { value: jsonVal }
      }
    } catch {
      parsed = { text: joinedData }
    }
  }
  return { id, event, data: parsed }
}

function isAbortError(err: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) return true
  return err instanceof Error && err.name === 'AbortError'
}

export async function streamSessionEvents(
  options: StreamSessionOptions,
): Promise<void> {
  const {
    workspaceId,
    sessionId,
    signal,
    initialContent,
    attachments,
    keepOpen = false,
    onOpen,
    onEvent,
    onReconnecting,
    onError,
    onComplete,
    fetchImpl = globalThis.fetch,
    sleepImpl = defaultAbortableSleep,
  } = options

  const baseRequestId = options.requestId ?? createClientRequestId()
  let cursorEventId = options.lastEventId ?? null
  let attempt = 0
  let sendInitialTurn = Boolean(initialContent?.trim() || attachments?.length)

  while (!signal.aborted) {
    const attemptRequestId =
      attempt === 0 ? baseRequestId : `${baseRequestId}-r${attempt}`
    const headers = new Headers()
    const token = useAuthStore.getState().accessToken
    if (token) {
      headers.set('Authorization', `Bearer ${token}`)
    }
    headers.set('X-Workspace-ID', workspaceId)
    headers.set('X-Request-ID', attemptRequestId)
    headers.set('Accept', 'text/event-stream')
    if (cursorEventId) {
      headers.set('Last-Event-ID', cursorEventId)
    }

    const usePost = sendInitialTurn && attempt === 0
    if (usePost) {
      headers.set('Content-Type', 'application/json')
    }

    let response: Response
    try {
      response = await fetchImpl(
        `${API_BASE_URL}/ai/sessions/${sessionId}/stream`,
        {
          method: usePost ? 'POST' : 'GET',
          headers,
          body: usePost
            ? JSON.stringify({ content: initialContent?.trim(), ...(attachments?.length ? { attachments } : {}) })
            : undefined,
          signal,
        },
      )
      sendInitialTurn = false
    } catch (err) {
      if (isAbortError(err, signal)) return
      if (attempt >= MAX_RECONNECT_ATTEMPTS) {
        onError({
          code: 'NETWORK_ERROR',
          message:
            err instanceof Error
              ? err.message
              : '流连接多次重连失败，请检查网络或手动恢复',
          requestId: attemptRequestId,
        })
        return
      }
      attempt += 1
      const delay =
        RECONNECT_BACKOFF_MS[Math.min(attempt - 1, RECONNECT_BACKOFF_MS.length - 1)]
      onReconnecting?.(attempt, MAX_RECONNECT_ATTEMPTS, delay)
      try {
        await sleepImpl(delay, signal)
      } catch {
        return
      }
      continue
    }

    const responseRequestId =
      response.headers.get('x-request-id') ?? attemptRequestId

    if (!response.ok) {
      const ct = response.headers.get('content-type') ?? ''
      const body = ct.includes('application/json')
        ? await response.json().catch(() => null)
        : await response.text().catch(() => null)
      const apiErr: ApiError = parseErrorEnvelope(response.status, body)

      if (isAuthExpirationError(apiErr)) {
        triggerAuthExpirationOnce()
      }

      if (TERMINAL_HTTP_STATUSES.has(response.status)) {
        onError({
          status: apiErr.status,
          code: apiErr.code,
          message: apiErr.message,
          requestId: responseRequestId,
        })
        return
      }

      if (attempt >= MAX_RECONNECT_ATTEMPTS) {
        onError({
          status: apiErr.status,
          code: apiErr.code,
          message: apiErr.message,
          requestId: responseRequestId,
        })
        return
      }
      attempt += 1
      const delay =
        RECONNECT_BACKOFF_MS[Math.min(attempt - 1, RECONNECT_BACKOFF_MS.length - 1)]
      onReconnecting?.(attempt, MAX_RECONNECT_ATTEMPTS, delay)
      try {
        await sleepImpl(delay, signal)
      } catch {
        return
      }
      continue
    }

    if (!response.body) {
      onOpen?.(responseRequestId)
      onComplete()
      return
    }

    if (attempt === 0) onOpen?.(responseRequestId)
    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let sawTerminalEvent = false

    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        buffer = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n')

        let delimiterIndex = buffer.indexOf('\n\n')
        while (delimiterIndex !== -1) {
          const rawBlock = buffer.slice(0, delimiterIndex)
          buffer = buffer.slice(delimiterIndex + 2)
          delimiterIndex = buffer.indexOf('\n\n')

          const envelope = parseSseFrame(rawBlock)
          if (!envelope) continue
          if (envelope.id?.trim()) {
            cursorEventId = envelope.id.trim()
          }
          onEvent(envelope, responseRequestId)

          const eventName = String(
            envelope.event || envelope.data.type || envelope.data.event || '',
          ).toUpperCase()
          if (eventName === 'REPLY_END') {
            onComplete()
            if (!keepOpen) {
              sawTerminalEvent = true
              return
            }
          }
          if (eventName === 'ERROR') {
            sawTerminalEvent = true
            return
          }
        }
      }

      buffer += decoder.decode()
      if (buffer.trim()) {
        const tail = parseSseFrame(buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n'))
        if (tail) {
          if (tail.id?.trim()) cursorEventId = tail.id.trim()
          onEvent(tail, responseRequestId)
          const eventName = String(
            tail.event || tail.data.type || tail.data.event || '',
          ).toUpperCase()
          if (eventName === 'REPLY_END' || eventName === 'ERROR') {
            sawTerminalEvent = true
            if (eventName === 'REPLY_END') onComplete()
            if (!keepOpen || eventName === 'ERROR') return
            sawTerminalEvent = false
          }
        }
      }
    } catch (err) {
      if (isAbortError(err, signal)) return
    } finally {
      try {
        await reader.cancel()
      } catch {
        // Ignore reader cleanup failures
      }
    }

    if (signal.aborted || sawTerminalEvent) {
      return
    }

    if (attempt >= MAX_RECONNECT_ATTEMPTS) {
      onError({
        code: 'STREAM_DISCONNECTED',
        message: '流连接已中断，已保留当前生成内容',
        requestId: responseRequestId,
      })
      return
    }

    attempt += 1
    const delay =
      RECONNECT_BACKOFF_MS[Math.min(attempt - 1, RECONNECT_BACKOFF_MS.length - 1)]
    onReconnecting?.(attempt, MAX_RECONNECT_ATTEMPTS, delay)
    try {
      await sleepImpl(delay, signal)
    } catch {
      return
    }
  }
}
