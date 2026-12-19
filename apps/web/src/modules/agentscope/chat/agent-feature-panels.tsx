import { useState, type ReactNode } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { synapseQueryKey } from '@/lib/query-keys'
import { agentFeatures } from '../api/agent-features'
import type { ReplyTrace } from '../api/generated'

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

function TraceDetail({ trace }: { trace: ReplyTrace }) {
  return <details className='rounded border p-2'>
    <summary className='min-h-8 cursor-pointer break-all'>
      <span className='font-mono'>{trace.trace_id}</span> · {trace.spans.length} 个 Span
    </summary>
    <ul className='grid gap-2 text-xs'>
      {trace.spans.map(span => <li key={span.id} className='break-all rounded bg-muted p-2'>
        <p>{span.operation} · {span.status} · {span.duration_ms} ms</p>
        <p className='font-mono'>{span.id}{span.parent_id && ' ← ' + span.parent_id}</p>
      </li>)}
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
    {sessionId && <Panel name='回复追踪' description='查看本会话的运行摘要。只显示操作、状态和耗时。' badge={traces.length}>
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
