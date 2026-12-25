import {
  CheckCircle2,
  Loader2,
  PauseCircle,
  PlayCircle,
  ShieldAlert,
  ShieldOff,
  XCircle,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { SchedulePublic } from '../api/schedules'

export const SCHEDULE_INTERVAL_PRESETS = [
  { label: '每 15 分钟', minutes: 15 },
  { label: '每小时', minutes: 60 },
  { label: '每 6 小时', minutes: 360 },
  { label: '每日一次', minutes: 1440 },
  { label: '每周一次', minutes: 10080 },
] as const

export function isValidScheduleInterval(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 43200
}

export interface ScheduleFormState {
  mode: 'create' | 'edit'
  target?: SchedulePublic
  name: string
  description: string
  agentId: string
  credentialId: string
  model: string
  prompt: string
  intervalMinutes: number
  trigger: 'cron' | 'interval'
  cron: string
  timezone: string
  sessionMode: 'stateful' | 'stateless'
  enabled: boolean
  fieldErrorName: string | null
  fieldErrorInterval: string | null
  fieldErrorPrompt: string | null
  generalError: string | null
  errorRequestId?: string | null
}

export function emptyScheduleForm(
  defaultAgentId = '',
  defaultCredId = '',
  defaultModel = '',
): ScheduleFormState {
  return {
    mode: 'create',
    name: '',
    description: '',
    agentId: defaultAgentId,
    credentialId: defaultCredId,
    model: defaultModel,
    prompt: '',
    intervalMinutes: 60,
    trigger: 'cron',
    cron: '0 9 * * *',
    timezone: 'Asia/Shanghai',
    sessionMode: 'stateless',
    enabled: true,
    fieldErrorName: null,
    fieldErrorInterval: null,
    fieldErrorPrompt: null,
    generalError: null,
    errorRequestId: null,
  }
}

export function renderScheduleStatusBadge(status: string) {
  if (status === 'active') {
    return (
      <Badge variant='secondary' className='gap-1 font-normal'>
        <PlayCircle className='size-3.5' aria-hidden='true' />
        <span>已启用</span>
      </Badge>
    )
  }
  if (status === 'paused_revoked') {
    return (
      <Badge variant='destructive' className='gap-1 font-normal'>
        <ShieldAlert className='size-3.5' aria-hidden='true' />
        <span>已撤权停用</span>
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='gap-1 font-normal'>
      <PauseCircle className='size-3.5' aria-hidden='true' />
      <span>已暂停</span>
    </Badge>
  )
}

export function renderDispatchStatusBadge(status: string) {
  if (status === 'succeeded') {
    return (
      <Badge variant='secondary' className='gap-1 font-normal'>
        <CheckCircle2 className='size-3.5' aria-hidden='true' />
        <span>执行成功</span>
      </Badge>
    )
  }
  if (status === 'failed') {
    return (
      <Badge variant='destructive' className='gap-1 font-normal'>
        <XCircle className='size-3.5' aria-hidden='true' />
        <span>执行失败</span>
      </Badge>
    )
  }
  if (status === 'revoked') {
    return (
      <Badge variant='destructive' className='gap-1 font-normal'>
        <ShieldOff className='size-3.5' aria-hidden='true' />
        <span>权限未通过 · 已拦截</span>
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='gap-1 font-normal'>
      <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
      <span>执行中</span>
    </Badge>
  )
}
