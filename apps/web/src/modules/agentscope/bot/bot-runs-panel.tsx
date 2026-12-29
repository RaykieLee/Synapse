import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Ban,
  Clock3,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Timer,
} from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { createUuid } from '@/lib/uuid'
import {
  cancelBotRun,
  listBotRuns,
  retryBotRun,
  type BotPublic,
  type BotRun,
} from '../api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { RequestIdCopyLine } from '../shared-badges'
import {
  BOT_RUN_STATUS_LABELS,
  BOT_SOURCE_LABELS,
  BOT_TRIGGER_LABELS,
  botQueryKey,
  botStatusBadgeClass,
  formatBotDateTime,
  isActiveRunStatus,
  type BotQueryScope,
} from './keys'

type RunFilter = 'all' | 'active' | 'failed' | 'completed' | 'canceled'

export interface BotRunsPanelProps {
  workspaceId: string
  bot: BotPublic
  scope: BotQueryScope
  canExecute: boolean
  onOpenItem?: (itemId: string) => void
}

export function BotRunsPanel({
  workspaceId,
  bot,
  scope,
  canExecute,
  onOpenItem,
}: BotRunsPanelProps) {
  const queryClient = useQueryClient()
  const [filter, setFilter] = useState<RunFilter>('all')
  const [actionError, setActionError] = useState<string | null>(null)

  const runsKey = botQueryKey(scope, bot.id, workspaceId, 'runs')
  const runsQuery = useQuery({
    queryKey: runsKey,
    queryFn: () => listBotRuns({ workspaceId, botId: bot.id }),
    refetchInterval: (query) =>
      query.state.data?.items.some((run) => isActiveRunStatus(run.status))
        ? 1500
        : 6000,
  })

  const invalidateBot = async () => {
    await queryClient.invalidateQueries({
      queryKey: botQueryKey(scope, bot.id),
    })
  }

  const retryMutation = useMutation({
    mutationFn: (run: BotRun) =>
      retryBotRun({
        workspaceId,
        botId: bot.id,
        runId: run.id,
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setActionError(null)
      toast.success('已创建重试执行，旧执行报告不会覆盖新尝试')
      await invalidateBot()
    },
    onError: (error) => {
      setActionError(formatApiErrorMessage(error, '重试执行失败'))
    },
  })

  const cancelMutation = useMutation({
    mutationFn: (run: BotRun) =>
      cancelBotRun({
        workspaceId,
        botId: bot.id,
        runId: run.id,
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setActionError(null)
      toast.success('已取消执行，取消后的迟到报告将被拒绝')
      await invalidateBot()
    },
    onError: (error) => {
      setActionError(formatApiErrorMessage(error, '取消执行失败'))
    },
  })

  const runs = useMemo(() => runsQuery.data?.items ?? [], [runsQuery.data])
  const counts = useMemo(() => {
    return {
      all: runs.length,
      active: runs.filter((run) => isActiveRunStatus(run.status)).length,
      failed: runs.filter((run) => run.status === 'failed').length,
      completed: runs.filter((run) => run.status === 'completed').length,
      canceled: runs.filter((run) => run.status === 'canceled').length,
    }
  }, [runs])

  const filteredRuns = runs.filter((run) => {
    if (filter === 'all') return true
    if (filter === 'active') return isActiveRunStatus(run.status)
    return run.status === filter
  })

  const busyRunId =
    retryMutation.isPending && retryMutation.variables
      ? retryMutation.variables.id
      : cancelMutation.isPending && cancelMutation.variables
        ? cancelMutation.variables.id
        : null

  return (
    <div className='space-y-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='space-y-1'>
          <h2 className='flex items-center gap-2 text-lg font-semibold'>
            <ScrollText className='size-5' aria-hidden='true' />
            <span>执行记录</span>
          </h2>
          <p className='text-muted-foreground text-sm'>
            每次 AgentScope 后台执行都有独立尝试号、来源关联与终态报告；支持失败/取消重试与执行中取消。
          </p>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          onClick={() => void runsQuery.refetch()}
          disabled={runsQuery.isFetching}
          className='min-h-11 shrink-0 gap-1.5 sm:min-h-8'
        >
          <RefreshCw
            className={cn('size-3.5', runsQuery.isFetching && 'animate-spin')}
            aria-hidden='true'
          />
          <span>刷新</span>
        </Button>
      </div>

      <div className='flex flex-wrap items-center gap-1.5' role='group' aria-label='按执行状态筛选'>
        {(
          [
            ['all', '全部'],
            ['active', '进行中'],
            ['failed', '失败'],
            ['completed', '完成'],
            ['canceled', '已取消'],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            type='button'
            size='sm'
            variant={filter === key ? 'default' : 'outline'}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className='min-h-9 gap-1.5'
          >
            <span>{label}</span>
            <span
              className={cn(
                'rounded-full px-1.5 text-[10px]',
                filter === key ? 'bg-primary-foreground/20' : 'bg-muted',
              )}
            >
              {counts[key]}
            </span>
          </Button>
        ))}
      </div>

      {actionError && (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>操作失败</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {runsQuery.isLoading ? (
        <div className='space-y-3'>
          <Skeleton className='h-32 w-full' />
          <Skeleton className='h-32 w-full' />
        </div>
      ) : runsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载执行记录失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            {formatApiErrorMessage(runsQuery.error, '无法获取执行记录')}
            <RequestIdCopyLine
              requestId={extractErrorRequestId(runsQuery.error)}
            />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void runsQuery.refetch()}
              className='gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : filteredRuns.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-center gap-2 p-8 text-center'>
            <Timer className='text-muted-foreground size-8' aria-hidden='true' />
            <h3 className='text-base font-semibold'>暂无执行记录</h3>
            <p className='text-muted-foreground text-xs'>
              在 Home 中发送消息、答复人工提问或触发定时任务后，这里会记录真实 AgentScope 执行及来源。
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className='space-y-3'>
          {filteredRuns.map((run) => {
            const active = isActiveRunStatus(run.status)
            const canRetry = run.status === 'failed' || run.status === 'canceled'
            const isBusy = busyRunId === run.id
            return (
              <Card key={run.id}>
                <CardHeader className='space-y-2 pb-3'>
                  <div className='flex flex-wrap items-start justify-between gap-2'>
                    <div className='min-w-0 space-y-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <Badge
                          variant='outline'
                          className={cn(
                            'gap-1 font-normal',
                            botStatusBadgeClass(run.status),
                          )}
                        >
                          {active && (
                            <Loader2
                              className='size-3 animate-spin'
                              aria-hidden='true'
                            />
                          )}
                          {BOT_RUN_STATUS_LABELS[run.status] ?? run.status}
                        </Badge>
                        <Badge variant='outline' className='font-normal'>
                          {BOT_TRIGGER_LABELS[run.trigger_kind] ??
                            run.trigger_kind}
                        </Badge>
                        <span className='text-muted-foreground font-mono text-xs'>
                          尝试 #{run.attempt}
                        </span>
                      </div>
                      <CardTitle className='line-clamp-2 text-sm font-medium break-words'>
                        {run.prompt || '（无提示内容）'}
                      </CardTitle>
                    </div>
                    <div className='flex flex-wrap items-center gap-2'>
                      {canRetry && canExecute && (
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          onClick={() => retryMutation.mutate(run)}
                          disabled={isBusy}
                          className='min-h-9 gap-1.5'
                        >
                          {isBusy && retryMutation.isPending ? (
                            <Loader2
                              className='size-3.5 animate-spin'
                              aria-hidden='true'
                            />
                          ) : (
                            <RotateCcw className='size-3.5' aria-hidden='true' />
                          )}
                          重试
                        </Button>
                      )}
                      {active && canExecute && (
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          onClick={() => cancelMutation.mutate(run)}
                          disabled={isBusy}
                          className='text-destructive min-h-9 gap-1.5'
                        >
                          {isBusy && cancelMutation.isPending ? (
                            <Loader2
                              className='size-3.5 animate-spin'
                              aria-hidden='true'
                            />
                          ) : (
                            <Ban className='size-3.5' aria-hidden='true' />
                          )}
                          取消执行
                        </Button>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className='space-y-3'>
                  <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
                    <span className='flex items-center gap-1'>
                      <Clock3 className='size-3' aria-hidden='true' />
                      创建：{formatBotDateTime(run.created_at)}
                    </span>
                    <span>
                      开始：{formatBotDateTime(run.started_at)}
                    </span>
                    <span>
                      结束：{formatBotDateTime(run.finished_at)}
                    </span>
                  </div>

                  <div className='bg-muted/40 flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-2 text-xs'>
                    <Badge variant='outline' className='font-normal'>
                      来源 ·{' '}
                      {BOT_SOURCE_LABELS[run.source_kind] ?? run.source_kind}
                    </Badge>
                    <span className='min-w-0 break-all'>
                      {run.source_label || '未命名来源'}
                      {run.source_id && (
                        <span className='text-muted-foreground'>
                          {' '}
                          ({run.source_id})
                        </span>
                      )}
                    </span>
                    {run.item_id && onOpenItem && (
                      <Button
                        type='button'
                        variant='link'
                        size='sm'
                        className='ml-auto h-auto gap-1 px-1 py-0 text-xs'
                        onClick={() => onOpenItem(run.item_id ?? '')}
                      >
                        查看关联任务
                        <ExternalLink
                          className='size-3'
                          aria-hidden='true'
                        />
                      </Button>
                    )}
                  </div>

                  {run.status === 'waiting' && (
                    <Alert>
                      <AlertTitle>等待人工答复</AlertTitle>
                      <AlertDescription>
                        执行已暂停并保存检查点；在关联任务或 Home 中提交答复后将从同一 AgentScope 回复继续执行。
                      </AlertDescription>
                    </Alert>
                  )}

                  {run.report && (
                    <div className='space-y-1'>
                      <h3 className='text-xs font-medium'>执行回报</h3>
                      <p className='bg-muted/40 max-h-56 overflow-y-auto rounded-md border p-2.5 text-sm whitespace-pre-wrap'>
                        {run.report}
                      </p>
                    </div>
                  )}

                  {run.error && (
                    <Alert variant='destructive' role='alert'>
                      <AlertTriangle className='size-4' aria-hidden='true' />
                      <AlertTitle>执行错误</AlertTitle>
                      <AlertDescription className='whitespace-pre-wrap'>
                        {run.error}
                      </AlertDescription>
                    </Alert>
                  )}

                  {run.parent_run_id && (
                    <p className='text-muted-foreground text-xs'>
                      父执行：<span className='font-mono'>{run.parent_run_id}</span>
                    </p>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
