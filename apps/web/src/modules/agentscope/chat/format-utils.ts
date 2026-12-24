/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/utils/common.ts` & `platform.ts`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Modified for Synapse AgentScope chat formatting and keyboard hints.
 */

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function formatNumber(num: number): string {
  if (num < 1000) {
    return num.toLocaleString()
  }

  const units = [
    { value: 1e9, suffix: 'B' },
    { value: 1e6, suffix: 'M' },
    { value: 1e3, suffix: 'k' },
  ]

  for (const { value, suffix } of units) {
    if (num >= value) {
      const formatted = num / value
      const decimals = formatted >= 10 ? 1 : 2
      return formatted.toFixed(decimals).replace(/\.0+$/, '') + suffix
    }
  }

  return num.toLocaleString()
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  if (total < 60) {
    return `${total}s`
  }
  if (total < 3600) {
    const minutes = Math.floor(total / 60)
    const remaining = total % 60
    return remaining === 0 ? `${minutes}m` : `${minutes}m${remaining}s`
  }
  return `${Math.floor(total / 3600)}h`
}

export function parseIsoTimestampMs(value?: string | null): number {
  if (!value) return Number.NaN
  const trimmed = value.trim()
  if (!trimmed) return Number.NaN
  // Treat timezone-naive ISO strings from Python/AgentScope servers as UTC.
  const normalized = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(
    trimmed,
  )
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed
  return Date.parse(normalized)
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const uaData = (
    navigator as Navigator & { userAgentData?: { platform?: string } }
  ).userAgentData
  if (uaData?.platform) {
    return uaData.platform.toLowerCase().includes('mac')
  }
  return navigator.userAgent.toLowerCase().includes('mac')
}

export type SessionDateGroupKey = 'today' | 'last7Days' | 'last30Days' | 'earlier'

export interface SessionDateGroup<T> {
  key: SessionDateGroupKey
  label: string
  items: T[]
}

const SESSION_GROUP_LABELS: Record<SessionDateGroupKey, string> = {
  today: '今天',
  last7Days: '近 7 天',
  last30Days: '近 30 天',
  earlier: '更早',
}

export function groupSessionsByDate<
  T extends { updated_at?: string | null; created_at?: string | null },
>(sessions: readonly T[], nowMs: number = Date.now()): SessionDateGroup<T>[] {
  const now = new Date(nowMs)
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime()
  const startOfLast7Days = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 6,
  ).getTime()
  const startOfLast30Days = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 29,
  ).getTime()

  const buckets: Record<SessionDateGroupKey, T[]> = {
    today: [],
    last7Days: [],
    last30Days: [],
    earlier: [],
  }

  for (const session of sessions) {
    const ms = parseIsoTimestampMs(session.updated_at || session.created_at)
    if (Number.isNaN(ms)) {
      buckets.earlier.push(session)
    } else if (ms >= startOfToday) {
      buckets.today.push(session)
    } else if (ms >= startOfLast7Days) {
      buckets.last7Days.push(session)
    } else if (ms >= startOfLast30Days) {
      buckets.last30Days.push(session)
    } else {
      buckets.earlier.push(session)
    }
  }

  const order: SessionDateGroupKey[] = ['today', 'last7Days', 'last30Days', 'earlier']
  return order
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({
      key,
      label: SESSION_GROUP_LABELS[key],
      items: buckets[key],
    }))
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatMessageTimestamp(
  iso?: string | null,
  nowMs: number = Date.now(),
): string | null {
  const ms = parseIsoTimestampMs(iso)
  if (Number.isNaN(ms)) return null

  const diffMs = nowMs - ms
  if (Math.abs(diffMs) <= 60_000) {
    return '刚刚'
  }
  if (diffMs > 0 && diffMs < 3_600_000) {
    return `${Math.floor(diffMs / 60_000)} 分钟前`
  }

  const date = new Date(ms)
  const now = new Date(nowMs)
  const hhmm = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (isSameDay) {
    return hhmm
  }
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${hhmm}`
}
