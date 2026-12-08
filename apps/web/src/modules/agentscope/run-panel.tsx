import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleAlert, Loader2, Square } from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  hasGatewayAuthorization,
  type GatewayAuthorization,
} from './api/credentials'
import type { PendingConfirmation, RunView } from './api/generated'
import {
  cancelRun,
  confirmRun,
  getRun,
  readRunEvents,
  type RunEvent,
} from './api/workbench'

export const runStatusLabels: Record<RunView['status'], string> = {
  queued: '排队中',
  running: '运行中',
  awaiting: '待确认',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const errorLabels: Record<string, string> = {
  PIPELINE_ERROR:
    '执行失败。请检查网关密钥、模型路由和模型工具调用支持后重试。',
  RUN_TIMEOUT: '执行超时，可以重新发起运行。',
  WORKER_INTERRUPTED: '执行进程中断，可以重新发起运行。',
  EXECUTION_ACCESS_REVOKED: '当前账号已失去此空间的执行权限。',
  TEAM_NO_ASSIGNMENT:
    '负责人没有分派任务，请调整指令或使用支持工具调用的模型。',
  NO_FINAL_OUTPUT: '智能体没有返回最终结果。',
  GOAL_NOT_MET: '结果未达到验收要求，具体原因见验收记录。',
  SOP_FAILED: '有步骤未完成，具体原因见步骤记录。',
  CHECKPOINT_UNSUPPORTED: '当前执行版本无法载入这条运行的确认记录。',
  GATEWAY_KEY_REQUIRED: '运行缺少网关密钥。',
}

type LogLine = { id: number; title: string; detail?: string; replyId?: string }
type Verdict = { result?: string; message?: string; passed?: boolean }
type StepResult = {
  title: string
  status: string
  handover: string
  verdicts: Verdict[]
}

function eventToLine(event: RunEvent): LogLine | null {
  const agent = String(event.data.agent ?? '')
  const id = event.sequence
  switch (event.kind) {
    case 'agent_started':
      return { id, title: `${agent} 开始处理` }
    case 'team_assignment':
      return { id, title: `${agent} 分派任务` }
    case 'text':
      return {
        id,
        title: agent || '智能体',
        detail: String(event.data.text ?? ''),
        replyId: String(event.data.reply_id ?? ''),
      }
    case 'goal_verdict':
      return {
        id,
        title: `第 ${event.data.attempt} 次验收`,
        detail: String(event.data.message ?? ''),
      }
    case 'sop_step_started':
      return {
        id,
        title: `${event.data.step} · 第 ${event.data.attempt} 次尝试`,
      }
    case 'sop_step_ended':
      return {
        id,
        title: `${event.data.step} · ${stepStatus(String(event.data.phase))}`,
      }
    default:
      return null
  }
}

function stepStatus(status: string) {
  return (
    (
      {
        pending: '待处理',
        running: '进行中',
        awaiting: '待确认',
        completed: '已完成',
        failed: '失败',
      } as Record<string, string>
    )[status] ?? status
  )
}

function Verdicts({ rows }: { rows: Verdict[] }) {
  return (
    <ol className='grid gap-2'>
      {rows.map((row, index) => (
        <li className='grid gap-1' key={index}>
          <span className='text-sm font-medium'>
            第 {index + 1} 次 ·{' '}
            {row.result === 'impossible'
              ? '无法达成'
              : row.result === 'pass' || row.passed
                ? '通过'
                : '未通过'}
          </span>
          {row.message && (
            <p className='text-sm break-words whitespace-pre-wrap text-muted-foreground'>
              {row.message}
            </p>
          )}
        </li>
      ))}
    </ol>
  )
}

function RunResult({ result }: { result: NonNullable<RunView['result']> }) {
  const steps = Array.isArray(result.steps)
    ? (result.steps as StepResult[])
    : []
  const verdicts = Array.isArray(result.verdicts)
    ? (result.verdicts as Verdict[])
    : []
  const text =
    typeof result.text === 'string'
      ? result.text
      : typeof result.report === 'string'
        ? result.report
        : ''
  return (
    <section className='grid gap-3 rounded-lg border p-4'>
      <h3 className='font-semibold'>执行结果</h3>
      {text && (
        <p className='text-sm break-words whitespace-pre-wrap'>{text}</p>
      )}
      {verdicts.length > 0 && <Verdicts rows={verdicts} />}
      {steps.length > 0 && (
        <ol className='grid gap-4'>
          {steps.map((step) => (
            <li className='grid gap-2 border-t pt-3' key={step.title}>
              <div className='flex flex-wrap items-center gap-2'>
                <h4 className='text-sm font-medium'>{step.title}</h4>
                <Badge variant='outline'>{stepStatus(step.status)}</Badge>
              </div>
              {step.handover && (
                <p className='text-sm break-words whitespace-pre-wrap'>
                  {step.handover}
                </p>
              )}
              {step.verdicts.length > 0 && <Verdicts rows={step.verdicts} />}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

function Confirmation({
  entry,
  enabled,
  busy,
  onConfirm,
}: {
  entry: PendingConfirmation
  enabled: boolean
  busy: boolean
  onConfirm: (values: Record<string, boolean>) => void
}) {
  const [answers, setAnswers] = useState<Record<string, boolean>>({})
  return (
    <form
      className='grid gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4'
      onSubmit={(event) => {
        event.preventDefault()
        onConfirm(answers)
      }}
    >
      <h3 className='font-semibold'>{entry.agent} 请求确认</h3>
      {entry.calls.map((call) => (
        <fieldset className='grid gap-2' key={call.id}>
          <legend className='mb-1 text-sm break-words'>{call.prompt}</legend>
          <div className='flex gap-4'>
            {[true, false].map((answer) => (
              <label
                className='flex items-center gap-2 text-sm'
                key={String(answer)}
              >
                <input
                  type='radio'
                  name={`${entry.reply_id}-${call.id}`}
                  checked={answers[call.id] === answer}
                  disabled={busy || !enabled}
                  onChange={() =>
                    setAnswers((values) => ({ ...values, [call.id]: answer }))
                  }
                />
                {answer ? '同意' : '拒绝'}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <Button
        className='justify-self-start'
        disabled={
          busy || !enabled || entry.calls.some((call) => !(call.id in answers))
        }
      >
        提交决定
      </Button>
    </form>
  )
}

export function RunPanel({
  workspaceId,
  runId,
  queryPrefix,
  authorization,
  canExecute,
  embedded = false,
  onUpdated,
}: {
  workspaceId: string
  runId: string
  queryPrefix: readonly unknown[]
  authorization: GatewayAuthorization
  canExecute: boolean
  embedded?: boolean
  onUpdated?: () => void
}) {
  const queryClient = useQueryClient()
  const detailKey = [...queryPrefix, 'run', workspaceId, runId]
  const run = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => getRun(workspaceId, runId, signal),
    retry: false,
    refetchInterval: (query) =>
      ['queued', 'running'].includes(query.state.data?.status ?? '')
        ? 2000
        : false,
  })
  const [lines, setLines] = useState<LogLine[]>([])
  const [streamError, setStreamError] = useState<string | null>(null)
  const cursor = useRef(0)
  const [cancellation, setCancellation] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const state = run.isError ? undefined : run.data?.status

  useEffect(() => {
    if (!state || embedded) return
    const controller = new AbortController()
    async function connect() {
      while (!controller.signal.aborted) {
        try {
          await readRunEvents(
            workspaceId,
            runId,
            cursor.current,
            controller.signal,
            (event) => {
              if (controller.signal.aborted || event.sequence <= cursor.current)
                return
              cursor.current = event.sequence
              const next = eventToLine(event)
              if (next)
                setLines((previous) => {
                  const last = previous[previous.length - 1]
                  if (next.replyId && next.replyId === last?.replyId)
                    return [
                      ...previous.slice(0, -1),
                      { ...last, detail: (last.detail ?? '') + next.detail },
                    ]
                  return [...previous, next]
                })
            }
          )
          if (controller.signal.aborted) return
          setStreamError(null)
          if (state !== 'queued' && state !== 'running') return
        } catch (error) {
          if (controller.signal.aborted) return
          if (
            error instanceof ApiError &&
            [401, 403, 404].includes(error.status)
          ) {
            setLines([])
            setStreamError('当前会话无法读取运行记录。')
            return
          }
          setStreamError('事件连接中断，正在续接。')
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1200))
      }
    }
    void connect()
    return () => controller.abort()
  }, [workspaceId, runId, state, embedded])

  const action = useMutation({
    mutationFn: (
      input: { replyId: string; decisions: Record<string, boolean> } | null
    ) =>
      input
        ? confirmRun(workspaceId, runId, {
            reply_id: input.replyId,
            decisions: input.decisions,
            ...authorization,
          })
        : cancelRun(workspaceId, runId),
    onMutate: () => setActionError(null),
    onSuccess: (next) => {
      queryClient.setQueryData(detailKey, next)
      void queryClient.invalidateQueries({ queryKey: [...queryPrefix, 'runs'] })
      setCancellation(false)
      onUpdated?.()
    },
    onError: (error) => {
      setActionError(
        error instanceof ApiError && error.status === 409
          ? '此确认已处理，请查看最新进度。'
          : '操作失败，请刷新运行后重试。'
      )
      void run.refetch()
    },
  })

  if (run.isPending)
    return (
      <div className='rounded-lg border p-5 text-sm text-muted-foreground'>
        正在读取运行…
      </div>
    )
  if (run.isError)
    return (
      <div className='grid gap-3 rounded-lg border p-5' role='alert'>
        <p className='text-sm'>无法读取这条运行记录。</p>
        <Button
          variant='outline'
          className='justify-self-start'
          onClick={() => void run.refetch()}
        >
          重试
        </Button>
      </div>
    )

  const detail = run.data
  const inProgress = ['queued', 'running', 'awaiting'].includes(detail.status)
  return (
    <article className='grid min-w-0 gap-4' aria-label='运行详情'>
      <header className='flex flex-wrap items-start justify-between gap-3 border-b pb-4'>
        <div className='grid gap-2'>
          {!embedded && (
            <h2 className='text-lg font-semibold text-balance'>
              {detail.title}
            </h2>
          )}
          <span
            className='flex items-center gap-2 text-sm text-muted-foreground'
            role='status'
          >
            {(detail.status === 'running' || detail.status === 'queued') && (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            )}
            {runStatusLabels[detail.status]}
          </span>
        </div>
        {canExecute &&
          inProgress &&
          (cancellation ? (
            <div className='flex flex-wrap gap-2'>
              <Button
                variant='outline'
                disabled={action.isPending}
                onClick={() => setCancellation(false)}
              >
                返回
              </Button>
              <Button
                variant='destructive'
                disabled={action.isPending}
                onClick={() => action.mutate(null)}
              >
                确认停止
              </Button>
            </div>
          ) : (
            <Button variant='outline' onClick={() => setCancellation(true)}>
              <Square aria-hidden='true' />
              停止运行
            </Button>
          ))}
      </header>
      {!embedded && (
        <div className='grid gap-1 text-sm'>
          <span className='font-medium'>任务输入</span>
          <p className='break-words whitespace-pre-wrap text-muted-foreground'>
            {detail.message}
          </p>
        </div>
      )}
      {actionError && (
        <p role='alert' className='text-sm text-destructive'>
          {actionError}
        </p>
      )}
      {detail.error_code && (
        <p role='alert' className='flex gap-2 text-sm text-destructive'>
          <CircleAlert className='size-4 shrink-0' aria-hidden='true' />
          {errorLabels[detail.error_code] ?? '此运行未能完成。'}
        </p>
      )}
      {detail.status === 'awaiting' && (
        <>
          {canExecute && !hasGatewayAuthorization(authorization) && (
            <p className='text-sm text-muted-foreground'>
              选择凭据或填写网关密钥后可继续此运行。
            </p>
          )}
          {detail.pending.map((entry) => (
            <Confirmation
              key={entry.reply_id}
              entry={entry}
              busy={action.isPending}
              enabled={canExecute && hasGatewayAuthorization(authorization)}
              onConfirm={(decisions) =>
                action.mutate({ replyId: entry.reply_id, decisions })
              }
            />
          ))}
        </>
      )}
      {!embedded && detail.result && <RunResult result={detail.result} />}
      {!embedded && (
        <section
          className='grid gap-3 rounded-lg border p-4'
          aria-label='运行事件'
        >
          <h3 className='font-semibold'>运行事件</h3>
          {streamError && (
            <p className='text-sm text-muted-foreground' role='status'>
              {streamError}
            </p>
          )}
          {lines.length === 0 ? (
            <p className='text-sm text-muted-foreground'>暂无执行事件</p>
          ) : (
            <ol className='grid max-h-96 gap-3 overflow-y-auto pr-2'>
              {lines.map((line) => (
                <li
                  key={line.id}
                  className='grid gap-1 border-l-2 pl-3 text-sm'
                >
                  <span className='font-medium'>{line.title}</span>
                  {line.detail && (
                    <p className='break-words whitespace-pre-wrap text-muted-foreground'>
                      {line.detail}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </article>
  )
}
