import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarClock,
  CheckCircle2,
  History,
  Loader2,
  Lock,
  PauseCircle,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldOff,
  Trash2,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { AgentPagesNav } from './agent-pages-nav'
import { listAgents } from './api/agents'
import { listCredentials } from './api/credentials'
import {
  createClientRequestId,
  extractErrorCode,
  extractErrorRequestId,
  formatApiErrorMessage,
} from './api/request-meta'
import {
  createSchedule,
  deleteSchedule,
  listScheduleDispatches,
  previewSchedule,
  listSchedules,
  runScheduleNow,
  updateSchedule,
  type SchedulePublic,
} from './api/schedules'
import { ModelSelector } from './model-selector'
import { computeAgentScopePermissions } from './permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  WorkspaceReadOnlyBanner,
} from './shared-badges'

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

interface ScheduleFormState {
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

function emptyScheduleForm(defaultAgentId = '', defaultCredId = '', defaultModel = ''): ScheduleFormState {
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

function renderScheduleStatusBadge(status: string) {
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

function renderDispatchStatusBadge(status: string) {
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

export function SchedulesPage({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspace = useActiveWorkspace()
  const queryClient = useQueryClient()

  const perms = computeAgentScopePermissions({
    permissions,
    isSuperuser: Boolean(user?.is_superuser),
    workspace: activeWorkspace,
  })

  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState<ScheduleFormState>(() => emptyScheduleForm())
  const [deleteTarget, setDeleteTarget] = useState<SchedulePublic | null>(null)
  const [historyTarget, setHistoryTarget] = useState<SchedulePublic | null>(null)
  const [runningScheduleId, setRunningScheduleId] = useState<string | null>(null)
  const [cardNotice, setCardNotice] = useState<
    Record<string, { message: string; requestId?: string; isConflict?: boolean }>
  >({})

  const nameInputId = useId()
  const nameErrId = useId()
  const descInputId = useId()
  const agentSelectId = useId()
  const intervalInputId = useId()
  const intervalErrId = useId()
  const promptInputId = useId()
  const promptErrId = useId()
  const enabledCheckId = useId()

  const schedulesQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'schedules',
      {},
    ),
    queryFn: () => listSchedules({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const agentsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'agents',
    ),
    queryFn: () => listAgents({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const credentialsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'credentials',
    ),
    queryFn: () => listCredentials({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const dispatchesQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'schedule-dispatches',
      historyTarget?.id ?? 'none',
      {},
    ),
    queryFn: () =>
      listScheduleDispatches({
        workspaceId,
        scheduleId: historyTarget!.id,
      }),
    enabled: Boolean(workspaceId && perms.canRead && historyTarget),
  })

  const preview = useQuery({
    queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope', 'schedule-preview', form.cron, form.timezone),
    queryFn: ({ signal }) => previewSchedule(workspaceId, form.cron.trim(), form.timezone.trim(), signal),
    enabled: dialogOpen && form.trigger === 'cron' && Boolean(form.cron.trim() && form.timezone.trim()),
    retry: false,
  })

  const invalidateSchedules = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'schedules',
      ),
    })
  }

  const saveMutation = useMutation({
    mutationFn: async (current: ScheduleFormState) => {
      const requestId = createClientRequestId()
      if (current.mode === 'create') {
        return createSchedule({
          workspaceId,
          requestId,
          body: {
            name: current.name.trim(),
            description: current.description.trim(),
            agent_id: current.agentId,
            credential_id: current.credentialId || null,
            model: current.model,
            prompt: current.prompt.trim(),
            interval_minutes: current.intervalMinutes,
          cron_expr: current.trigger === 'cron' ? current.cron.trim() : null,
          timezone: current.timezone.trim(),
          session_mode: current.sessionMode,
            enabled: current.enabled,
          },
        })
      }
      return updateSchedule({
        workspaceId,
        scheduleId: current.target!.id,
        requestId,
        body: {
          name: current.name.trim(),
          description: current.description.trim(),
          agent_id: current.agentId,
          credential_id: current.credentialId || null,
          model: current.model,
          prompt: current.prompt.trim(),
          interval_minutes: current.intervalMinutes,
          cron_expr: current.trigger === 'cron' ? current.cron.trim() : null,
          timezone: current.timezone.trim(),
          session_mode: current.sessionMode,
          enabled: current.enabled,
        },
      })
    },
    onSuccess: async () => {
      toast.success(
        form.mode === 'create' ? '个人定时任务已创建' : '个人定时任务已更新',
      )
      setDialogOpen(false)
      await invalidateSchedules()
    },
    onError: async (err) => {
      const rid = extractErrorRequestId(err)
      if (err instanceof ApiError && err.status === 404) {
        setDialogOpen(false)
        toast.error('该定时任务或关联资源不存在或无权访问')
        await invalidateSchedules()
        return
      }
      setForm((prev) => ({
        ...prev,
        generalError: formatApiErrorMessage(err, '保存定时任务失败'),
        errorRequestId: rid,
      }))
    },
  })

  const toggleMutation = useMutation({
    mutationFn: async ({
      schedule,
      enabled,
    }: {
      schedule: SchedulePublic
      enabled: boolean
    }) =>
      updateSchedule({
        workspaceId,
        scheduleId: schedule.id,
        requestId: createClientRequestId(),
        body: { enabled },
      }),
    onSuccess: async (_data, vars) => {
      toast.success(vars.enabled ? '定时任务已重新启用' : '定时任务已暂停')
      setCardNotice((prev) => {
        const next = { ...prev }
        delete next[vars.schedule.id]
        return next
      })
      await invalidateSchedules()
    },
    onError: async (err, vars) => {
      const rid = extractErrorRequestId(err)
      const msg = formatApiErrorMessage(err, '更新任务状态失败')
      setCardNotice((prev) => ({
        ...prev,
        [vars.schedule.id]: { message: msg, requestId: rid },
      }))
      if (err instanceof ApiError && (err.status === 403 || err.status === 409)) {
        await invalidateSchedules()
      }
    },
  })

  const runNowMutation = useMutation({
    mutationFn: async (schedule: SchedulePublic) => {
      setRunningScheduleId(schedule.id)
      return runScheduleNow({
        workspaceId,
        scheduleId: schedule.id,
        requestId: createClientRequestId(),
      })
    },
    onSuccess: async (dispatch, schedule) => {
      if (dispatch.status === 'succeeded') toast.success('已完成本次执行')
      else toast.error(dispatch.error_message ?? '本次执行未完成，请查看执行记录')
      setCardNotice((prev) => {
        const next = { ...prev }
        delete next[schedule.id]
        return next
      })
      await Promise.all([
        invalidateSchedules(),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'schedule-dispatches',
            schedule.id,
          ),
        }),
      ])
    },
    onError: async (err, schedule) => {
      const rid = extractErrorRequestId(err)
      const code = extractErrorCode(err)
      if (err instanceof ApiError && err.status === 409 && code === 'PREVIOUS_RUN_ACTIVE') {
        const msg =
          '上一次执行尚未结束（分布式租约仍处于占用状态），为防止并发重复运行已拦截本次触发，请在执行记录中查看进度或稍后重试。'
        toast.warning(msg)
        setCardNotice((prev) => ({
          ...prev,
          [schedule.id]: { message: msg, requestId: rid, isConflict: true },
        }))
        await queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'schedule-dispatches',
            schedule.id,
          ),
        })
        return
      }
      const msg = formatApiErrorMessage(err, '触发定时任务执行失败')
      setCardNotice((prev) => ({
        ...prev,
        [schedule.id]: { message: msg, requestId: rid },
      }))
      if (err instanceof ApiError && (err.status === 403 || err.status === 409)) {
        await Promise.all([
          invalidateSchedules(),
          queryClient.invalidateQueries({
            queryKey: synapseQueryKey(
              user?.id,
              tenantId,
              workspaceId,
              'workspace-detail',
            ),
          }),
        ])
      }
    },
    onSettled: () => {
      setRunningScheduleId(null)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (target: SchedulePublic) =>
      deleteSchedule({
        workspaceId,
        scheduleId: target.id,
        requestId: createClientRequestId(),
      }),
    onSuccess: async () => {
      toast.success('已删除定时任务')
      setDeleteTarget(null)
      await invalidateSchedules()
    },
    onError: async (err) => {
      toast.error(formatApiErrorMessage(err, '删除定时任务失败'))
      if (err instanceof ApiError && err.status === 404) {
        setDeleteTarget(null)
        await invalidateSchedules()
      }
    },
  })

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
        <AgentPagesNav workspaceId={workspaceId} />
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const agents = agentsQuery.data?.items ?? []
  const credentials = credentialsQuery.data?.items ?? []
  const schedules = schedulesQuery.data?.items ?? []
  const revokedCount = schedules.filter((s) => s.status === 'paused_revoked').length

  const openCreate = () => {
    const firstAgent = agents[0]
    const defaultCredId =
      firstAgent?.default_credential_available && firstAgent.default_credential_id
        ? firstAgent.default_credential_id
        : ''
    const defaultModel =
      firstAgent?.default_credential_available && firstAgent.default_model
        ? firstAgent.default_model
        : ''
    setForm(
      emptyScheduleForm(
        firstAgent?.id ?? '',
        defaultCredId,
        defaultModel,
      ),
    )
    setDialogOpen(true)
  }

  const openEdit = (item: SchedulePublic) => {
    setForm({
      mode: 'edit',
      target: item,
      name: item.name,
      description: item.description,
      agentId: item.agent_id,
      credentialId: item.credential_id ?? '',
      model: item.model,
      prompt: item.prompt,
      intervalMinutes: item.interval_minutes,
      trigger: item.cron_expr ? 'cron' : 'interval',
      cron: item.cron_expr ?? '0 9 * * *',
      timezone: item.timezone || 'UTC',
      sessionMode: item.session_mode ?? 'stateless',
      enabled: item.enabled,
      fieldErrorName: null,
      fieldErrorInterval: null,
      fieldErrorPrompt: null,
      generalError: null,
      errorRequestId: null,
    })
    setDialogOpen(true)
  }

  const handleAgentChange = (nextAgentId: string) => {
    const agent = agents.find((a) => a.id === nextAgentId)
    setForm((prev) => ({
      ...prev,
      agentId: nextAgentId,
      credentialId:
        agent?.default_credential_available
          ? (agent.default_credential_id ?? '')
          : prev.credentialId,
      model:
        agent?.default_credential_available && agent.default_model
          ? agent.default_model
          : prev.model,
    }))
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (saveMutation.isPending) return
    if (!form.name.trim()) {
      setForm((prev) => ({
        ...prev,
        fieldErrorName: '请输入 1–120 个字符的任务名称',
      }))
      return
    }
    if (form.trigger === 'interval' && !isValidScheduleInterval(form.intervalMinutes)) {
      setForm((prev) => ({
        ...prev,
        fieldErrorInterval: '执行间隔需为 1 至 43200 分钟之间的整数',
      }))
      return
    }
    if (!form.prompt.trim()) {
      setForm((prev) => ({
        ...prev,
        fieldErrorPrompt: '请输入定时触发时发送给智能体的提示词',
      }))
      return
    }
    if (!form.agentId || !form.model) {
      setForm((prev) => ({
        ...prev,
        generalError: '请选择有效的智能体与模型路由',
      }))
      return
    }
    saveMutation.mutate(form)
  }

  return (
    <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
        <div className='space-y-1.5 min-w-0'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-semibold tracking-tight'>定时任务</h1>
            <Badge variant='outline' className='gap-1 font-normal'>
              <Lock className='size-3.5' aria-hidden='true' />
              <span>个人定时任务 · 仅以本人身份可见与调度</span>
            </Badge>
          </div>
          <p className='text-sm text-muted-foreground'>
            所有任务仅由本人创建和查看；触发前由主库分布式租约锁防止多实例重复执行，并实时复检当前空间成员资格与 agent:execute 权限。
          </p>
        </div>

        {perms.canExecute && (
          <Button
            type='button'
            onClick={openCreate}
            className='min-h-11 shrink-0 gap-1.5'
          >
            <Plus className='size-4' aria-hidden='true' />
            <span>新建定时任务</span>
          </Button>
        )}
      </div>

      <WorkspaceReadOnlyBanner reason={perms.chatReadOnlyReason} />

      {revokedCount > 0 && (
        <Alert variant='destructive' role='alert'>
          <ShieldAlert className='size-4' aria-hidden='true' />
          <AlertTitle>任务自动停用警告</AlertTitle>
          <AlertDescription>
            存在 {revokedCount} 个定时任务因权限撤销、空间归档或绑定资源失效被系统自动停用（paused_revoked）。遵循安全契约，成员权限或空间恢复后任务不会自动复活，需您核对后手动重新启用。
          </AlertDescription>
        </Alert>
      )}

      {schedulesQuery.isLoading ? (
        <div className='space-y-3'>
          <Skeleton className='h-32 w-full' />
          <Skeleton className='h-32 w-full' />
        </div>
      ) : schedulesQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载定时任务失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {formatApiErrorMessage(schedulesQuery.error, '无法获取定时任务列表')}
            </p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(schedulesQuery.error)}
            />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void schedulesQuery.refetch()}
              className='min-h-11 gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : schedules.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-base'>
              <CalendarClock className='size-4' aria-hidden='true' />
              <span>暂无个人定时任务</span>
            </CardTitle>
            <CardDescription>
              创建一个由主库租约协调、按固定周期自动触发智能体对话的个人定时任务。
            </CardDescription>
          </CardHeader>
          {perms.canExecute && (
            <CardContent>
              <Button type='button' onClick={openCreate} className='min-h-11 gap-1.5'>
                <Plus className='size-4' aria-hidden='true' />
                <span>新建定时任务</span>
              </Button>
            </CardContent>
          )}
        </Card>
      ) : (
        <div className='space-y-4'>
          {schedules.map((item) => {
            const notice = cardNotice[item.id]
            const isRevoked = item.status === 'paused_revoked'
            const isRunningNow = runningScheduleId === item.id

            return (
              <Card key={item.id}>
                <CardHeader className='space-y-2'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex flex-wrap items-center gap-2 min-w-0'>
                      <CardTitle className='text-base break-words'>
                        {item.name}
                      </CardTitle>
                      {renderScheduleStatusBadge(item.status)}
                      <Badge variant='outline'>{item.session_mode === 'stateful' ? '有状态会话' : '无状态会话'}</Badge>
                    </div>
                    <span className='text-xs text-muted-foreground'>
                      {item.cron_expr ? <code>{item.cron_expr}</code> : '每 ' + item.interval_minutes + ' 分钟'}
                      {' · ' + item.timezone + ' · '}
                      {item.enabled ? '下次 ' + new Date(item.next_run_at).toLocaleString('zh-CN', { timeZone: item.timezone }) : '已暂停'}
                    </span>
                  </div>
                  <CardDescription className='text-xs'>
                    智能体：{item.agent_name || '已失效'} · 凭据：
                    {item.credential_name || '已失效'} · 模型：
                    <span className='font-mono'>{item.model}</span>
                  </CardDescription>
                </CardHeader>

                <CardContent className='space-y-3'>
                  {item.last_run_at && <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                    <span>上次执行 {new Date(item.last_run_at).toLocaleString('zh-CN', { timeZone: item.timezone })}</span>
                    {renderDispatchStatusBadge(item.last_run_status ?? '')}
                  </div>}
                  {item.description && (
                    <p className='text-xs text-muted-foreground'>
                      {item.description}
                    </p>
                  )}

                  {isRevoked && (
                    <Alert variant='destructive' role='alert'>
                      <ShieldAlert className='size-4' aria-hidden='true' />
                      <AlertTitle>任务已因撤权/异常停用（paused_revoked）</AlertTitle>
                      <AlertDescription className='space-y-2 text-xs'>
                        <p>
                          停用原因：
                          {item.status_reason ||
                            '成员权限变更、空间归档或原绑定智能体/凭据不可用。'}
                        </p>
                        <p>
                          恢复说明：权限或空间恢复后，系统不会自动恢复运行；请确认执行权与绑定配置有效后手动重新启用。
                        </p>
                        {perms.canExecute && (
                          <div className='flex flex-wrap gap-2 pt-1'>
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              disabled={toggleMutation.isPending}
                              onClick={() =>
                                toggleMutation.mutate({
                                  schedule: item,
                                  enabled: true,
                                })
                              }
                              className='min-h-11'
                            >
                              核对并恢复启用
                            </Button>
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              onClick={() => openEdit(item)}
                              className='min-h-11'
                            >
                              编辑并重选配置
                            </Button>
                          </div>
                        )}
                      </AlertDescription>
                    </Alert>
                  )}

                  {item.status === 'paused' && (
                    <p className='text-xs text-muted-foreground'>
                      任务已手动暂停，不会按周期自动触发。
                    </p>
                  )}

                  {notice && (
                    <Alert
                      variant={notice.isConflict ? 'default' : 'destructive'}
                      role={notice.isConflict ? 'status' : 'alert'}
                    >
                      <AlertDescription className='text-xs'>
                        <p>{notice.message}</p>
                        <RequestIdCopyLine requestId={notice.requestId} />
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className='flex flex-wrap items-center gap-2 pt-1'>
                    {perms.canExecute && !isRevoked && (
                      <>
                        <Button
                          type='button'
                          size='sm'
                          disabled={isRunningNow || item.status !== 'active'}
                          onClick={() => runNowMutation.mutate(item)}
                          className='min-h-11 gap-1.5'
                        >
                          {isRunningNow ? (
                            <Loader2
                              className='size-3.5 animate-spin'
                              aria-hidden='true'
                            />
                          ) : (
                            <Play className='size-3.5' aria-hidden='true' />
                          )}
                          <span>{isRunningNow ? '正在触发…' : '立即执行'}</span>
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          disabled={toggleMutation.isPending}
                          onClick={() =>
                            toggleMutation.mutate({
                              schedule: item,
                              enabled: !item.enabled,
                            })
                          }
                          className='min-h-11'
                        >
                          {item.enabled ? '暂停任务' : '恢复启用'}
                        </Button>
                      </>
                    )}

                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() => setHistoryTarget(item)}
                      className='min-h-11 gap-1.5'
                    >
                      <History className='size-3.5' aria-hidden='true' />
                      <span>执行记录</span>
                    </Button>

                    {perms.canExecute && (
                      <>
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          onClick={() => openEdit(item)}
                          className='min-h-11 gap-1.5'
                        >
                          <Pencil className='size-3.5' aria-hidden='true' />
                          <span>编辑</span>
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          variant='destructive'
                          onClick={() => setDeleteTarget(item)}
                          className='min-h-11 gap-1.5'
                        >
                          <Trash2 className='size-3.5' aria-hidden='true' />
                          <span>删除</span>
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Create / Edit Schedule Dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (saveMutation.isPending) return
          setDialogOpen(next)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
          <form onSubmit={handleSubmit} className='space-y-4'>
            <DialogHeader>
              <DialogTitle>
                {form.mode === 'create' ? '新建个人定时任务' : '编辑定时任务'}
              </DialogTitle>
              <DialogDescription>
                配置执行智能体、模型与执行周期。若保存失败，已输入草稿将完整保留。
              </DialogDescription>
            </DialogHeader>

            {form.generalError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  <p>{form.generalError}</p>
                  <RequestIdCopyLine requestId={form.errorRequestId} />
                </AlertDescription>
              </Alert>
            )}

            <div className='space-y-1.5'>
              <Label htmlFor={nameInputId}>任务名称</Label>
              <Input
                id={nameInputId}
                value={form.name}
                maxLength={120}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    name: e.target.value,
                    fieldErrorName: null,
                  }))
                }
                aria-invalid={Boolean(form.fieldErrorName)}
                aria-describedby={form.fieldErrorName ? nameErrId : undefined}
                placeholder='例如：每日异常日志巡检汇总'
              />
              {form.fieldErrorName && (
                <p
                  id={nameErrId}
                  role='alert'
                  className='text-xs font-medium text-destructive'
                >
                  {form.fieldErrorName}
                </p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={descInputId}>任务说明（选填）</Label>
              <Input
                id={descInputId}
                value={form.description}
                maxLength={1000}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder='说明该周期性任务的巡检范围'
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={agentSelectId}>执行智能体</Label>
              <select
                id={agentSelectId}
                value={form.agentId}
                onChange={(e) => handleAgentChange(e.target.value)}
                className='border-input bg-background flex min-h-11 w-full rounded-md border px-3 py-2 text-sm'
              >
                <option value=''>请选择智能体…</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}（{a.scope === 'workspace' ? '空间共享' : '个人私有'}）
                  </option>
                ))}
              </select>
            </div>

            <ModelSelector
              workspaceId={workspaceId}
              credentials={credentials}
              credentialId={form.credentialId}
              model={form.model}
              canConfigureCredentials={perms.canConfigure}
              onCredentialChange={(nextCred) =>
                setForm((prev) => ({
                  ...prev,
                  credentialId: nextCred,
                  model: '',
                }))
              }
              onModelChange={(nextModel) =>
                setForm((prev) => ({ ...prev, model: nextModel }))
              }
            />

            <Label className='grid gap-2'>触发方式
              <select value={form.trigger} onChange={e => setForm({ ...form, trigger: e.target.value as ScheduleFormState['trigger'] })}
                className='border-input bg-background min-h-11 rounded-md border px-3 text-sm'>
                <option value='cron'>Cron</option><option value='interval'>固定间隔</option>
              </select>
            </Label>
            <Label className='grid gap-2'>IANA 时区
              <Input value={form.timezone} maxLength={128} list='schedule-timezones' onChange={e => setForm({ ...form, timezone: e.target.value })} />
            </Label>
            <datalist id='schedule-timezones'>
              {['Asia/Shanghai', 'UTC', 'America/New_York', 'Europe/London', 'Asia/Tokyo'].map(zone => <option key={zone} value={zone} />)}
            </datalist>
            {form.trigger === 'cron' ? <div className='space-y-2'>
              <Label className='grid gap-2'>Cron 表达式
                <Input value={form.cron} maxLength={120} placeholder='分 时 日 月 星期' onChange={e => setForm({ ...form, cron: e.target.value })}
                  aria-invalid={preview.isError} />
              </Label>
              <div className='flex flex-wrap gap-2'>
                {([['每天上午 9 点', '0 9 * * *'], ['每小时', '0 * * * *'], ['工作日上午 9 点', '0 9 * * 1-5']] as const).map(([label, expression]) => (
                  <Button key={expression} type='button' variant='outline' size='sm' aria-pressed={form.cron === expression} onClick={() => setForm({ ...form, cron: expression })}>{label}</Button>
                ))}
              </div>
              <p className='text-xs' aria-live='polite'>
                {preview.isError ? <span className='text-destructive'>{formatApiErrorMessage(preview.error, '无法计算下次执行时间')}</span>
                  : preview.isFetching ? '正在计算下次执行时间…' : preview.data ? '下次执行 ' + new Date(preview.data.next_run_at).toLocaleString('zh-CN', { timeZone: form.timezone.trim(), timeZoneName: 'short' })
                    : '依次输入分钟、小时、日期、月份和星期。'}
              </p>
            </div> : <div className='space-y-2'>
              <Label htmlFor={intervalInputId}>执行周期（分钟）</Label>
              <div className='flex flex-wrap gap-1.5'>
                {SCHEDULE_INTERVAL_PRESETS.map((preset) => (
                  <Button
                    key={preset.minutes}
                    type='button'
                    size='sm'
                    variant={
                      form.intervalMinutes === preset.minutes
                        ? 'secondary'
                        : 'outline'
                    }
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        intervalMinutes: preset.minutes,
                        fieldErrorInterval: null,
                      }))
                    }
                    className='min-h-11 text-xs'
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
              <Input
                id={intervalInputId}
                type='number'
                min={1}
                max={43200}
                value={form.intervalMinutes}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    intervalMinutes: Number.parseInt(e.target.value, 10) || 0,
                    fieldErrorInterval: null,
                  }))
                }
                aria-invalid={Boolean(form.fieldErrorInterval)}
                aria-describedby={
                  form.fieldErrorInterval ? intervalErrId : undefined
                }
              />
              {form.fieldErrorInterval && (
                <p
                  id={intervalErrId}
                  role='alert'
                  className='text-xs font-medium text-destructive'
                >
                  {form.fieldErrorInterval}
                </p>
              )}
            </div>}

            <Label className='grid gap-2'>会话模式
              <select value={form.sessionMode} onChange={e => setForm({ ...form, sessionMode: e.target.value as ScheduleFormState['sessionMode'] })}
                className='border-input bg-background min-h-11 rounded-md border px-3 text-sm'>
                <option value='stateful'>有状态会话</option><option value='stateless'>无状态会话</option>
              </select>
            </Label>
            <p className='text-xs text-muted-foreground'>有状态会话复用固定会话上下文。无状态会话每次触发都创建独立的新会话。</p>

            <div className='space-y-1.5'>
              <Label htmlFor={promptInputId}>执行提示词</Label>
              <Textarea
                id={promptInputId}
                rows={4}
                value={form.prompt}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    prompt: e.target.value,
                    fieldErrorPrompt: null,
                  }))
                }
                aria-invalid={Boolean(form.fieldErrorPrompt)}
                aria-describedby={form.fieldErrorPrompt ? promptErrId : undefined}
                placeholder='输入定时触发时发送给智能体的任务指令…'
              />
              {form.fieldErrorPrompt && (
                <p
                  id={promptErrId}
                  role='alert'
                  className='text-xs font-medium text-destructive'
                >
                  {form.fieldErrorPrompt}
                </p>
              )}
            </div>

            <label
              htmlFor={enabledCheckId}
              className='flex items-center gap-2 text-sm cursor-pointer'
            >
              <input
                id={enabledCheckId}
                type='checkbox'
                checked={form.enabled}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, enabled: e.target.checked }))
                }
              />
              <span>保存后立即保持启用状态</span>
            </label>

            <DialogFooter className='gap-2'>
              <Button
                type='button'
                variant='outline'
                disabled={saveMutation.isPending}
                onClick={() => setDialogOpen(false)}
                className='min-h-11'
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={saveMutation.isPending}
                className='min-h-11'
              >
                {saveMutation.isPending ? '正在保存…' : '保存任务'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dispatches History Dialog */}
      <Sheet
        open={Boolean(historyTarget)}
        onOpenChange={(open) => {
          if (!open) setHistoryTarget(null)
        }}
      >
        <SheetContent className='w-[calc(100%-1rem)] overflow-y-auto p-5 sm:max-w-xl'>
          <SheetHeader>
            <SheetTitle>{historyTarget?.name} · 执行记录</SheetTitle>
            <SheetDescription>
              展示每次周期调度或手动触发的派发结果与权限复检拦截记录。
            </SheetDescription>
          </SheetHeader>

          <div className='space-y-3' aria-live='polite'>
            <div className='flex justify-end'>
              <Button
                type='button'
                size='sm'
                variant='outline'
                disabled={dispatchesQuery.isFetching}
                onClick={() => void dispatchesQuery.refetch()}
                className='min-h-11 gap-1.5'
              >
                <RefreshCw className='size-3.5' aria-hidden='true' />
                <span>刷新记录</span>
              </Button>
            </div>

            {dispatchesQuery.isLoading ? (
              <Skeleton className='h-24 w-full' />
            ) : dispatchesQuery.isError ? (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  {formatApiErrorMessage(
                    dispatchesQuery.error,
                    '加载执行记录失败',
                  )}
                </AlertDescription>
              </Alert>
            ) : (dispatchesQuery.data?.items ?? []).length === 0 ? (
              <p className='rounded-md border border-dashed p-4 text-sm text-muted-foreground'>
                暂无执行记录。
              </p>
            ) : (
              <div className='space-y-2'>
                {(dispatchesQuery.data?.items ?? []).map((dispatch) => (
                  <div
                    key={dispatch.id}
                    className='rounded-md border p-3 space-y-1.5 text-xs'
                  >
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div className='flex flex-wrap items-center gap-2'>
                        {renderDispatchStatusBadge(dispatch.status)}
                        <Badge variant='outline' className='font-normal'>
                          {dispatch.trigger_kind === 'manual'
                            ? '手动立即运行'
                            : '周期调度'}
                        </Badge>
                      </div>
                      <span className='text-muted-foreground'>
                        {new Date(dispatch.started_at).toLocaleString()}
                      </span>
                    </div>
                    {dispatch.status === 'revoked' && (
                      <p className='text-destructive'>
                        权限复检未通过：上游模型与智能体未被触发（0 执行）。
                      </p>
                    )}
                    {dispatch.error_message && (
                      <p className='text-muted-foreground break-words'>
                        说明：{dispatch.error_message}
                      </p>
                    )}
                    {dispatch.session_id && (
                      <div className='pt-1'>
                        <Button
                          variant='outline'
                          size='sm'
                          asChild
                          className='min-h-11'
                        >
                          <Link
                            to='/w/$workspaceId/chat'
                            search={{ sessionId: dispatch.session_id }}
                            params={{ workspaceId }}
                          >
                            打开本次会话
                          </Link>
                        </Button>
                      </div>
                    )}
                    <RequestIdCopyLine requestId={dispatch.request_id} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Delete Schedule AlertDialog */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除个人定时任务？</AlertDialogTitle>
            <AlertDialogDescription>
              删除「{deleteTarget?.name ?? ''}」后将同步清理关联执行记录且不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (deleteTarget) deleteMutation.mutate(deleteTarget)
              }}
            >
              {deleteMutation.isPending ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
