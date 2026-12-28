import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/api-client'
import { createUuid } from '@/lib/uuid'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Destination = {
  user: string
  name?: string
  platform?: string
  revision?: number
  reason?: string
  channel?: string
}
const names: Record<string, string> = {
  web: '网页通知',
  feishu: '飞书',
  dingtalk: '钉钉',
  discord: 'Discord',
}
type Preview = {
  channel: string
  workspace_id: string
  targets: Destination[]
  count: number
  agent: string
  pack: string
  version: string
  preview_digest: string | null
  fallback_text: string
  deliveries?: string[]
}
type Row = {
  delivery_id: string
  recipient_user_id: string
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
    event_id: createUuid(),
  })
  const [mode, setMode] = useState('web')
  const [selected, pick] = useState<Record<string, string>>({})
  const users = [
    ...new Set(
      body.users
        .trim()
        .toLowerCase()
        .split(/[,，\s]+/)
        .filter(Boolean)
    ),
  ]
  const options = useQuery({
    queryKey: ['notice-targets', workspaceId, body.agent_id],
    queryFn: ({ signal }) =>
      apiRequest<Destination[]>(
        path + '/targets?agent_id=' + encodeURIComponent(body.agent_id),
        { workspaceId, signal }
      ),
    enabled: mode === 'im' && /^[a-f0-9-]{36}$/i.test(body.agent_id),
    retry: false,
  })
  function binding(user: string) {
    const choices = options.data?.filter((t) => t.user === user) ?? []
    return (
      choices.find((t) => t.channel === selected[user])?.channel ??
      (choices.length === 1 ? choices[0].channel : null)
    )
  }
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
    ? '结果待核实，正在自动核对回执，请勿重发'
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
    if (field !== 'message') pick({})
    setBody({ ...body, [field]: value, event_id: createUuid() })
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
            recipients: users,
            bindings:
              mode === 'im'
                ? Object.fromEntries(users.map((user) => [user, binding(user)]))
                : undefined,
            preview_digest: preview?.preview_digest ?? undefined,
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
        <p>当前空间 · {workspaceId}</p>
        <label>
          投递方式
          <select
            className='block w-full rounded border bg-background p-2'
            disabled={busy}
            value={mode}
            onChange={(e) => {
              setMode(e.target.value)
              change('users', body.users)
            }}
          >
            <option value='web'>网页通知</option>
            <option value='im'>逐人选择授权私聊渠道</option>
          </select>
        </label>
        {mode === 'im' && (
          <div className='grid gap-2'>
            <p>
              仅可选择收件人本人已绑定的渠道。缺少绑定时，请收件人在渠道设置中配置本人身份。
            </p>
            {options.isFetching && <p role='status'>正在核对渠道…</p>}
            <Button
              disabled={busy || options.isFetching || !body.agent_id}
              onClick={() => {
                change('users', body.users)
                void options.refetch()
              }}
            >
              {options.isError ? '渠道读取失败，重试' : '刷新渠道绑定'}
            </Button>
            {users.map((user) => {
              const choices = options.data?.filter((t) => t.user === user) ?? []
              return (
                <label key={user}>
                  {user}
                  <select
                    aria-label={'收件渠道 ' + user}
                    className='block w-full min-w-0 rounded border bg-background p-2'
                    disabled={busy || !choices.length}
                    value={binding(user) ?? ''}
                    onChange={(e) => {
                      pick({ ...selected, [user]: e.target.value })
                      change('message', body.message)
                    }}
                  >
                    {choices.length !== 1 && (
                      <option value=''>
                        {choices.length ? '请选择本人渠道' : '缺少有效绑定'}
                      </option>
                    )}
                    {choices.map((t) => (
                      <option key={t.channel} value={t.channel}>
                        {names[t.platform!]} · {t.name} · 修订 {t.revision}
                      </option>
                    ))}
                  </select>
                </label>
              )
            })}
          </div>
        )}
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
                {preview.agent} · {preview.pack} {preview.version} ·{' '}
                {preview.channel === 'web' ? '网页通知' : '私聊通知'} ·{' '}
                {preview.count} 人
              </p>
              {preview.targets.map((t) => (
                <p key={t.user}>
                  {t.user} ·{' '}
                  {t.reason ??
                    (t.platform === 'web'
                      ? '网页通知'
                      : names[t.platform!] +
                        ' · ' +
                        t.name +
                        ' · 修订 ' +
                        t.revision)}
                </p>
              ))}
              <p>兜底文案 · {preview.fallback_text}</p>
              {ids ? (
                <p>
                  {summary} · 已送达 {sent} · 使用兜底{' '}
                  {rows.filter((r) => r.result_source === 'fallback').length}
                </p>
              ) : !preview.preview_digest ? (
                <p role='alert'>尚未投递。请补齐绑定后重新预览。</p>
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
            第 {i + 1} 项 · {r.recipient_user_id} ·{' '}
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
              busy ||
              !body.agent_id ||
              !users.length ||
              !body.message.trim() ||
              (mode === 'im' && options.isFetching) ||
              (!!preview && !preview.preview_digest)
            }
            onClick={() => void submit()}
          >
            {busy
              ? '提交中…'
              : preview?.preview_digest
                ? '确认发送'
                : '预览通知'}
          </Button>
        )}
      </div>
    </details>
  )
}
