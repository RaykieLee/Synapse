import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarClock,
  Clock3,
  History,
  Loader2,
  Pencil,
  Play,
  Plus,
  Power,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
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
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { createUuid } from '@/lib/uuid'
import {
  createBotSchedule,
  deleteBotSchedule,
  listBotScheduleRuns,
  listBotSchedules,
  runBotScheduleNow,
  updateBotSchedule,
  type BotPublic,
  type BotRun,
  type BotSchedule,
  type BotScheduleCreateRequest,
} from '../api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { RequestIdCopyLine } from '../shared-badges'
import {
  BOT_RUN_STATUS_LABELS,
  botQueryKey,
  botStatusBadgeClass,
  formatBotDateTime,
  type BotQueryScope,
} from './keys'

interface ScheduleFormState {
  name: string
  prompt: string
  intervalMinutes: string
  cronExpr: string
  timezone: string
  triggerKind: 'schedule' | 'event' | 'wait_once'
  eventSource: string
  eventType: string
  eventSubject: string
  deadlineAt: string
  enabled: boolean
}

function defaultForm(): ScheduleFormState {
  let timezone: string
  try {
    timezone =
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    timezone = 'UTC'
  }
  return {
    name: '',
    prompt: '',
    intervalMinutes: '60',
    cronExpr: '',
    timezone,
    triggerKind: 'schedule',
    eventSource: '',
    eventType: '',
    eventSubject: '',
    deadlineAt: '',
    enabled: true,
  }
}

function toDateTimeLocal(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const offset = date.getTimezoneOffset()
  return new Date(date.getTime() - offset * 60_000)
    .toISOString()
    .slice(0, 16)
}

export interface BotSchedulesPanelProps {
  workspaceId: string
  bot: BotPublic
  scope: BotQueryScope
  canConfigure: boolean
  canExecute: boolean
  onOpenRuns?: () => void
}

export function BotSchedulesPanel({
  workspaceId,
  bot,
  scope,
  canConfigure,
  canExecute,
  onOpenRuns,
}: BotSchedulesPanelProps) {
  const queryClient = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<BotSchedule | null>(null)
  const [form, setForm] = useState<ScheduleFormState>(() => defaultForm())
  const [formError, setFormError] = useState<string | null>(null)
  const [pageError, setPageError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<BotSchedule | null>(null)
  const [historyTarget, setHistoryTarget] = useState<BotSchedule | null>(null)
  const [runningScheduleId, setRunningScheduleId] = useState<string | null>(
    null,
  )
  const [togglingScheduleId, setTogglingScheduleId] = useState<string | null>(
    null,
  )

  const schedulesKey = botQueryKey(scope, bot.id, workspaceId, 'schedules')
  const schedulesQuery = useQuery({
    queryKey: schedulesKey,
    queryFn: () => listBotSchedules({ workspaceId, botId: bot.id }),
    refetchInterval: 8000,
  })

  const scheduleRunsQuery = useQuery({
    queryKey: botQueryKey(
      scope,
      bot.id,
      workspaceId,
      'schedules',
      historyTarget?.id ?? 'none',
      'runs',
    ),
    queryFn: () =>
      listBotScheduleRuns({
        workspaceId,
        botId: bot.id,
        scheduleId: historyTarget?.id ?? '',
      }),
    enabled: Boolean(historyTarget),
  })

  const invalidateBot = async () => {
    await queryClient.invalidateQueries({
      queryKey: botQueryKey(scope, bot.id),
    })
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: BotScheduleCreateRequest = {
        name: form.name.trim(),
        prompt: form.prompt.trim(),
        interval_minutes: Number(form.intervalMinutes),
        cron_expr: form.cronExpr.trim() || null,
        timezone: form.timezone.trim() || 'UTC',
        trigger_kind: form.triggerKind,
        event_source:
          form.triggerKind === 'schedule'
            ? null
            : form.eventSource.trim() || null,
        event_type:
          form.triggerKind === 'schedule'
            ? null
            : form.eventType.trim() || null,
        event_subject:
          form.triggerKind === 'schedule'
            ? null
            : form.eventSubject.trim() || null,
        deadline_at:
          form.triggerKind === 'wait_once' && form.deadlineAt
            ? new Date(form.deadlineAt).toISOString()
            : null,
        enabled: form.enabled,
      }
      if (editing) {
        return updateBotSchedule({
          workspaceId,
          botId: bot.id,
          scheduleId: editing.id,
          body: payload,
          requestId: createUuid(),
        })
      }
      return createBotSchedule({
        workspaceId,
        botId: bot.id,
        body: payload,
        requestId: createUuid(),
      })
    },
    onSuccess: async () => {
      setFormError(null)
      setDialogOpen(false)
      setEditing(null)
      toast.success(editing ? '定时唤醒已更新' : '已创建定时唤醒')
      await invalidateBot()
    },
    onError: (error) => {
      setFormError(
        formatApiErrorMessage(
          error,
          editing ? '更新定时唤醒失败' : '创建定时唤醒失败',
        ),
      )
    },
  })

  const toggleMutation = useMutation({
    mutationFn: (schedule: BotSchedule) =>
      updateBotSchedule({
        workspaceId,
        botId: bot.id,
        scheduleId: schedule.id,
        body: { enabled: !schedule.enabled },
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setPageError(null)
      await invalidateBot()
    },
    onError: (error) => {
      setPageError(formatApiErrorMessage(error, '切换定时唤醒状态失败'))
    },
    onSettled: () => setTogglingScheduleId(null),
  })

  const runNowMutation = useMutation({
    mutationFn: (schedule: BotSchedule) =>
      runBotScheduleNow({
        workspaceId,
        botId: bot.id,
        scheduleId: schedule.id,
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setPageError(null)
      toast.success('已触发一次定时唤醒，执行来源将标记为该定时任务')
      await invalidateBot()
    },
    onError: (error) => {
      setPageError(formatApiErrorMessage(error, '立即运行定时唤醒失败'))
    },
    onSettled: () => setRunningScheduleId(null),
  })

  const deleteMutation = useMutation({
    mutationFn: (schedule: BotSchedule) =>
      deleteBotSchedule({
        workspaceId,
        botId: bot.id,
        scheduleId: schedule.id,
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setPageError(null)
      setDeleteTarget(null)
      toast.success('已删除定时唤醒')
      await invalidateBot()
    },
    onError: (error) => {
      setPageError(formatApiErrorMessage(error, '删除定时唤醒失败'))
    },
  })

  const schedules = schedulesQuery.data?.items ?? []

  const openCreate = () => {
    setEditing(null)
    setForm(defaultForm())
    setFormError(null)
    setDialogOpen(true)
  }

  const openEdit = (schedule: BotSchedule) => {
    setEditing(schedule)
    setForm({
      name: schedule.name,
      prompt: schedule.prompt,
      intervalMinutes: String(schedule.interval_minutes),
      cronExpr: schedule.cron_expr ?? '',
      timezone: schedule.timezone || 'UTC',
      triggerKind:
        schedule.trigger_kind === 'event' ||
        schedule.trigger_kind === 'wait_once'
          ? schedule.trigger_kind
          : 'schedule',
      eventSource: schedule.event_source ?? '',
      eventType: schedule.event_type ?? '',
      eventSubject: schedule.event_subject ?? '',
      deadlineAt: toDateTimeLocal(schedule.deadline_at),
      enabled: schedule.enabled,
    })
    setFormError(null)
    setDialogOpen(true)
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (saveMutation.isPending) return
    if (!form.name.trim()) {
      setFormError('请输入唤醒名称')
      return
    }
    if (!form.prompt.trim()) {
      setFormError('请输入要发送给 Bot 的提示')
      return
    }
    if (form.triggerKind === 'schedule') {
      const interval = Number(form.intervalMinutes)
      if (
        !Number.isInteger(interval) ||
        interval < 1 ||
        interval > 525600
      ) {
        setFormError('执行间隔需为 1–525600 分钟之间的整数')
        return
      }
    } else {
      if (!form.eventSource.trim() || !form.eventType.trim()) {
        setFormError('请填写事件来源和事件类型')
        return
      }
      if (
        form.triggerKind === 'wait_once' &&
        (!form.deadlineAt || Number.isNaN(new Date(form.deadlineAt).getTime()))
      ) {
        setFormError('请选择一次性等待的超时时间')
        return
      }
    }
    saveMutation.mutate()
  }

  return (
    <div className='space-y-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='space-y-1'>
          <h2 className='flex items-center gap-2 text-lg font-semibold'>
            <CalendarClock className='size-5' aria-hidden='true' />
            <span>定时唤醒</span>
          </h2>
          <p className='text-muted-foreground text-sm'>
            按时或等待事件触发执行，重复触发不会重复派发，执行记录保留来源关联。
          </p>
        </div>
        <div className='flex shrink-0 flex-wrap items-center gap-2'>
          {onOpenRuns && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={onOpenRuns}
              className='min-h-11 gap-1.5 sm:min-h-8'
            >
              <History className='size-3.5' aria-hidden='true' />
              全部执行记录
            </Button>
          )}
          {canConfigure && (
            <Button
              type='button'
              onClick={openCreate}
              className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
            >
              <Plus className='size-4' aria-hidden='true' />
              新建定时唤醒
            </Button>
          )}
        </div>
      </div>

      {pageError && (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>定时唤醒操作失败</AlertTitle>
          <AlertDescription>{pageError}</AlertDescription>
        </Alert>
      )}
      {!canConfigure && (
        <Alert>
          <AlertTitle>只读模式</AlertTitle>
          <AlertDescription>
            当前账号缺少 agent:configure 权限，无法创建或修改定时唤醒。
          </AlertDescription>
        </Alert>
      )}

      {schedulesQuery.isLoading ? (
        <div className='space-y-3'>
          <Skeleton className='h-28 w-full' />
          <Skeleton className='h-28 w-full' />
        </div>
      ) : schedulesQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载定时唤醒失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            {formatApiErrorMessage(schedulesQuery.error, '请稍后重试')}
            <RequestIdCopyLine
              requestId={extractErrorRequestId(schedulesQuery.error)}
            />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void schedulesQuery.refetch()}
              className='gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : schedules.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-center gap-2 p-8 text-center'>
            <CalendarClock
              className='text-muted-foreground size-8'
              aria-hidden='true'
            />
            <h3 className='text-base font-semibold'>还没有定时唤醒</h3>
            <p className='text-muted-foreground max-w-md text-xs'>
              可以按周期执行、等待指定事件，或等待一次事件并在超时后继续。
            </p>
            {canConfigure && (
              <Button
                type='button'
                onClick={openCreate}
                className='min-h-11 gap-1.5 sm:min-h-9'
              >
                <Plus className='size-4' aria-hidden='true' />
                新建定时唤醒
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className='space-y-3'>
          {schedules.map((schedule) => {
            const running = runningScheduleId === schedule.id
            const toggling = togglingScheduleId === schedule.id
            return (
              <Card key={schedule.id}>
                <CardHeader className='space-y-2 pb-3'>
                  <div className='flex flex-wrap items-start justify-between gap-2'>
                    <div className='min-w-0 space-y-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <CardTitle className='text-base break-words'>
                          {schedule.name}
                        </CardTitle>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            schedule.enabled
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'text-muted-foreground',
                          )}
                        >
                          {schedule.enabled ? '已启用' : '已暂停'}
                        </Badge>
                        <Badge variant='outline' className='font-normal'>
                          {schedule.trigger_kind === 'event'
                            ? `事件 ${schedule.event_source}:${schedule.event_type}${schedule.event_subject ? ` / ${schedule.event_subject}` : ''}`
                            : schedule.trigger_kind === 'wait_once'
                              ? `等待 ${schedule.event_source}:${schedule.event_type}${schedule.event_subject ? ` / ${schedule.event_subject}` : ''}`
                              : schedule.cron_expr
                                ? `Cron ${schedule.cron_expr}`
                                : `每 ${schedule.interval_minutes} 分钟`}
                        </Badge>
                        <Badge variant='outline' className='font-normal'>
                          {schedule.timezone}
                        </Badge>
                      </div>
                      <p className='text-muted-foreground line-clamp-2 text-sm whitespace-pre-wrap'>
                        {schedule.prompt}
                      </p>
                    </div>
                    <div className='flex flex-wrap items-center gap-1.5'>
                      {canExecute && (
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          onClick={() => {
                            setRunningScheduleId(schedule.id)
                            runNowMutation.mutate(schedule)
                          }}
                          disabled={running}
                          className='min-h-9 gap-1.5'
                        >
                          {running ? (
                            <Loader2
                              className='size-3.5 animate-spin'
                              aria-hidden='true'
                            />
                          ) : (
                            <Play className='size-3.5' aria-hidden='true' />
                          )}
                          立即运行
                        </Button>
                      )}
                      {canConfigure && (
                        <>
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            onClick={() => {
                              setTogglingScheduleId(schedule.id)
                              toggleMutation.mutate(schedule)
                            }}
                            disabled={toggling}
                            className='min-h-9 gap-1.5'
                          >
                            <Power className='size-3.5' aria-hidden='true' />
                            {schedule.enabled ? '暂停' : '启用'}
                          </Button>
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            onClick={() => openEdit(schedule)}
                            className='min-h-9 gap-1.5'
                          >
                            <Pencil className='size-3.5' aria-hidden='true' />
                            编辑
                          </Button>
                          <Button
                            type='button'
                            size='sm'
                            variant='ghost'
                            aria-label={`删除定时唤醒：${schedule.name}`}
                            onClick={() => setDeleteTarget(schedule)}
                            className='text-muted-foreground hover:text-destructive min-h-9'
                          >
                            <Trash2 className='size-3.5' aria-hidden='true' />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className='space-y-2'>
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
                    <span className='flex items-center gap-1'>
                      <Clock3 className='size-3' aria-hidden='true' />
                      {schedule.trigger_kind === 'wait_once'
                        ? `超时时间：${formatBotDateTime(schedule.deadline_at)}`
                        : schedule.trigger_kind === 'event'
                          ? '事件到达即触发'
                          : `下次唤醒：${formatBotDateTime(schedule.next_run_at)}`}
                    </span>
                    <span>
                      上次运行：{formatBotDateTime(schedule.last_run_at)}
                    </span>
                    {schedule.last_run_status && (
                      <Badge
                        variant='outline'
                        className={cn(
                          'font-normal',
                          botStatusBadgeClass(schedule.last_run_status),
                        )}
                      >
                        {BOT_RUN_STATUS_LABELS[schedule.last_run_status] ??
                          schedule.last_run_status}
                      </Badge>
                    )}
                  </div>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => setHistoryTarget(schedule)}
                      className='min-h-9 gap-1.5'
                    >
                      <History className='size-3.5' aria-hidden='true' />
                      该定时任务执行记录
                    </Button>
                    {schedule.cron_expr && (
                      <span className='text-muted-foreground text-xs'>
                        已配置 Cron 表达式时优先按 Cron 计算下次唤醒时间。
                      </span>
                    )}
                    {schedule.trigger_kind === 'wait_once' && (
                      <span className='text-muted-foreground text-xs'>
                        {schedule.consumed_at
                          ? '本次等待已触发，不再重复执行。'
                          : '收到匹配事件或到达超时时间时触发一次。'}
                      </span>
                    )}
                    {schedule.trigger_kind !== 'schedule' &&
                      schedule.last_event_key && (
                        <span className='text-muted-foreground max-w-full truncate text-xs'>
                          最近事件键：{schedule.last_event_key}
                        </span>
                      )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>
              {editing ? '编辑定时唤醒' : '新建定时唤醒'}
            </DialogTitle>
            <DialogDescription>
              到达设定时间或收到匹配事件后，Bot 会在 Home 中执行，并在执行记录里保留来源。
            </DialogDescription>
          </DialogHeader>
          <form className='space-y-4' onSubmit={handleSubmit}>
            <div className='space-y-1.5'>
              <Label htmlFor='bot-schedule-name'>名称</Label>
              <Input
                id='bot-schedule-name'
                value={form.name}
                onChange={(event) => {
                  setForm((prev) => ({ ...prev, name: event.target.value }))
                  setFormError(null)
                }}
                placeholder='例如：每日站会摘要'
                maxLength={120}
                disabled={saveMutation.isPending}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='bot-schedule-trigger-kind'>触发方式</Label>
              <Select
                value={form.triggerKind}
                onValueChange={(value) => {
                  setForm((prev) => ({
                    ...prev,
                    triggerKind: value as ScheduleFormState['triggerKind'],
                  }))
                  setFormError(null)
                }}
                disabled={saveMutation.isPending}
              >
                <SelectTrigger id='bot-schedule-trigger-kind'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='schedule'>按周期定时执行</SelectItem>
                  <SelectItem value='event'>收到事件时触发</SelectItem>
                  <SelectItem value='wait_once'>
                    等一次事件，超时后也触发
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='bot-schedule-prompt'>唤醒提示</Label>
              <Textarea
                id='bot-schedule-prompt'
                value={form.prompt}
                onChange={(event) => {
                  setForm((prev) => ({ ...prev, prompt: event.target.value }))
                  setFormError(null)
                }}
                placeholder='描述到期时希望 Bot 执行的内容'
                rows={3}
                maxLength={16000}
                disabled={saveMutation.isPending}
              />
            </div>
            {form.triggerKind === 'schedule' ? (
              <>
                <div className='grid gap-4 sm:grid-cols-2'>
                  <div className='space-y-1.5'>
                    <Label htmlFor='bot-schedule-interval'>间隔（分钟）</Label>
                    <Input
                      id='bot-schedule-interval'
                      type='number'
                      min={1}
                      max={525600}
                      step={1}
                      value={form.intervalMinutes}
                      onChange={(event) => {
                        setForm((prev) => ({
                          ...prev,
                          intervalMinutes: event.target.value,
                        }))
                        setFormError(null)
                      }}
                      disabled={saveMutation.isPending}
                    />
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='bot-schedule-timezone'>时区</Label>
                    <Input
                      id='bot-schedule-timezone'
                      value={form.timezone}
                      onChange={(event) =>
                        setForm((prev) => ({
                          ...prev,
                          timezone: event.target.value,
                        }))
                      }
                      placeholder='UTC'
                      maxLength={128}
                      disabled={saveMutation.isPending}
                    />
                  </div>
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='bot-schedule-cron'>
                    Cron 表达式（可选）
                  </Label>
                  <Input
                    id='bot-schedule-cron'
                    value={form.cronExpr}
                    onChange={(event) => {
                      setForm((prev) => ({
                        ...prev,
                        cronExpr: event.target.value,
                      }))
                      setFormError(null)
                    }}
                    placeholder='例如：0 9 * * *（留空则按间隔分钟执行）'
                    maxLength={120}
                    disabled={saveMutation.isPending}
                  />
                </div>
              </>
            ) : (
              <>
                <div className='grid gap-4 sm:grid-cols-2'>
                  <div className='space-y-1.5'>
                    <Label htmlFor='bot-schedule-event-source'>
                      事件来源
                    </Label>
                    <Input
                      id='bot-schedule-event-source'
                      value={form.eventSource}
                      onChange={(event) => {
                        setForm((prev) => ({
                          ...prev,
                          eventSource: event.target.value,
                        }))
                        setFormError(null)
                      }}
                      placeholder='例如：github 或 monitor'
                      maxLength={64}
                      disabled={saveMutation.isPending}
                    />
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='bot-schedule-event-type'>事件类型</Label>
                    <Input
                      id='bot-schedule-event-type'
                      value={form.eventType}
                      onChange={(event) => {
                        setForm((prev) => ({
                          ...prev,
                          eventType: event.target.value,
                        }))
                        setFormError(null)
                      }}
                      placeholder='例如：deploy.failed'
                      maxLength={128}
                      disabled={saveMutation.isPending}
                    />
                  </div>
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='bot-schedule-event-subject'>
                    事件主题（可选）
                  </Label>
                  <Input
                    id='bot-schedule-event-subject'
                    value={form.eventSubject}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        eventSubject: event.target.value,
                      }))
                    }
                    placeholder='留空可匹配该类型的全部事件'
                    maxLength={160}
                    disabled={saveMutation.isPending}
                  />
                </div>
                {form.triggerKind === 'wait_once' && (
                  <div className='space-y-1.5'>
                    <Label htmlFor='bot-schedule-deadline'>
                      超时时间
                    </Label>
                    <Input
                      id='bot-schedule-deadline'
                      type='datetime-local'
                      value={form.deadlineAt}
                      onChange={(event) => {
                        setForm((prev) => ({
                          ...prev,
                          deadlineAt: event.target.value,
                        }))
                        setFormError(null)
                      }}
                      disabled={saveMutation.isPending}
                    />
                    <p className='text-muted-foreground text-xs'>
                      超时前收到匹配事件会立即执行；否则在超时后执行一次。
                    </p>
                  </div>
                )}
              </>
            )}
            <div className='flex items-center justify-between gap-3 rounded-lg border p-3'>
              <div className='space-y-0.5'>
                <Label htmlFor='bot-schedule-enabled'>启用定时唤醒</Label>
                <p className='text-muted-foreground text-xs'>
                  关闭后保留配置与历史记录，但不会到期触发。
                </p>
              </div>
              <Switch
                id='bot-schedule-enabled'
                checked={form.enabled}
                onCheckedChange={(checked) =>
                  setForm((prev) => ({ ...prev, enabled: checked }))
                }
                disabled={saveMutation.isPending}
              />
            </div>
            {formError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  {formError}
                  <RequestIdCopyLine
                    requestId={extractErrorRequestId(saveMutation.error)}
                  />
                </AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setDialogOpen(false)}
                disabled={saveMutation.isPending}
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={saveMutation.isPending}
                className='gap-1.5'
              >
                {saveMutation.isPending && (
                  <Loader2
                    className='size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {editing ? '保存修改' : '创建定时唤醒'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(historyTarget)}
        onOpenChange={(open) => {
          if (!open) setHistoryTarget(null)
        }}
      >
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle>
              {historyTarget?.name ?? '定时任务'} · 执行记录
            </DialogTitle>
            <DialogDescription>
              这些执行由该定时任务触发或立即运行产生，来源关联为定时任务。
            </DialogDescription>
          </DialogHeader>
          {scheduleRunsQuery.isLoading ? (
            <div className='space-y-2'>
              <Skeleton className='h-20 w-full' />
              <Skeleton className='h-20 w-full' />
            </div>
          ) : scheduleRunsQuery.isError ? (
            <Alert variant='destructive' role='alert'>
              <AlertDescription>
                {formatApiErrorMessage(
                  scheduleRunsQuery.error,
                  '加载执行记录失败',
                )}
              </AlertDescription>
            </Alert>
          ) : (scheduleRunsQuery.data?.items.length ?? 0) === 0 ? (
            <p className='text-muted-foreground text-sm'>暂无执行记录。</p>
          ) : (
            <ul className='space-y-2'>
              {(scheduleRunsQuery.data?.items ?? []).map((run: BotRun) => (
                <li key={run.id} className='rounded-md border p-3 text-sm'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <Badge
                      variant='outline'
                      className={cn(
                        'font-normal',
                        botStatusBadgeClass(run.status),
                      )}
                    >
                      {BOT_RUN_STATUS_LABELS[run.status] ?? run.status}
                    </Badge>
                    <span className='text-muted-foreground text-xs'>
                      尝试 #{run.attempt} · {formatBotDateTime(run.created_at)}
                    </span>
                  </div>
                  <p className='text-muted-foreground mt-1 line-clamp-2 text-xs'>
                    {run.prompt}
                  </p>
                  {run.report && (
                    <p className='bg-muted/50 mt-2 max-h-32 overflow-y-auto rounded p-2 text-xs whitespace-pre-wrap'>
                      {run.report}
                    </p>
                  )}
                  {run.error && (
                    <p className='text-destructive mt-1 text-xs whitespace-pre-wrap'>
                      {run.error}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除定时唤醒“{deleteTarget?.name}”？
            </AlertDialogTitle>
            <AlertDialogDescription>
              删除后不再触发新的执行；历史执行记录会保留并保留来源标识。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (deleteTarget) deleteMutation.mutate(deleteTarget)
              }}
            >
              {deleteMutation.isPending && (
                <Loader2
                  className='mr-1 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
