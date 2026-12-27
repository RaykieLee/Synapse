import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/api-client'
import { Button } from '@/components/ui/button'

type Card = {
  id: string
  version: number
  kind: 'detail' | 'form'
  title: string
  state: string
  expires: string
  fields: { label: string; value: string }[]
  inputs: {
    id: string
    label: string
    type: string
    required: boolean
    maxLength: number
    options: { label: string; value: string }[]
  }[]
}
const states: Record<string, string> = {
  pending: '尚未提交，提交后会发送到业务系统',
  expired: '已过期，请重新生成',
  superseded: '已有更新版本，请刷新',
  failed: '提交失败，请核对业务状态',
  succeeded: '已提交',
  unknown: '结果待核实，请勿重复提交',
}
function BoundCard({
  card,
  path,
  workspaceId,
  refresh,
}: {
  card: Card
  path: string
  workspaceId: string
  refresh: () => Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const expired =
    Date.parse(card.expires) <= Date.now() && card.state === 'pending'
  const pending = !expired && card.state === 'pending'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !pending || message) return
    const inputs = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    try {
      const response = await apiRequest<{ state: string }>(
        path + '/' + card.id + '/submit',
        { workspaceId, method: 'POST', body: { inputs, version: card.version } }
      )
      setMessage(states[response.state] ?? states.unknown)
    } catch {
      setMessage('无法确认提交状态，请先刷新核对。')
    } finally {
      await refresh()
      setBusy(false)
    }
  }
  return (
    <article className='space-y-2 rounded-xl border bg-background p-4 text-sm break-words'>
      <h3 className='font-semibold'>{card.title}</h3>
      <dl>
        {card.fields.map((field, index) => (
          <div key={index} className='grid gap-1 sm:grid-cols-[8rem_1fr]'>
            <dt className='text-muted-foreground'>{field.label}</dt>
            <dd className='min-w-0 break-all whitespace-pre-wrap'>
              {field.value}
            </dd>
          </div>
        ))}
      </dl>
      {card.kind === 'form' && (
        <>
          <p>
            当前账号 · 空间 {workspaceId} · 有效期至{' '}
            {new Date(card.expires).toLocaleString()}
          </p>
          <p role='status'>
            {busy
              ? '提交中…'
              : expired
                ? states.expired
                : pending
                  ? message || states.pending
                  : states[card.state]}
          </p>
          {pending && !message ? (
            <form onSubmit={submit} className='space-y-3'>
              {card.inputs.map((field) => {
                const props = {
                  name: field.id,
                  required: field.required,
                  disabled: busy,
                  className: 'w-full rounded border bg-background p-2',
                }
                return (
                  <label key={field.id} className='block'>
                    {field.label}
                    {field.required ? '（必填）' : ''}
                    {field.options.length ? (
                      <select {...props}>
                        <option value=''>请选择</option>
                        {field.options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : field.type === 'textarea' ? (
                      <textarea {...props} maxLength={field.maxLength} />
                    ) : (
                      <input
                        {...props}
                        maxLength={field.maxLength}
                        type={
                          field.type === 'datetime' ? 'datetime-local' : 'text'
                        }
                      />
                    )}
                  </label>
                )
              })}
              <Button type='submit' disabled={busy}>
                确认提交表单
              </Button>
            </form>
          ) : (
            <Button
              variant='outline'
              disabled={busy}
              onClick={async () => {
                await refresh()
                setMessage('')
              }}
            >
              查询表单状态
            </Button>
          )}
        </>
      )}
    </article>
  )
}
export function SessionCards({
  workspaceId,
  sessionId,
  userId,
}: {
  workspaceId: string
  sessionId: string
  userId: string
}) {
  const path = '/ai/sessions/' + sessionId + '/cards'
  const cards = useQuery({
    queryKey: ['session-cards', workspaceId, userId, sessionId],
    queryFn: ({ signal }) => apiRequest<Card[]>(path, { workspaceId, signal }),
    retry: false,
    refetchInterval: 10000,
  })
  if (cards.isError)
    return (
      <Button variant='outline' onClick={() => void cards.refetch()}>
        卡片读取失败，重试
      </Button>
    )
  if (!cards.data?.length) return null
  return (
    <section
      aria-label='业务卡片'
      className='mb-2 max-h-[40dvh] space-y-2 overflow-auto'
    >
      {cards.data.map((card) => (
        <BoundCard
          key={card.id}
          card={card}
          path={path}
          workspaceId={workspaceId}
          refresh={cards.refetch}
        />
      ))}
    </section>
  )
}
