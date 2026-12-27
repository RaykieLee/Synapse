import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Preview = {
  count: number
  agent: string
  pack: string
  version: string
  preview_digest: string
  fallback_text: string
  deliveries?: string[]
}
type Row = {
  delivery_id: string
  status: string
  result_source: string
  error_code: string
  last_error: string
  rewrite_status: string
}
const path = '/ai/notifications'
export function NoticeInbox({
  workspaceId,
  userId,
}: {
  workspaceId: string
  userId: string
}) {
  const q = useQuery({
    queryKey: ['notifications', workspaceId, userId],
    queryFn: ({ signal }) =>
      apiRequest<{ id: string; message: string }[]>(path, {
        workspaceId,
        signal,
      }),
    refetchInterval: 30000,
    retry: false,
  })
  if (!q.data?.length) return null
  return (
    <details className='max-h-40 overflow-auto text-sm break-all'>
      <summary>我的通知（最近 {q.data.length} 条）</summary>
      {q.data.map((n) => (
        <p className='border-b p-2' key={n.id}>
          {n.message}
        </p>
      ))}
    </details>
  )
}

export function NoticeConsole({ workspaceId }: { workspaceId: string }) {
  const [body, setBody] = useState({
    agent_id: '',
    users: '',
    message: '',
    event_id: crypto.randomUUID(),
  })
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ids = preview?.deliveries
  const q = useQuery({
    queryKey: ['notification-status', workspaceId, ids],
    queryFn: ({ signal }) =>
      apiRequest<Row[]>(path + '/status', { workspaceId, signal }),
    enabled: !!ids,
    refetchInterval: 4000,
  })
  const rows = q.data?.filter((r) => ids?.includes(r.delivery_id)) ?? []
  const sent = rows.filter((r) => r.status === 'sent').length
  const summary = rows.some((r) => r.status === 'unknown')
    ? '结果未知，请先核对回执'
    : sent === ids?.length
      ? '已全部送达'
      : sent
        ? '部分成功'
        : rows.some((r) => r.status === 'dead')
          ? '投递失败'
          : rows.some(
                (r) => r.status === 'sending' || r.rewrite_status === 'running'
              )
            ? '投递中'
            : '排队中'
  function change(field: string, value: string) {
    setBody({ ...body, [field]: value, event_id: crypto.randomUUID() })
    setPreview(undefined)
    setError('')
  }
  async function submit() {
    if (busy || ids) return
    setBusy(true)
    setError('')
    try {
      setPreview(
        await apiRequest<Preview>(path, {
          workspaceId,
          method: 'POST',
          body: {
            agent_id: body.agent_id,
            event_id: body.event_id,
            message: body.message,
            recipients: body.users.trim().split(/[,，\s]+/),
            preview_digest: preview?.preview_digest,
          },
        })
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : '请刷新后核对状态')
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className='rounded-lg border p-4 text-sm break-all'>
      <summary>发送空间通知</summary>
      <div className='mt-4 grid gap-3'>
        <label>
          共享智能体 ID
          <Input
            disabled={busy}
            value={body.agent_id}
            onChange={(e) => change('agent_id', e.target.value)}
          />
        </label>
        <label>
          收件人账号 ID（逗号分隔，最多 50 人）
          <Input
            disabled={busy}
            value={body.users}
            onChange={(e) => change('users', e.target.value)}
          />
        </label>
        <label>
          通知正文与兜底文案
          <textarea
            className='block w-full rounded-md border p-2'
            disabled={busy}
            maxLength={512}
            value={body.message}
            onChange={(e) => change('message', e.target.value)}
          />
        </label>
        <div aria-live='polite'>
          {preview ? (
            <>
              <p>
                {preview.agent} · {preview.pack} {preview.version} · 网页通知 ·{' '}
                {preview.count} 人
              </p>
              <p>兜底文案 · {preview.fallback_text}</p>
              {ids ? (
                <p>
                  {summary} · 已送达 {sent} · 使用兜底{' '}
                  {rows.filter((r) => r.result_source === 'fallback').length}
                </p>
              ) : (
                <p>尚未投递，请核对范围和文案。</p>
              )}
            </>
          ) : (
            <p>仅发送至当前空间，预览不会投递。</p>
          )}
        </div>
        {q.isError && (
          <Button onClick={() => void q.refetch()}>
            状态读取失败，重新查询
          </Button>
        )}
        {rows.map((r, i) => (
          <p key={r.delivery_id}>
            第 {i + 1} 项 ·{' '}
            {
              (
                {
                  sent: '已送达',
                  pending: '等待投递',
                  sending: '投递中',
                  unknown: '待核实',
                  dead: '失败',
                } as Record<string, string>
              )[r.status]
            }{' '}
            {r.error_code || r.last_error}
          </p>
        ))}
        {error && <p role='alert'>{error}</p>}
        {!ids && (
          <Button
            disabled={
              busy || !body.agent_id || !body.users || !body.message.trim()
            }
            onClick={() => void submit()}
          >
            {busy ? '提交中…' : preview ? '确认发送' : '预览通知'}
          </Button>
        )}
      </div>
    </details>
  )
}
