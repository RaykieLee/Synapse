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
