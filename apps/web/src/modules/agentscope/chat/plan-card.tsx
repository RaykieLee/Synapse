import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/api-client'
import { createUuid } from '@/lib/uuid'
import { Button } from '@/components/ui/button'

type Plan = {
  id: string
  snapshot: string
  digest: string
  state: string
  expires_at: string
  owner_user_id: string
  workspace_id: string
  presentation: {
    steps?: string[]
    index?: number
    targets?: string[]
    title: string
    parameters: Record<string, unknown>
    agent: string
    scope: string
  }
}
const labels: Record<string, string> = {
  awaiting_confirmation: '尚未执行，请核对后确认',
  executing: '正在执行，请勿重复提交',
  cancelled: '已取消',
  expired: '已过期，请重新预检',
  succeeded: '已执行',
  failed: '执行失败，请核对结果',
  unknown: '结果待核实，请查询或人工核对，勿重复执行',
  amended_replaced: '已被新计划替代',
}
export function PlanCard({
  workspaceId,
  sessionId,
  userId,
  streaming,
}: {
  workspaceId: string
  sessionId: string
  userId: string
  streaming: boolean
}) {
  const path = '/ai/sessions/' + sessionId + '/plan'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const query = useQuery({
    queryKey: ['personal-plan', workspaceId, sessionId, userId, streaming],
    queryFn: ({ signal }) =>
      apiRequest<Plan | null>(path, { workspaceId, signal }),
    enabled: !streaming,
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.state === 'executing'
        ? 2000
        : q.state.data?.state === 'awaiting_confirmation' ||
            q.state.data?.state === 'unknown'
          ? 10000
          : false,
  })
  const plan = query.data
  if (query.isError)
    return (
      <Button variant='outline' onClick={() => void query.refetch()}>
        读取计划失败，重试
      </Button>
    )
  if (
    !plan ||
    plan.workspace_id !== workspaceId ||
    plan.owner_user_id !== userId
  )
    return null
  const expired =
    plan.state === 'awaiting_confirmation' &&
    Date.parse(plan.expires_at) <= Date.now()
  async function submit(verdict: 'confirm' | 'cancel') {
    if (busy || !plan) return
    setBusy(true)
    setError('')
    try {
      await apiRequest(path, {
        workspaceId,
        method: 'POST',
        body: {
          plan_id: plan.id,
          snapshot: plan.snapshot,
          digest: plan.digest,
          verdict,
          decision_turn_id: createUuid(),
        },
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : '请刷新后核对状态。')
    } finally {
      await query.refetch()
      setBusy(false)
    }
  }
  return (
    <section
      aria-label='操作计划'
      className='mb-3 max-h-[48dvh] space-y-2 overflow-auto rounded-xl border bg-background p-4 text-sm break-all'
    >
      <h3 className='font-semibold'>{plan.presentation.title}</h3>
      <p role='status'>
        {busy ? '正在提交…' : labels[expired ? 'expired' : plan.state]}
      </p>
      <p>
        执行身份 · 当前账号 / {plan.presentation.agent} · 空间{' '}
        {plan.presentation.scope}
      </p>
      {plan.presentation.steps && plan.presentation.steps.length > 1 && (
        <ol aria-label='流程进度' aria-live='polite'>
          {plan.presentation.steps.map((title, i) => (
            <li key={i}>
              {i + 1}. {title} ·{' '}
              {i < (plan.presentation.index ?? 0)
                ? '已完成'
                : i === plan.presentation.index
                  ? labels[plan.state]
                  : '等待前一步成功'}
            </li>
          ))}
        </ol>
      )}
      {!!plan.presentation.targets?.length && (
        <p>目标 · {plan.presentation.targets.join('、')}</p>
      )}
      <pre className='break-all whitespace-pre-wrap'>
        {JSON.stringify(plan.presentation.parameters, null, 2)}
      </pre>
      <p>有效期至 {new Date(plan.expires_at).toLocaleString()}</p>
      {error && <p role='alert'>{error}</p>}
      <div className='flex flex-wrap gap-2'>
        {plan.state === 'awaiting_confirmation' && !expired && !error ? (
          <>
            <Button disabled={busy} onClick={() => void submit('confirm')}>
              确认执行
            </Button>
            <Button
              variant='outline'
              disabled={busy}
              onClick={() => void submit('cancel')}
            >
              取消计划
            </Button>
          </>
        ) : (
          <Button
            variant='outline'
            disabled={busy}
            onClick={() => void query.refetch()}
          >
            查询结果
          </Button>
        )}
      </div>
    </section>
  )
}
