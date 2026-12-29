import { synapseQueryKey } from '@/lib/query-keys'
import type { BotItemStatus } from '../api/bots'

export const BOT_ITEM_STATUS_ORDER: readonly BotItemStatus[] = [
  'planned',
  'working',
  'waiting',
  'needs_you',
  'done',
  'canceled',
]

export const BOT_ITEM_STATUS_LABELS: Record<BotItemStatus, string> = {
  planned: '计划中',
  working: '执行中',
  waiting: '等待中',
  needs_you: '需要你',
  done: '已完成',
  canceled: '已取消',
}

export const BOT_RUN_STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  waiting: '等待答复',
  completed: '执行完成',
  failed: '执行失败',
  canceled: '已取消',
}

export const BOT_ACCEPTANCE_LABELS: Record<string, string> = {
  pending: '待业务验收',
  passed: '业务验收通过',
  failed: '业务验收未通过',
}

export const BOT_TRIGGER_LABELS: Record<string, string> = {
  message: '对话消息',
  home: '对话消息',
  home_message: '对话消息',
  manual: '侧会话消息',
  answer: '答复续跑',
  schedule: '定时触发',
  event: '事件触发',
  wait_event: '等待事件',
  wait_timeout: '等待超时',
  retry: '失败重试',
  channel: '外部渠道',
}

export const BOT_SOURCE_LABELS: Record<string, string> = {
  home: '主会话',
  schedule: '定时任务',
  event: '事件',
  wait: '一次性等待',
  channel: '外部渠道',
  manual: '手动创建',
}

export const ACTIVE_RUN_STATUSES = new Set(['queued', 'running', 'waiting'])

export function isActiveRunStatus(status: string | null | undefined): boolean {
  return Boolean(status && ACTIVE_RUN_STATUSES.has(status))
}

export function formatBotDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

export interface BotQueryScope {
  userId: string | null | undefined
  tenantId: string | null | undefined
  workspaceId: string
}

export function botQueryKey(
  scope: BotQueryScope,
  botId?: string | null,
  ...params: Array<string | number | boolean | null | undefined>
): readonly unknown[] {
  return synapseQueryKey(
    scope.userId,
    scope.tenantId,
    scope.workspaceId,
    'agentscope',
    'bots',
    botId ?? 'list',
    ...params,
  )
}

export function botStatusBadgeClass(status: string): string {
  switch (status) {
    case 'planned':
    case 'queued':
      return 'border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300'
    case 'working':
    case 'running':
      return 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300'
    case 'waiting':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
    case 'needs_you':
      return 'border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300'
    case 'done':
    case 'completed':
    case 'passed':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    case 'failed':
      return 'border-destructive/30 bg-destructive/10 text-destructive'
    case 'canceled':
    default:
      return 'border-border bg-muted/60 text-muted-foreground'
  }
}
