import { useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  AlertCircle,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { formatApiErrorMessage } from '../../api/request-meta'
import { listToolPolicies } from '../../api/tool-policies'
import { PERMISSION_MODES, type AgentDraftState } from '../schema'

export interface RiskApprovalTabProps {
  workspaceId: string
  draft: AgentDraftState
  readOnly: boolean
  onChange: (updater: (prev: AgentDraftState) => AgentDraftState) => void
}

const POLICY_ACTION_META = {
  allow: {
    label: '允许',
    variant: 'success' as const,
    icon: ShieldCheck,
  },
  ask: {
    label: '人工审批',
    variant: 'warning' as const,
    icon: ShieldAlert,
  },
  deny: {
    label: '拒绝',
    variant: 'danger' as const,
    icon: ShieldX,
  },
}

export function RiskApprovalTab({
  workspaceId,
  draft,
  readOnly,
  onChange,
}: RiskApprovalTabProps) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const stopOnRejectId = useId()
  const retriesLimitId = useId()

  const policiesQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'tool-policies',
    ),
    queryFn: () => listToolPolicies({ workspaceId }),
    enabled: Boolean(workspaceId),
    retry: false,
  })

  const mode = draft.behavior.permission_mode ?? 'default'
  const reactConfig = draft.behavior.chat_config?.react_config ?? {}
  const stopOnReject = reactConfig.stop_on_reject ?? false
  const awareness = draft.behavior.injection_config ?? {
    enabled: true,
    timezone: 'Asia/Shanghai',
    time_interval: 0.5,
    tool_retries_limit: 3,
    context_buffer_ratio: null,
    emit_hint_event: true,
  }

  const policies = policiesQuery.data?.items ?? []
  const highRiskTools = policiesQuery.data?.default_high_risk_tools ?? []

  return (
    <div className='space-y-4'>
      {/* 1. Permission & Safety Mode */}
      <section className='space-y-3 rounded-xl border border-border/80 bg-background p-4 sm:p-5'>
        <div className='space-y-1'>
          <h2 className='flex items-center gap-1.5 text-sm font-semibold text-foreground'>
            <ShieldAlert
              className='size-4 text-amber-600 dark:text-amber-400'
              aria-hidden='true'
            />
            <span>权限与安全模式</span>
          </h2>
          <p className='text-xs leading-relaxed text-muted-foreground'>
            决定智能体调用工具时的默认确认方式；工作区风控策略与沙箱限制始终优先。
          </p>
        </div>

        <div
          className='grid gap-2.5 sm:grid-cols-2'
          role='radiogroup'
          aria-label='权限与安全模式'
        >
          {PERMISSION_MODES.map((item) => {
            const selected = mode === item.value
            const isDanger = item.value === 'bypass'
            return (
              <button
                key={item.value}
                type='button'
                role='radio'
                disabled={readOnly}
                aria-checked={selected}
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      permission_mode: item.value,
                    },
                  }))
                }
                className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  selected
                    ? isDanger
                      ? 'border-destructive bg-destructive/[0.04] ring-1 ring-destructive/20'
                      : 'border-primary bg-primary/[0.04] ring-1 ring-primary/20'
                    : 'border-border/80 hover:bg-muted/40'
                } ${isDanger ? 'sm:col-span-2' : ''}`}
              >
                <div className='flex w-full items-center justify-between gap-2'>
                  <span className='text-sm font-medium text-foreground'>
                    {item.title}
                  </span>
                  <Badge variant={item.tone} className='text-[10px] font-normal'>
                    {item.badge}
                  </Badge>
                </div>
                <span className='text-xs leading-relaxed text-muted-foreground'>
                  {item.desc}
                </span>
              </button>
            )
          })}
        </div>
      </section>

      {/* 2. Rejection & Circuit Breaker */}
      <section className='space-y-3 rounded-xl border border-border/80 bg-background p-4 sm:p-5'>
        <div className='space-y-1'>
          <h2 className='text-sm font-semibold text-foreground'>拒绝与熔断联动</h2>
          <p className='text-xs text-muted-foreground'>
            控制工具审批被拒绝后的推理行为与连续失败熔断阈值（与「高级参数」同步）。
          </p>
        </div>

        <div className='divide-y divide-border/70 rounded-xl border border-border/70 bg-muted/15'>
          <div className='flex items-center justify-between gap-4 px-3.5 py-3'>
            <div className='space-y-0.5'>
              <Label htmlFor={stopOnRejectId} className='text-sm font-medium'>
                工具被拒绝时停止推理
              </Label>
              <p className='text-xs text-muted-foreground'>
                开启后，当人工或策略拒绝工具调用时直接结束当前轮次。
              </p>
            </div>
            <Switch
              id={stopOnRejectId}
              disabled={readOnly}
              checked={stopOnReject}
              onCheckedChange={(checked) =>
                onChange((prev) => ({
                  ...prev,
                  behavior: {
                    ...prev.behavior,
                    chat_config: {
                      ...(prev.behavior.chat_config ?? {}),
                      react_config: {
                        ...(prev.behavior.chat_config?.react_config ?? {}),
                        stop_on_reject: checked,
                      },
                    },
                  },
                }))
              }
            />
          </div>

          <div className='flex flex-col justify-between gap-3 px-3.5 py-3 sm:flex-row sm:items-center'>
            <div className='space-y-0.5'>
              <Label htmlFor={retriesLimitId} className='text-sm font-medium'>
                工具连续失败熔断阈值
              </Label>
              <p className='text-xs text-muted-foreground'>
                {awareness.enabled
                  ? '同一工具连续失败达到该次数时向模型注入熔断提醒（范围：3 – 20）。'
                  : '当前已在「高级参数」中关闭环境感知注入（InjectionConfig），重新开启后此阈值生效。'}
              </p>
            </div>
            {awareness.enabled ? (
              <Input
                id={retriesLimitId}
                type='number'
                min={3}
                max={20}
                disabled={readOnly}
                value={awareness.tool_retries_limit}
                onChange={(e) => {
                  const num = e.currentTarget.valueAsNumber
                  if (!Number.isFinite(num)) return
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      injection_config: {
                        ...(prev.behavior.injection_config ?? awareness),
                        tool_retries_limit: Math.max(
                          3,
                          Math.min(20, Math.round(num)),
                        ),
                      },
                    },
                  }))
                }}
                className='h-9 w-24 shrink-0 text-sm tabular-nums'
              />
            ) : (
              <Badge variant='outline' className='w-fit text-[11px] font-normal'>
                已关闭感知注入
              </Badge>
            )}
          </div>
        </div>
      </section>

      {/* 3. Workspace Tool Policies (Read-only Snapshot) */}
      <section className='space-y-3 rounded-xl border border-border/80 bg-background p-4 sm:p-5'>
        <div className='flex flex-wrap items-start justify-between gap-2'>
          <div className='space-y-1'>
            <h2 className='text-sm font-semibold text-foreground'>
              工作区工具风控策略（只读总览）
            </h2>
            <p className='text-xs leading-relaxed text-muted-foreground'>
              工作区显式允许、人工审批与拒绝策略始终优先于智能体权限模式。
            </p>
          </div>
          {policiesQuery.isSuccess && (
            <Badge variant='secondary' className='text-[11px] font-normal tabular-nums'>
              已配置 {policies.length} 条
            </Badge>
          )}
        </div>

        {policiesQuery.isLoading ? (
          <div className='flex items-center gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-3 text-xs text-muted-foreground'>
            <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
            <span>正在读取工作区风控策略…</span>
          </div>
        ) : policiesQuery.isError ? (
          <Alert role='status' className='rounded-lg'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription className='text-xs'>
              {formatApiErrorMessage(
                policiesQuery.error,
                '暂时无法读取工作区工具风控策略。',
              )}
            </AlertDescription>
          </Alert>
        ) : (
          <div className='space-y-3'>
            {highRiskTools.length > 0 && (
              <div className='space-y-1.5'>
                <p className='text-xs font-medium text-muted-foreground'>
                  默认高危工具（受工作区策略严格保护）
                </p>
                <div className='flex flex-wrap gap-1.5'>
                  {highRiskTools.map((toolName) => (
                    <Badge
                      key={toolName}
                      variant='outline'
                      className='font-mono text-[11px] font-normal'
                    >
                      {toolName}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {policies.length === 0 ? (
              <p className='rounded-lg border border-dashed border-border/80 bg-muted/15 px-3 py-3 text-xs text-muted-foreground'>
                当前工作区暂未配置自定义工具风控规则，系统将按默认高危保护与智能体权限模式执行。
              </p>
            ) : (
              <ul className='divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70'>
                {policies.map((policy) => {
                  const meta =
                    POLICY_ACTION_META[policy.action] ?? POLICY_ACTION_META.ask
                  const Icon = meta.icon
                  return (
                    <li
                      key={policy.id}
                      className='flex flex-wrap items-center justify-between gap-2 bg-muted/10 px-3.5 py-2.5 text-xs'
                    >
                      <div className='min-w-0 flex-1 space-y-0.5'>
                        <span className='block truncate font-mono font-medium text-foreground'>
                          {policy.tool_name}
                        </span>
                        {policy.note && (
                          <span className='block text-[11px] text-muted-foreground'>
                            {policy.note}
                          </span>
                        )}
                      </div>
                      <Badge
                        variant={meta.variant}
                        className='gap-1 text-[11px] font-normal'
                      >
                        <Icon className='size-3' aria-hidden='true' />
                        <span>{meta.label}</span>
                      </Badge>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
