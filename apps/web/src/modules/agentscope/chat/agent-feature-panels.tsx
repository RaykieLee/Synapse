import { useState, type ReactNode } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { synapseQueryKey } from '@/lib/query-keys'
import { agentFeatures } from '../api/agent-features'
import type { ReplyTrace, TraceSpan } from '../api/generated'

type Scope = Pick<Parameters<typeof synapseQueryKey>, 0 | 1 | 2>

export function featureKey(user: Scope[0], tenant: Scope[1], workspace: Scope[2]) {
  return synapseQueryKey(user, tenant, workspace, 'agentscope', 'agent-features')
}

function Panel({ name, description, badge, onOpenChange, children }: {
  name: string; description: string; badge?: number; onOpenChange?: (open: boolean) => void; children: (open: boolean) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return <Dialog open={open} onOpenChange={next => { setOpen(next); onOpenChange?.(next) }}>
    <DialogTrigger asChild>
      <Button type='button' variant='outline' size='sm' className='min-h-11'>
        {name}{Boolean(badge) && <Badge variant='secondary'>{badge}</Badge>}
      </Button>
    </DialogTrigger>
    <DialogContent className='max-h-[85dvh] max-w-[calc(100vw-1rem)] overflow-y-auto sm:max-w-xl'>
      <DialogHeader><DialogTitle>{name}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      {children(open)}
    </DialogContent>
  </Dialog>
}

function ReadError({ label, retry }: { label: string; retry: () => void }) {
  return <Alert variant='destructive' role='alert'><AlertDescription className='flex flex-wrap items-center gap-2'>
    <p>无法读取{label}。请重试，或检查当前工作区的访问权限。</p>
    <Button type='button' size='sm' variant='outline' onClick={retry}>重试{label}</Button>
  </AlertDescription></Alert>
}

function Transcript({ workspaceId, sessionId, memberId, queryKey }: {
  workspaceId: string; sessionId: string; memberId: string; queryKey: readonly unknown[]
}) {
  const query = useInfiniteQuery({
    queryKey: [...queryKey, sessionId, 'transcript', memberId], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => agentFeatures.transcript(workspaceId, sessionId, memberId, pageParam),
    getNextPageParam: (last) => last.before ?? undefined,
  })
  const items = (query.data?.pages ?? []).slice().reverse().flatMap((page) => page.items)
  return <div className='mt-2 grid gap-2'>
    {query.isPending && <p role='status'>正在读取子会话…</p>}
    {query.isError && <ReadError label='子会话' retry={() => void query.refetch()} />}
    {query.isSuccess && !items.length && <p className='text-muted-foreground'>暂无可显示的子会话消息。</p>}
    {query.hasNextPage && <Button type='button' variant='outline' size='sm' disabled={query.isFetchingNextPage}
      onClick={() => void query.fetchNextPage()}>读取更早的消息</Button>}
    {items.map(item => <div key={item.id} className='rounded bg-muted p-2'>
      <p className='font-medium'>{item.name} · {item.role === 'assistant' ? '智能体' : '输入'}</p>
      <p className='whitespace-pre-wrap break-words'>{item.text}</p>
    </div>)}
  </div>
}

function buildAgentSpanTree(spans: TraceSpan[]): Array<{ span: TraceSpan; depth: number }> {
  if (!spans.length) return []
  const byId = new Map(spans.map((span) => [span.id, span]))
  const childrenMap = new Map<string, TraceSpan[]>()
  const roots: TraceSpan[] = []
  for (const span of spans) {
    if (!span.parent_id || span.parent_id === span.id || !byId.has(span.parent_id)) {
      roots.push(span)
      continue
    }
    const existing = childrenMap.get(span.parent_id)
    if (existing) {
      existing.push(span)
    } else {
      childrenMap.set(span.parent_id, [span])
    }
  }
  const hasTimes = spans.some((span) => span.start_time_ms != null)
  const sortSpans = (a: TraceSpan, b: TraceSpan) => {
    if (hasTimes && a.start_time_ms != null && b.start_time_ms != null && a.start_time_ms !== b.start_time_ms) {
      return a.start_time_ms - b.start_time_ms
    }
    return 0
  }
  if (hasTimes) {
    roots.sort(sortSpans)
    for (const list of childrenMap.values()) list.sort(sortSpans)
  }
  const out: Array<{ span: TraceSpan; depth: number }> = []
  const visited = new Set<string>()
  const walk = (span: TraceSpan, depth: number) => {
    if (visited.has(span.id)) return
    visited.add(span.id)
    out.push({ span, depth })
    for (const child of childrenMap.get(span.id) ?? []) {
      walk(child, depth + 1)
    }
  }
  for (const root of roots) walk(root, 0)
  for (const span of spans) {
    if (!visited.has(span.id)) walk(span, 0)
  }
  return out
}

function formatPreview(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

const OP_STYLE: Record<TraceSpan['operation'], { label: string; badgeClass: string; barClass: string }> = {
  invoke_agent: {
    label: 'Agent',
    badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
    barClass: 'bg-indigo-500',
  },
  chat: {
    label: 'LLM',
    badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
    barClass: 'bg-sky-500',
  },
  execute_tool: {
    label: 'Tool',
    badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    barClass: 'bg-emerald-500',
  },
}

function TraceDetail({ trace }: { trace: ReplyTrace }) {
  const ordered = buildAgentSpanTree(trace.spans)
  const maxDuration = Math.max(
    1,
    ...trace.spans.map((s) => s.duration_ms || 0)
  )
  const timedSpans = trace.spans.filter((s) => s.start_time_ms != null)
  const hasTimeline = timedSpans.length >= 2
  const minStart = hasTimeline ? Math.min(...timedSpans.map((s) => s.start_time_ms!)) : 0
  const totalSpanWindow = hasTimeline
    ? Math.max(
        1,
        Math.max(...timedSpans.map((s) => s.end_time_ms ?? s.start_time_ms! + s.duration_ms)) - minStart,
        maxDuration
      )
    : maxDuration

  return <details className='rounded border p-2'>
    <summary className='min-h-8 cursor-pointer break-all text-xs font-medium'>
      <span className='font-mono'>{trace.trace_id}</span> · {trace.spans.length} 个 Span
    </summary>
    <ul className='mt-2 grid gap-1.5 text-xs'>
      {ordered.map(({ span, depth }) => {
        const op = OP_STYLE[span.operation] ?? {
          label: span.operation,
          badgeClass: 'bg-secondary text-secondary-foreground border-border',
          barClass: 'bg-slate-500',
        }
        const label = span.tool_name || span.model || span.name || span.operation
        const hasExtra = Boolean(span.arguments_preview || span.result_preview || span.error_message)
        const hasTokens = span.input_tokens != null || span.output_tokens != null
        const leftPct = hasTimeline && span.start_time_ms != null
          ? Math.max(0, Math.min(96, ((span.start_time_ms - minStart) / totalSpanWindow) * 100))
          : 0
        const widthPct = Math.max(
          3,
          Math.min(100 - leftPct, ((span.duration_ms || 0) / totalSpanWindow) * 100)
        )
        const statusVariant = span.status === 'error' ? 'danger' : span.status === 'ok' ? 'success' : 'secondary'

        return <li
          key={span.id}
          className='rounded bg-muted/70 p-2 space-y-1.5'
          style={{ marginLeft: `${Math.min(depth, 6) * 14}px` }}
        >
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex items-center gap-1.5 min-w-0'>
              <Badge variant='outline' className={`text-[10px] px-1.5 py-0 ${op.badgeClass}`}>
                {op.label}
              </Badge>
              <span className='font-medium break-all'>{label}</span>
              <Badge variant={statusVariant} className='text-[10px] px-1.5 py-0'>
                {span.status}
              </Badge>
            </div>
            <div className='flex items-center gap-2 font-mono text-[11px] tabular-nums text-muted-foreground'>
              {hasTokens && (
                <span>
                  {span.input_tokens ?? 0} in / {span.output_tokens ?? 0} out
                  {span.cache_read_tokens ? ` · cache ${span.cache_read_tokens}` : ''}
                </span>
              )}
              <span className='text-foreground'>{span.duration_ms} ms</span>
            </div>
          </div>

          <div className='relative h-1.5 w-full rounded bg-secondary overflow-hidden'>
            <div
              className={`absolute inset-y-0 rounded ${span.status === 'error' ? 'bg-red-500' : op.barClass}`}
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
            />
          </div>

          {hasExtra ? (
            <details className='rounded border border-border bg-card px-2 py-1'>
              <summary className='cursor-pointer text-[11px] text-muted-foreground'>
                展开详情 · <span className='font-mono'>{span.id}</span>
              </summary>
              <div className='mt-1.5 space-y-1.5'>
                {span.error_message && (
                  <p className='rounded bg-[var(--status-red-soft)] px-2 py-1 text-[11px] text-[var(--status-red)] break-words'>
                    {span.error_message}
                  </p>
                )}
                {span.arguments_preview && (
                  <div>
                    <p className='text-[10.5px] text-muted-foreground'>参数</p>
                    <pre className='mt-0.5 rounded bg-muted p-1.5 font-mono text-[10.5px] whitespace-pre-wrap break-all overflow-x-auto'>
                      {formatPreview(span.arguments_preview)}
                    </pre>
                  </div>
                )}
                {span.result_preview && (
                  <div>
                    <p className='text-[10.5px] text-muted-foreground'>结果</p>
                    <pre className='mt-0.5 rounded bg-muted p-1.5 font-mono text-[10.5px] whitespace-pre-wrap break-words overflow-x-auto'>
                      {formatPreview(span.result_preview)}
                    </pre>
                  </div>
                )}
              </div>
            </details>
          ) : (
            <p className='font-mono text-[10.5px] text-muted-foreground break-all'>
              {span.id}{span.parent_id && ' ← ' + span.parent_id}
            </p>
          )}
        </li>
      })}
    </ul>
  </details>
}

export function AgentFeaturePanels({ workspaceId, sessionId, queryKey }: {
  workspaceId: string; sessionId?: string; queryKey: readonly unknown[]
}) {
  const [expanded, setExpanded] = useState<string[]>([])
  const [memorySearch, setMemorySearch] = useState('')
  const [filter, setFilter] = useState('')
  const [memoryOpen, setMemoryOpen] = useState(false)
  const observations = useQuery({
    queryKey: [...queryKey, sessionId, 'observations'], enabled: Boolean(sessionId),
    queryFn: () => agentFeatures.observations(workspaceId, sessionId!),
  })
  const team = useQuery({
    queryKey: [...queryKey, sessionId, 'team'], enabled: Boolean(sessionId),
    queryFn: () => agentFeatures.team(workspaceId, sessionId!),
  })
  const memory = useQuery({
    queryKey: [...queryKey, 'memory', filter], enabled: memoryOpen,
    queryFn: () => agentFeatures.memory(workspaceId, filter),
  })
  const items = observations.isError ? [] : observations.data?.items ?? []
  const traces = items.filter(item => item.kind === 'trace').reverse()
  const exchanges = items.filter(item => item.kind === 'team_message')
  const activities = items.filter(item => item.kind === 'memory').reverse()
  const latestFirst = items.slice().reverse()
  const latestReplyId = latestFirst.find(item => item.kind === 'budget' && item.session_id === team.data?.root_session_id)?.reply_id
  const stopped = latestReplyId && latestFirst.find(item => item.kind === 'budget' && item.reply_id === latestReplyId && item.status === 'wrapping_up')

  return <div className='flex flex-wrap items-center gap-2'>
    {sessionId && <Panel name='智能体团队' description='此会话内的成员、团队消息和子会话。' badge={team.data?.members.length}>
      {open => <div className='space-y-3 text-sm'>
        {team.isPending && <p role='status'>正在读取团队…</p>}
        {team.isError && <ReadError label='团队' retry={() => void team.refetch()} />}
        {team.isSuccess && <>
          <h3 className='font-semibold'>{team.data.name || '暂无团队成员'}</h3>
          <ul className='grid gap-2'>
            {team.data.members.map(member => <li key={member.session_id} className='rounded border p-2'>
              <details onToggle={(event) => {
                const isOpen = event.currentTarget.open
                setExpanded(previous => isOpen ? [...new Set([...previous, member.session_id])] : previous.filter(id => id !== member.session_id))
              }}>
                <summary className='min-h-8 cursor-pointer break-words'>{member.name} · {member.role === 'invited' ? '受邀' : '新建'} · {member.running ? '运行中' : '空闲'}</summary>
                {open && expanded.includes(member.session_id) && <Transcript {...{ workspaceId, sessionId, queryKey }} memberId={member.session_id} />}
              </details>
            </li>)}
          </ul>
        </>}
        <h3 className='font-semibold'>团队消息</h3>
        {observations.isPending && <p role='status'>正在读取团队消息…</p>}
        {observations.isError && <ReadError label='团队消息' retry={() => void observations.refetch()} />}
        {observations.isSuccess && !exchanges.length && <p className='text-muted-foreground'>暂无团队消息。</p>}
        {exchanges.map((item, i) => <div key={item.at + i} className='rounded bg-muted p-2'>
          <p className='font-medium break-words'>{item.sender} → {item.target ?? '团队'} · {item.status}</p>
          <p className='whitespace-pre-wrap break-words'>{item.text}</p>
        </div>)}
      </div>}
    </Panel>}
    <Panel name='长期记忆' description='仅当前账号和工作区可见。记忆可跨会话使用，此面板支持查看和搜索。' badge={activities.length} onOpenChange={setMemoryOpen}>
      {() => <div className='space-y-3 text-sm'>
        <form className='flex flex-wrap gap-2' onSubmit={event => { event.preventDefault(); setFilter(memorySearch.trim()) }}>
          <Input aria-label='搜索私有记忆' value={memorySearch} maxLength={120} className='min-w-32 flex-1'
            onChange={event => setMemorySearch(event.target.value)} />
          <Button type='submit' variant='outline'>搜索记忆</Button>
        </form>
        {memory.isPending && <p role='status'>正在读取记忆…</p>}
        {memory.isError && <ReadError label='记忆' retry={() => void memory.refetch()} />}
        {memory.isSuccess && (memory.data.available ? <>
          {!memory.data.items.length && <p className='text-muted-foreground'>{filter ? '没有匹配的记忆。' : '尚无已保存的记忆。'}</p>}
          {memory.data.items.map(item => <div key={item.id} className='rounded border p-2'>
            <time dateTime={item.updated_at} className='text-xs text-muted-foreground'>{new Date(item.updated_at).toLocaleString()}</time>
            <p className='whitespace-pre-wrap break-words'>{item.text}</p>
          </div>)}
        </> : <p>当前运行时未启用长期记忆存储。</p>)}
        {activities.length > 0 && <ul aria-label='此会话的记忆活动' className='space-y-1'>
          {activities.map((activity, i) => <li key={activity.at + i}>
            {{ recalled: '已召回记忆', searched: '已检索，未找到匹配记忆', saved: '已保存记忆', unavailable: '本轮无法使用记忆' }[activity.status]}
          </li>)}
        </ul>}
      </div>}
    </Panel>
    {sessionId && <Panel name='回复追踪' description='查看本会话每轮回复的执行链路、工具调用与耗时。' badge={traces.length}>
      {() => <div className='grid gap-2 text-sm'>
        {observations.isPending && <p role='status'>正在读取追踪…</p>}
        {observations.isError && <ReadError label='追踪' retry={() => void observations.refetch()} />}
        {observations.isSuccess && !traces.length && <p>暂无追踪记录。启用追踪后，新回复会显示运行摘要。</p>}
        {traces.map((trace, i) => <TraceDetail key={trace.trace_id + i} trace={trace} />)}
      </div>}
    </Panel>}
    {stopped && stopped.kind === 'budget' && <p className='basis-full rounded border border-amber-600/50 p-2 text-sm' role='status'>
      已达到本轮回复预算（{stopped.limit} 加权 token），智能体已停止继续调用工具并收尾。已有回复和会话仍会保留。
    </p>}
  </div>
}
