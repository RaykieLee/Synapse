import { CheckCircle2, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { ManagedResourcePublic } from '../api/resources'
import type { ResourceScope } from '../permissions'

export type McpPageTab = 'endpoints' | 'governance' | 'marketplace'
export type McpTransport = 'http' | 'sse' | 'stdio'
export type ToolAction = 'allow' | 'ask' | 'deny'
export type ScopeFilter = 'all' | ResourceScope

export interface McpFormState {
  mode: 'create' | 'edit'
  target?: ManagedResourcePublic
  name: string
  description: string
  scope: ResourceScope
  transport: McpTransport
  url: string
  command: string
  argsText: string
  authHeader: string
  clearAuthHeader: boolean
  showAuthHeader: boolean
  fieldErrorName: string | null
  fieldErrorUrl: string | null
  fieldErrorCommand: string | null
  generalError: string | null
  errorRequestId?: string | null
}

export function emptyMcpForm(): McpFormState {
  return {
    mode: 'create',
    name: '',
    description: '',
    scope: 'personal',
    transport: 'http',
    url: '',
    command: '',
    argsText: '',
    authHeader: '',
    clearAuthHeader: false,
    showAuthHeader: false,
    fieldErrorName: null,
    fieldErrorUrl: null,
    fieldErrorCommand: null,
    generalError: null,
    errorRequestId: null,
  }
}

export interface PolicyFormState {
  mode: 'create' | 'edit'
  toolName: string
  action: ToolAction
  note: string
  fieldErrorToolName: string | null
  generalError: string | null
  errorRequestId?: string | null
}

export function emptyPolicyForm(): PolicyFormState {
  return {
    mode: 'create',
    toolName: '',
    action: 'ask',
    note: '',
    fieldErrorToolName: null,
    generalError: null,
    errorRequestId: null,
  }
}

export function isAuditDateRangeValid(fromDt: string, toDt: string): boolean {
  if (!fromDt || !toDt) return true
  const fromTs = Date.parse(fromDt)
  const toTs = Date.parse(toDt)
  if (Number.isNaN(fromTs) || Number.isNaN(toTs)) return true
  return fromTs <= toTs
}

export function renderPolicyActionBadge(action: ToolAction) {
  if (action === 'allow') {
    return (
      <Badge variant='secondary' className='gap-1 font-normal'>
        <CheckCircle2 className='size-3.5' aria-hidden='true' />
        <span>自动放行 (allow)</span>
      </Badge>
    )
  }
  if (action === 'deny') {
    return (
      <Badge variant='destructive' className='gap-1 font-normal'>
        <ShieldOff className='size-3.5' aria-hidden='true' />
        <span>禁止执行 (deny)</span>
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='gap-1 font-normal'>
      <ShieldAlert className='size-3.5' aria-hidden='true' />
      <span>人工审批 (ask)</span>
    </Badge>
  )
}

export function renderAuditDecisionBadge(decision: string) {
  const lowered = decision.toLowerCase()
  if (lowered === 'allow' || lowered === 'approved') {
    return (
      <Badge variant='secondary' className='gap-1 font-normal'>
        <ShieldCheck className='size-3.5' aria-hidden='true' />
        <span>{lowered === 'approved' ? '人工允许' : '策略放行'}</span>
      </Badge>
    )
  }
  if (lowered === 'denied' || lowered === 'deny' || lowered === 'blocked') {
    return (
      <Badge variant='destructive' className='gap-1 font-normal'>
        <ShieldOff className='size-3.5' aria-hidden='true' />
        <span>{lowered === 'denied' ? '人工拒绝' : '策略拦截'}</span>
      </Badge>
    )
  }
  if (lowered === 'expired') {
    return (
      <Badge variant='outline' className='gap-1 font-normal'>
        <ShieldAlert className='size-3.5' aria-hidden='true' />
        <span>审批过期</span>
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='gap-1 font-normal'>
      <ShieldAlert className='size-3.5' aria-hidden='true' />
      <span>{decision}</span>
    </Badge>
  )
}
