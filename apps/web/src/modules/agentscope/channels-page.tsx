import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Activity, CircleAlert, CircleCheck, CirclePause, Loader2, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { AgentPagesNav } from './agent-pages-nav'
import { listAgents, type AgentPublic } from './api/agents'
import { channelApi, type ChannelCreate, type ChannelFilters, type ChannelPublic, type RouteInput, type RoutePublic, type SimulationResult } from './api/channels'
import { extractErrorCode, formatApiErrorMessage } from './api/request-meta'
import { ChannelDialog, FieldRow, RouteForm, SelectField, WebhookAddress, platformNames } from './channel-forms'

type ChannelApi = ReturnType<typeof channelApi>
type QueryKey = ReturnType<typeof synapseQueryKey>
type ChannelAction = { kind: 'edit' | 'toggle' | 'sync' | 'remove'; row: ChannelPublic } | { kind: 'create' }

const errors: Record<string, string> = {
  CHANNEL_CREDENTIAL_REQUIRED: '请填写必填凭据。飞书还需要 Verification Token 或 Encrypt Key。',
  CHANNEL_CREDENTIAL_FORMAT: '凭据格式有误。请检查长度和平台字段格式。',
  CHANNEL_ROUTE_CONDITION_REQUIRED: '请填写至少一项匹配条件。',
  CHANNEL_MODEL_REQUIRED: '请为智能体设置默认网关模型。',
  CHANNEL_CREDENTIAL_UNAVAILABLE: '智能体必须使用工作空间可访问的网关凭据。',
  CHANNEL_OWNER_EXECUTION_REVOKED: '渠道创建者已失去工作空间执行权限。',
  CHANNEL_AGENT_OR_CREDENTIAL_UNAVAILABLE: '智能体或工作空间网关凭据不可用。',
  CHANNEL_OR_ACCESS_CHANGED: '渠道配置或授权已变更。',
  WORKER_OR_PLATFORM_UNAVAILABLE: '无法连接 Worker 或平台拒绝了凭据。可检查配置后重试。',
  BOT_MENTION_REQUIRED: '群聊消息未提及机器人。',
  AGENT_TURN_FAILED: '智能体没有完成本次回复。',
  PLATFORM_DELIVERY_FAILED: '智能体已生成回复，平台投递失败。',
  DELIVERY_INTERRUPTED: '处理期间服务中断。',
}
const eventStatuses = { delivered: '已送达', failed: '失败', ignored: '已忽略', processing: '处理中' }
const errorText = (error: unknown) => errors[extractErrorCode(error) ?? ''] ?? formatApiErrorMessage(error, '渠道请求失败，请重试。')
const timestamp = (value?: string | null) => value ? new Date(value).toLocaleString() : '—'

function ChannelStatus({ row }: { row: ChannelPublic }) {
  const failed = row.enabled && row.sync_status === 'failed'
  const Icon = failed ? CircleAlert : row.enabled ? CircleCheck : CirclePause
  return <Badge variant={failed ? 'destructive' : 'secondary'}><Icon aria-hidden='true' />
    {failed ? '异常' : row.enabled ? '运行中' : '已停用'}</Badge>
}

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  return <div className='flex flex-wrap items-center gap-2 text-sm'>
    <span className='text-muted-foreground'>共 {total} 项 · 第 {page} 页</span>
    <Button disabled={page <= 1} onClick={() => onPage(page - 1)} variant='outline' size='sm'>上一页</Button>
    <Button disabled={page * 20 >= total} onClick={() => onPage(page + 1)} variant='outline' size='sm'>下一页</Button>
  </div>
}

export function ChannelsPage({ workspaceId, filters, setFilters }: {
  workspaceId: string; filters: ChannelFilters; setFilters: (next: ChannelFilters) => void
}) {
  const actor = useAuthStore((state) => state.user?.id)
  const tenant = useAuthStore((state) => state.tenantId)
  const queryClient = useQueryClient()
  const key = synapseQueryKey(actor, tenant, workspaceId, 'agentscope', 'channels')
  const api = channelApi(workspaceId)
  const list = useQuery({ queryKey: [...key, 'list', filters], queryFn: () => api.list(filters) })
  const agents = useQuery({ queryKey: [...key, 'agents'], queryFn: () => listAgents({ workspaceId, scope: 'workspace' }), enabled: list.isSuccess })
  const allowedAgents = (agents.data?.items ?? []).filter((agent) => agent.scope === 'workspace' && Boolean(agent.default_model))
  const [dialog, setDialog] = useState<Extract<ChannelAction, { kind: 'create' }> | { kind: 'edit'; row: ChannelPublic }>()
  const [remove, setRemove] = useState<ChannelPublic>()
  const [panel, setPanel] = useState<{ kind: 'routes' | 'events'; row: ChannelPublic }>()
  const [notice, setNotice] = useState('')
  const save = useMutation({
    mutationFn: async ({ action, data }: { action: ChannelAction; data?: ChannelCreate }) => {
      switch (action.kind) {
        case 'create': return api.create(data!)
        case 'edit': {
          const { platform: _platform, ...request } = data!
          return api.update(action.row.id, request)
        }
        case 'toggle': return api.update(action.row.id, { enabled: !action.row.enabled })
        case 'sync': return api.sync(action.row.id)
        case 'remove': return api.remove(action.row.id)
      }
    },
    onSuccess: async (result, { action }) => {
      setNotice(action.kind === 'sync' ? result?.sync_status === 'failed' ? errors.WORKER_OR_PLATFORM_UNAVAILABLE : 'Worker 连通性检查通过' : '渠道变更已保存')
      if (action.kind === 'create' || action.kind === 'edit') setDialog(undefined)
      if (action.kind === 'remove') setRemove(undefined)
      await queryClient.invalidateQueries({ queryKey: key })
    },
  })
  const canConfigure = list.data?.can_configure ?? false
  const canExecute = list.data?.can_execute ?? false
  const readonly = canConfigure ? undefined : '需要工作空间配置权限'
  const busyRow = save.isPending && save.variables?.action.kind !== 'create' ? save.variables?.action.row.id : undefined
  const rowFailure = save.isError && !dialog && !remove ? save.error : null

  return <main className='mx-auto grid w-full max-w-6xl gap-5 p-4 md:p-6'>
    <AgentPagesNav workspaceId={workspaceId} />
    <header className='flex flex-wrap items-start justify-between gap-3'>
      <div><h1 className='text-2xl font-semibold'>外部渠道</h1><p className='text-muted-foreground mt-1 text-sm'>在此工作空间连接消息平台、指定智能体和查看投递结果。</p></div>
      <Button disabled={!canConfigure || !allowedAgents.length || save.isPending} title={readonly} onClick={() => { save.reset(); setDialog({ kind: 'create' }) }}>
        <Plus aria-hidden='true' /> 新建渠道</Button>
    </header>
    {list.isSuccess && !canConfigure && <p className='text-muted-foreground rounded-md border p-3 text-sm'>当前仅可查看渠道配置、路由规则和事件日志。渠道变更需要配置权限。</p>}
    {list.isSuccess && canConfigure && agents.isSuccess && !allowedAgents.length && <p className='text-muted-foreground text-sm'>请先配置至少一个具有默认网关模型的工作空间智能体。</p>}
    {agents.isError && <p role='alert' className='text-destructive text-sm'>无法读取智能体。 <Button variant='outline' size='sm' onClick={() => void agents.refetch()}>重试</Button></p>}
    <div className='flex flex-wrap gap-3'>
      <SelectField label='平台筛选' value={filters.platform ?? ''} onChange={(value) => setFilters({ ...filters, platform: (value || undefined) as ChannelFilters['platform'], page: undefined })}>
        <option value=''>全部平台</option>{Object.entries(platformNames).map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
      </SelectField>
      <SelectField label='状态筛选' value={filters.status ?? ''} onChange={(value) => setFilters({ ...filters, status: (value || undefined) as ChannelFilters['status'], page: undefined })}>
        <option value=''>全部状态</option><option value='enabled'>运行中</option><option value='disabled'>已停用</option><option value='failed'>异常</option>
      </SelectField>
    </div>
    <div className='text-muted-foreground text-sm' aria-live='polite'>{save.isPending ? '正在保存渠道变更…' : notice}</div>
    {rowFailure && <p role='alert' className='text-destructive text-sm'>{errorText(rowFailure)}</p>}
    {list.isPending && <p role='status' className='text-muted-foreground'>正在加载渠道…</p>}
    {list.isError && <p role='alert' className='text-destructive text-sm'>{errorText(list.error)} <Button variant='outline' size='sm' onClick={() => void list.refetch()}>重试</Button></p>}
    {list.isSuccess && list.data.items.length === 0 && <p className='text-muted-foreground rounded-lg border border-dashed p-6 text-sm'>此筛选范围内没有外部渠道。</p>}
    {list.data?.items.map((row) => <article key={row.id} aria-label={row.name} aria-busy={busyRow === row.id}
      className='grid gap-3 rounded-xl border bg-card p-4 md:grid-cols-[1fr_1fr]'>
      <div className='min-w-0 space-y-2'>
        <div className='flex flex-wrap items-center gap-2'><h2 className='max-w-full font-medium break-words'>{row.name}</h2><Badge variant='outline'>{platformNames[row.platform]}</Badge><ChannelStatus row={row} /></div>
        <p className='text-muted-foreground text-sm'>默认智能体 · {row.default_agent_name ?? '已不可用'}</p>
        <p className='text-muted-foreground text-sm'>凭据 · 已配置 {row.configured_fields.length} 项　◆◆◆◆</p>
      </div>
      <div className='space-y-2 text-sm'>
        <p className='flex items-center gap-2'><Activity className='size-4' aria-hidden='true' /> Worker {row.sync_status === 'healthy' ? '健康' : row.sync_status === 'failed' ? '检查失败' : '待检查'} · {timestamp(row.synced_at)}</p>
        {row.last_error && <p className='text-destructive'>{errors[row.last_error] ?? row.last_error}</p>}
        <p className='text-muted-foreground'>近 24 小时入站 {row.inbound_count} · 出站 {row.outbound_count} · 最近 {timestamp(row.last_activity_at)}</p>
      </div>
      <div className='flex flex-wrap gap-2 md:col-span-2'>
        {busyRow === row.id && <Loader2 className='my-auto size-4 animate-spin' aria-label='正在更新此渠道' />}
        <Button size='sm' variant='outline' title={readonly} disabled={!canConfigure || (!row.enabled && !canExecute) || save.isPending}
          onClick={() => save.mutate({ action: { kind: 'toggle', row } })}>{row.enabled ? '停用' : '启用'}</Button>
        <Button size='sm' variant='outline' disabled={!canConfigure || save.isPending} title={readonly} onClick={() => { save.reset(); setDialog({ kind: 'edit', row }) }}>编辑</Button>
        <Button size='sm' variant='outline' title={canExecute ? undefined : '需要工作空间执行权限'} disabled={!canExecute || save.isPending}
          onClick={() => save.mutate({ action: { kind: 'sync', row } })}>连通性检查</Button>
        <Button size='sm' variant='outline' onClick={() => setPanel({ kind: 'routes', row })}>路由规则</Button>
        <Button size='sm' variant='outline' onClick={() => setPanel({ kind: 'events', row })}>事件日志</Button>
        <Button size='sm' variant='ghost' disabled={!canConfigure || save.isPending} title={readonly} onClick={() => { save.reset(); setRemove(row) }}>删除</Button>
      </div>
    </article>)}
    {list.data && <Pager page={filters.page ?? 1} total={list.data.total} onPage={(page) => setFilters({ ...filters, page })} />}
    {dialog && <ChannelDialog agents={allowedAgents} row={dialog.kind === 'edit' ? dialog.row : undefined} busy={save.isPending}
      error={save.isError ? errorText(save.error) : undefined} onClose={() => { save.reset(); setDialog(undefined) }} onSave={(data) => save.mutate({ action: dialog, data })} />}
    <AlertDialog open={Boolean(remove)} onOpenChange={(open) => { if (!open && !save.isPending) setRemove(undefined) }}>
      <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>删除外部渠道？</AlertDialogTitle>
        <AlertDialogDescription>{remove?.name} 的回调地址将失效，关联路由和事件日志同时移除。历史会话仍由会话所有者保管。</AlertDialogDescription></AlertDialogHeader>
        {save.isError && <p role='alert' className='text-destructive text-sm'>{errorText(save.error)}</p>}
        <AlertDialogFooter><AlertDialogCancel disabled={save.isPending}>取消</AlertDialogCancel>
          <Button variant='destructive' disabled={!remove || save.isPending} onClick={() => { if (remove) save.mutate({ action: { kind: 'remove', row: remove } }) }}>
            {save.isPending ? '删除中…' : '确认删除'}</Button></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    {panel && <Sheet key={panel.row.id + panel.kind} open onOpenChange={(open) => { if (!open) setPanel(undefined) }}>
      <SheetContent className='w-full gap-0 overflow-auto pb-5 sm:max-w-xl'>
        <SheetHeader><SheetTitle>{panel.kind === 'routes' ? '路由规则' : '事件日志'}</SheetTitle><SheetDescription>{panel.row.name} · {platformNames[panel.row.platform]}</SheetDescription></SheetHeader>
        <div className='px-4'>
          {panel.kind === 'routes' ? <RoutesPanel row={panel.row} api={api} queryKey={key} agents={allowedAgents} canConfigure={canConfigure} /> :
            <EventsPanel row={panel.row} api={api} queryKey={key} workspaceId={workspaceId} agents={allowedAgents} canExecute={canExecute} />}
        </div>
      </SheetContent>
    </Sheet>}
  </main>
}

function RoutesPanel({ row, api, queryKey, agents, canConfigure }: {
  row: ChannelPublic; api: ChannelApi; queryKey: QueryKey; agents: AgentPublic[]; canConfigure: boolean
}) {
  const client = useQueryClient()
  const routes = useQuery({ queryKey: [...queryKey, row.id, 'routes'], queryFn: () => api.routes(row.id) })
  const [edit, setEdit] = useState<RoutePublic | 'create'>()
  const mutation = useMutation({
    mutationFn: async ({ body, existing }: { body?: RouteInput; existing?: RoutePublic }) => body
      ? existing ? api.updateRoute(row.id, existing.id, body) : api.createRoute(row.id, body)
      : api.removeRoute(row.id, existing!.id),
    onSuccess: async () => { setEdit(undefined); await client.invalidateQueries({ queryKey }) },
  })
  return <div className='grid gap-4'>
    <p className='text-muted-foreground text-sm'>优先级数字越小越先匹配。同一规则的条件需全部满足。没有匹配时使用默认智能体 {row.default_agent_name ?? '—'}。</p>
    <WebhookAddress channel={row} />
    {routes.isPending && <p role='status'>正在加载规则…</p>}
    {routes.isError && <p role='alert' className='text-destructive'>{errorText(routes.error)}</p>}
    {routes.data?.items.length === 0 && <p className='text-muted-foreground text-sm'>暂无规则。</p>}
    {routes.data?.items.map((rule) => <div key={rule.id} className='grid gap-2 rounded-md border p-3 text-sm'>
      <div className='flex flex-wrap items-center gap-2'><Badge variant='outline'>优先级 {rule.priority}</Badge>
        <span>{agents.find((agent) => agent.id === rule.agent_id)?.name ?? rule.agent_id}</span><span className='text-muted-foreground'>{rule.enabled ? '已启用' : '已停用'}</span></div>
      <p className='text-muted-foreground break-words'>{[rule.external_chat_id && '聊天 ' + rule.external_chat_id, rule.external_sender_id && '发送者 ' + rule.external_sender_id,
        rule.external_guild_id && '服务器 ' + rule.external_guild_id, rule.keyword_prefix && '前缀 ' + rule.keyword_prefix].filter(Boolean).join(' · ')}</p>
      <div className='flex gap-2'>
        <Button variant='outline' size='sm' disabled={!canConfigure || mutation.isPending} title={canConfigure ? undefined : '需要工作空间配置权限'}
          onClick={() => { mutation.reset(); setEdit(rule) }}>编辑规则</Button>
        <Button variant='ghost' size='sm' disabled={!canConfigure || mutation.isPending} title={canConfigure ? undefined : '需要工作空间配置权限'}
          onClick={() => mutation.mutate({ existing: rule })}>删除规则</Button>
      </div>
    </div>)}
    {edit ? <RouteForm key={edit === 'create' ? 'new' : edit.id} row={edit === 'create' ? undefined : edit} agents={agents} busy={mutation.isPending}
      error={mutation.isError ? errorText(mutation.error) : undefined} onClose={() => setEdit(undefined)}
      onSave={(body) => mutation.mutate({ body, existing: edit === 'create' ? undefined : edit })} /> :
      <Button variant='outline' disabled={!canConfigure || mutation.isPending} title={canConfigure ? undefined : '需要工作空间配置权限'} onClick={() => { mutation.reset(); setEdit('create') }}>添加规则</Button>}
    {!edit && mutation.isError && <p role='alert' className='text-destructive text-sm'>{errorText(mutation.error)}</p>}
  </div>
}

function EventsPanel({ row, api, queryKey, workspaceId, agents, canExecute }: {
  row: ChannelPublic; api: ChannelApi; queryKey: QueryKey; workspaceId: string; agents: AgentPublic[]; canExecute: boolean
}) {
  const [page, setPage] = useState(1)
  const [simulate, setSimulate] = useState(false)
  const events = useQuery({ queryKey: [...queryKey, row.id, 'events', page], queryFn: () => api.events(row.id, page) })
  const rules = useQuery({ queryKey: [...queryKey, row.id, 'routes'], queryFn: () => api.routes(row.id) })
  const agentName = (id: string) => agents.find((agent) => agent.id === id)?.name ?? id
  return <div className='grid gap-3'>
    <div className='flex flex-wrap gap-2'><Button variant='outline' size='sm' disabled={events.isFetching} onClick={() => void events.refetch()}>刷新日志</Button>
      <Button variant='outline' size='sm' disabled={!canExecute} title={canExecute ? undefined : '需要工作空间执行权限'} onClick={() => setSimulate((value) => !value)}>模拟入站测试</Button></div>
    {simulate && <Simulation row={row} api={api} agentName={agentName} />}
    {events.isPending && <p role='status'>正在加载事件…</p>}
    {events.isError && <p role='alert' className='text-destructive'>{errorText(events.error)}</p>}
    {events.data?.items.length === 0 && <p className='text-muted-foreground text-sm'>暂无入站或出站事件。</p>}
    {events.data?.items.map((event) => {
      const rule = rules.data?.items.find((item) => item.id === event.route_id)
      return <article key={event.id} className='grid gap-2 rounded-md border p-3 text-sm'>
        <div className='flex flex-wrap items-center gap-2'><span className='font-medium'>{event.direction === 'inbound' ? '入站' : '出站'}</span>
          <Badge variant={event.status === 'failed' ? 'destructive' : 'secondary'}>{eventStatuses[event.status]}</Badge>
          <time className='text-muted-foreground' dateTime={event.created_at}>{timestamp(event.created_at)}</time></div>
        <p className='break-words'>消息 {event.external_message_id} · 聊天 {event.external_chat_id} · 发送者 {event.external_sender_id}</p>
        <p className='break-words'>{event.route_id ? (rule ? '命中规则 · 优先级 ' + rule.priority : '规则 ' + event.route_id) : '默认路由'} · {event.agent_id ? agentName(event.agent_id) : '—'}</p>
        {event.error_summary && <p className='text-destructive'>{errors[event.error_summary] ?? event.error_summary}</p>}
        {event.session_id && (event.can_open_session ? <Link to='/w/$workspaceId/chat' params={{ workspaceId }} search={{ sessionId: event.session_id }}
          className='text-primary underline'>打开会话</Link> : <span className='text-muted-foreground'>会话记录仅对会话所有者开放</span>)}
      </article>
    })}
    {events.data && <Pager page={page} total={events.data.total} onPage={setPage} />}
  </div>
}

function Simulation({ row, api, agentName }: { row: ChannelPublic; api: ChannelApi; agentName: (id: string) => string }) {
  const mutation = useMutation({ mutationFn: (form: FormData) => api.simulate(row.id, {
    chat_id: String(form.get('chat')), sender_id: String(form.get('sender')), text: String(form.get('text')),
    guild_id: String(form.get('guild') || '') || null, group: form.has('group'), mentioned: form.has('mentioned'),
  }) })
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); mutation.mutate(new FormData(event.currentTarget)) }
  const result: SimulationResult | undefined = mutation.data
  return <form onSubmit={submit} className='grid gap-2 rounded-md border p-3'>
    <p className='text-muted-foreground text-sm'>模拟只评估匹配条件，不会调用智能体或向平台发消息。</p>
    {([['模拟聊天 ID', 'chat'], ['模拟发送者 ID', 'sender'], ['模拟服务器 ID', 'guild'], ['模拟消息', 'text']] as const).map(([label, name]) =>
      <FieldRow label={label} key={name}>{(id) => <Input id={id} name={name} required={name !== 'guild'} maxLength={name === 'text' ? 8000 : 200} />}</FieldRow>)}
    <label className='text-sm'><input name='group' type='checkbox' /> 群聊</label>
    <label className='text-sm'><input name='mentioned' type='checkbox' /> 已提及机器人</label>
    <Button type='submit' variant='outline' disabled={mutation.isPending}>检查匹配结果</Button>
    {mutation.isError && <p role='alert' className='text-destructive text-sm'>{errorText(mutation.error)}</p>}
    {result && <p className='text-sm' aria-live='polite'>{result.status === 'ignored' ? '模拟事件会被忽略。' : (result.route_id ? '命中规则' : '使用默认路由') + ' · ' + agentName(result.agent_id ?? '')}</p>}
  </form>
}
