import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  CheckCircle2,
  Loader2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Settings2,
  Trash2,
} from 'lucide-react'
import emptyChannels from '@/assets/empty/empty-channels.webp'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  Card,
  CardContent,
  CardDescription,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import { listAgents } from './api/agents'
import {
  channelApi,
  type ChannelFilters,
  type ChannelPublic,
  type RouteInput,
  type SimulationResult,
} from './api/channels'

const PLATFORM_LABELS: Record<ChannelPublic['platform'], string> = {
  feishu: '飞书',
  dingtalk: '钉钉',
  discord: 'Discord',
}

const STRATEGY_LABELS: Record<ChannelPublic['session_strategy'], string> = {
  thread: '按话题隔离',
  chat: '按群聊共享（per_chat）',
  sender: '群内按人隔离（per_chat_user）',
}

const CREDENTIAL_FIELDS: Record<ChannelPublic['platform'], { key: string; label: string }[]> = {
  feishu: [
    { key: 'app_id', label: 'App ID' },
    { key: 'app_secret', label: 'App Secret' },
    { key: 'owner_open_id', label: '本人 Open ID（私聊卡片和通知）' },
    { key: 'encrypt_key', label: 'Encrypt Key（可选）' },
    { key: 'bot_open_id', label: 'Bot Open ID（群聊提及时需要）' },
    { key: 'verification_token', label: 'Verification Token' },
  ],
  dingtalk: [
    { key: 'owner_open_id', label: '本人钉钉员工 ID（私聊通知）' },
    { key: 'client_id', label: 'Client ID / AppKey' },
    { key: 'robot_code', label: 'Robot Code' },
    { key: 'client_secret', label: 'Client Secret / AppSecret' },
  ],
  discord: [
    { key: 'owner_open_id', label: '本人 Discord 数字 ID（私聊通知）' },
    { key: 'application_id', label: 'Application ID' },
    { key: 'bot_token', label: 'Bot Token' },
    { key: 'public_key', label: 'Public Key' },
  ],
}

export function ChannelsPage({
  workspaceId,
  filters = {},
  setFilters,
}: {
  workspaceId: string
  filters?: ChannelFilters
  setFilters?: (search: ChannelFilters) => void
}) {
  const api = channelApi(workspaceId)
  const queryClient = useQueryClient()

  const [candidate,setCandidate]=useState<Record<string,string>>({})
  const [probeMessage,setProbeMessage]=useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [selectedChannel, setSelectedChannel] = useState<ChannelPublic | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  // Create form state
  const [newName, setNewName] = useState('')
  const [newPlatform, setNewPlatform] = useState<ChannelPublic['platform']>('feishu')
  const [newAgentId, setNewAgentId] = useState('')
  const [newStrategy, setNewStrategy] = useState<ChannelPublic['session_strategy']>('chat')
  const [newMentionRequired, setNewMentionRequired] = useState(true)
  const [newCreds, setNewCreds] = useState<Record<string, string>>({})

  // Route form state
  const [routeAgentId, setRouteAgentId] = useState('')
  const [routeChatId, setRouteChatId] = useState('')
  const [routeSenderId, setRouteSenderId] = useState('')
  const [routeKeyword, setRouteKeyword] = useState('')
  const [routeStrategy, setRouteStrategy] = useState<ChannelPublic['session_strategy']>('chat')
  const [routePriority, setRoutePriority] = useState(10)

  // Simulator state
  const [simChatId, setSimChatId] = useState('oc_demo_group')
  const [simSenderId, setSimSenderId] = useState('ou_alice')
  const [simText, setSimText] = useState('@助手 帮我查一下发布规范')
  const [simGroup, setSimGroup] = useState(true)
  const [simMentioned, setSimMentioned] = useState(true)
  const [simResult, setSimResult] = useState<SimulationResult | null>(null)

  const channels = useQuery({
    queryKey: ['agentscope', workspaceId, 'channels', filters],
    queryFn: () => api.list(filters),
  })

  const agents = useQuery({
    queryKey: ['agentscope', workspaceId, 'agents', 'channel-picker'],
    queryFn: () => listAgents({ workspaceId }),
  })

  const routesQuery = useQuery({
    queryKey: ['agentscope', workspaceId, 'channel-routes', selectedChannel?.id],
    queryFn: () => api.routes(selectedChannel!.id),
    enabled: Boolean(selectedChannel),
  })

  const eventsQuery = useQuery({
    queryKey: ['agentscope', workspaceId, 'channel-events', selectedChannel?.id],
    queryFn: () => api.events(selectedChannel!.id, 1),
    enabled: Boolean(selectedChannel),
  })

  const sharedAgents = (agents.data?.items ?? []).filter((a) => a.scope === 'workspace')
  const allAgents = agents.data?.items ?? []
  const items = channels.data?.items ?? []

  const agentName = (id?: string | null) =>
    allAgents.find((a) => a.id === id)?.name ?? (id ? id.slice(0, 8) : '-')

  const createMutation = useMutation({
    mutationFn: () => {
      const credentials: Record<string, string> = {}
      for (const field of CREDENTIAL_FIELDS[newPlatform]) {
        const val = (newCreds[field.key] ?? '').trim()
        if (val) credentials[field.key] = val
      }
      return api.create({
        name: newName.trim(),
        platform: newPlatform,
        credentials,
        default_agent_id: newAgentId,
        session_strategy: newStrategy,
        mention_required: newMentionRequired,
        enabled: false,
      })
    },
    onSuccess: (created) => {
      setActionError(null)
      setCreateOpen(false)
      setNewName('')
      setNewCreds({})
      void queryClient.invalidateQueries({ queryKey: ['agentscope', workspaceId, 'channels'] })
      setRouteAgentId(created.default_agent_id)
      setSelectedChannel(created)
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : '创建渠道失败'),
  })

  const connection = useMutation({
    mutationFn:async ({channel,rotate}:{channel:ChannelPublic;rotate:boolean})=>{
      if(!rotate)return api.sync(channel.id)
      return api.update(channel.id,{credentials:candidate,expected_revision:channel.revision})
    },
    onSuccess:(updated,{rotate})=>{
      setSelectedChannel(current=>current?.id===updated.id?updated:current)
      setCandidate({})
      setProbeMessage(rotate?'候选凭据已验证并保存，请重新测试当前版本。':updated.sync_status==='healthy'?'连接测试通过，不代表已收到外部消息。':'连接测试失败，请核对配置后重试。')
      void channels.refetch()
    },
    onError:()=>setProbeMessage('连接测试或更新失败，已保留原配置。请刷新并核对凭据。'),
  })

  const deleteChannelMutation = useMutation({
    mutationFn: (id: string) => api.remove(id),
    onSuccess: () => {
      setSelectedChannel(null)
      void queryClient.invalidateQueries({ queryKey: ['agentscope', workspaceId, 'channels'] })
    },
  })

  const toggleChannelMutation = useMutation({
    mutationFn: (payload: { id: string; enabled: boolean }) =>
      api.update(payload.id, { enabled: payload.enabled }),
    onSuccess: (updated) => {
      setSelectedChannel(updated)
      void queryClient.invalidateQueries({ queryKey: ['agentscope', workspaceId, 'channels'] })
    },
  })

  const createRouteMutation = useMutation({
    mutationFn: (body: RouteInput) => api.createRoute(selectedChannel!.id, body),
    onSuccess: () => {
      setActionError(null)
      setRouteChatId('')
      setRouteSenderId('')
      setRouteKeyword('')
      void queryClient.invalidateQueries({
        queryKey: ['agentscope', workspaceId, 'channel-routes', selectedChannel?.id],
      })
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : '添加路由规则失败'),
  })

  const deleteRouteMutation = useMutation({
    mutationFn: (routeId: string) => api.removeRoute(selectedChannel!.id, routeId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ['agentscope', workspaceId, 'channel-routes', selectedChannel?.id],
      })
    },
  })

  const simulateMutation = useMutation({
    mutationFn: () =>
      api.simulate(selectedChannel!.id, {
        chat_id: simChatId.trim(),
        sender_id: simSenderId.trim(),
        text: simText.trim(),
        group: simGroup,
        mentioned: simMentioned,
      }),
    onSuccess: (res) => {
      setActionError(null)
      setSimResult(res)
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : '路由模拟失败'),
  })

  const handleCreateRoute = () => {
    if (!routeAgentId) {
      setActionError('请选择路由目标智能体（仅支持工作区共享智能体）')
      return
    }
    if (!routeChatId.trim() && !routeSenderId.trim() && !routeKeyword.trim()) {
      setActionError('请至少填写一个匹配条件（群聊 ID、发送者 ID 或关键词前缀）')
      return
    }
    createRouteMutation.mutate({
      agent_id: routeAgentId,
      external_chat_id: routeChatId.trim() || null,
      external_sender_id: routeSenderId.trim() || null,
      keyword_prefix: routeKeyword.trim() || null,
      session_strategy: routeStrategy,
      priority: routePriority,
      enabled: true,
    })
  }

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-semibold tracking-tight'>外部渠道与消息路由</h1>
              <Link to='/w/$workspaceId/plugins' params={{ workspaceId }} search={{ q: undefined, page: undefined }} className='text-sm text-primary underline'>插件中心</Link>
            <Badge variant='outline' className='font-normal'>
              已接入 {items.length}
            </Badge>
          </div>
          <p className='text-sm text-muted-foreground'>
            管理飞书、钉钉、Discord 渠道，可视化编排有序路由规则与会话隔离策略。
          </p>
        </div>
        <div className='flex shrink-0 items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='min-h-11 gap-1.5 sm:min-h-9'
            onClick={() => void channels.refetch()}
            disabled={channels.isFetching}
          >
            <RefreshCw
              className={`size-3.5 ${channels.isFetching ? 'animate-spin' : ''}`}
              aria-hidden='true'
            />
            <span>刷新</span>
          </Button>
          <Button
            type='button'
            size='sm'
            className='min-h-11 gap-1.5 sm:min-h-9'
            onClick={() => {
              setActionError(null)
              if (!newAgentId && sharedAgents[0]) setNewAgentId(sharedAgents[0].id)
              setCreateOpen(true)
            }}
          >
            <Plus className='size-3.5' aria-hidden='true' />
            <span>新增渠道</span>
          </Button>
        </div>
      </div>

      {setFilters && (
        <div className='flex flex-wrap items-center gap-2'>
          <div
            className='bg-muted/60 inline-flex flex-wrap items-center gap-1 rounded-lg p-1'
            role='group'
            aria-label='按平台筛选渠道'
          >
            {(
              [
                { key: undefined, label: '全部平台' },
                { key: 'feishu', label: '飞书' },
                { key: 'dingtalk', label: '钉钉' },
                { key: 'discord', label: 'Discord' },
              ] as const
            ).map(({ key, label }) => (
              <Button
                key={label}
                type='button'
                size='sm'
                variant={filters.platform === key ? 'secondary' : 'ghost'}
                onClick={() => setFilters({ ...filters, platform: key, page: undefined })}
                className={`min-h-8 ${filters.platform === key ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
              >
                {label}
              </Button>
            ))}
          </div>
          <div
            className='bg-muted/60 inline-flex flex-wrap items-center gap-1 rounded-lg p-1'
            role='group'
            aria-label='按状态筛选渠道'
          >
            {(
              [
                { key: undefined, label: '全部状态' },
                { key: 'enabled', label: '已启用' },
                { key: 'disabled', label: '已停用' },
                { key: 'failed', label: '异常' },
              ] as const
            ).map(({ key, label }) => (
              <Button
                key={label}
                type='button'
                size='sm'
                variant={filters.status === key ? 'secondary' : 'ghost'}
                onClick={() => setFilters({ ...filters, status: key, page: undefined })}
                className={`min-h-8 ${filters.status === key ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}

      {channels.isPending ? (
        <div className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
          {[0, 1, 2].map((idx) => (
            <Card key={idx}>
              <CardContent className='space-y-2 p-4'>
                <Skeleton className='h-5 w-36' />
                <Skeleton className='h-4 w-48' />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : channels.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>无法加载外部渠道</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>读取当前工作空间的外部渠道列表失败，请稍后重试。</p>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void channels.refetch()}
              className='gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-center gap-3 p-8 text-center'>
            <img
              src={emptyChannels}
              alt=''
              aria-hidden='true'
              className='h-32 w-auto rounded-xl border border-border/50 bg-white object-contain p-2'
            />
            <p className='text-sm text-muted-foreground'>
              当前工作空间暂未配置外部 IM 渠道。点击右上角「新增渠道」开始配置路由规则。
            </p>
          </CardContent>
        </Card>
      ) : (
        <section className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
          {items.map((channel) => (
            <Card
              key={channel.id}
              className='group/row flex flex-col justify-between'
            >
              <CardHeader className='space-y-2 pb-3'>
                <div className='flex items-start justify-between gap-2'>
                  <div className='flex min-w-0 items-center gap-2.5'>
                    <div className='bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md'>
                      <Radio className='size-4' aria-hidden='true' />
                    </div>
                    <CardTitle className='truncate text-base'>
                      {channel.name}
                    </CardTitle>
                  </div>
                  <Badge variant={channel.enabled ? 'secondary' : 'outline'}>
                    {channel.enabled ? '已启用' : '已停用'}
                  </Badge>
                </div>
                <CardDescription className='space-y-1 text-xs'>
                  <p>平台：{PLATFORM_LABELS[channel.platform]}</p>
                  <p>默认智能体：{channel.default_agent_name ?? agentName(channel.default_agent_id)}</p>
                  <p>默认策略：{STRATEGY_LABELS[channel.session_strategy]}</p>
                </CardDescription>
              </CardHeader>
              <CardContent className='flex items-center justify-between border-t border-border/60 pt-3'>
                <span className='text-[11px] text-muted-foreground tabular-nums'>
                  入站 {channel.inbound_count} · 出站 {channel.outbound_count}
                </span>
                <ListRowActions>
                  <ListIconAction
                    label='配置与路由'
                    onClick={() => {
                      setActionError(null)
                      setSimResult(null)
                      setCandidate({})
                      setProbeMessage('')
                      setSelectedChannel(channel)
                      if (!routeAgentId && sharedAgents[0]) {
                        setRouteAgentId(sharedAgents[0].id)
                      }
                    }}
                  >
                    <Settings2 className='size-4' aria-hidden='true' />
                  </ListIconAction>
                </ListRowActions>
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      {/* Create Channel Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className='max-w-lg'>
          <DialogHeader>
            <DialogTitle>新增外部 IM 渠道</DialogTitle>
            <DialogDescription>
              创建后可添加有序路由规则并用内置模拟器测试命中结果。外部渠道仅允许绑定工作区共享智能体。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-3'>
            {actionError && (
              <Alert variant='destructive'>
                <AlertDescription>{actionError}</AlertDescription>
              </Alert>
            )}
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='ch-name' className='text-xs'>渠道名称</Label>
                <Input
                  id='ch-name'
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder='如 研发飞书机器人'
                />
              </div>
              <div className='space-y-1.5'>
                <Label className='text-xs'>平台</Label>
                <Select
                  value={newPlatform}
                  onValueChange={(v) => setNewPlatform(v as ChannelPublic['platform'])}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='feishu'>飞书</SelectItem>
                    <SelectItem value='dingtalk'>钉钉</SelectItem>
                    <SelectItem value='discord'>Discord</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label className='text-xs'>默认兜底智能体（工作区共享）</Label>
                <Select value={newAgentId} onValueChange={setNewAgentId}>
                  <SelectTrigger aria-label='默认智能体'>
                    <SelectValue placeholder='选择智能体' />
                  </SelectTrigger>
                  <SelectContent>
                    {sharedAgents.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {sharedAgents.length === 0 && (
                  <p className='text-[11px] text-amber-600'>
                    暂无工作区共享智能体，请先在智能体库中创建一个「工作区共享」智能体。
                  </p>
                )}
              </div>
              <div className='space-y-1.5'>
                <Label className='text-xs'>默认会话隔离策略</Label>
                <Select
                  value={newStrategy}
                  onValueChange={(v) => setNewStrategy(v as ChannelPublic['session_strategy'])}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='chat'>按群聊共享（per_chat）</SelectItem>
                    <SelectItem value='sender'>群内按人隔离（per_chat_user）</SelectItem>
                    <SelectItem value='thread'>按话题隔离（thread）</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className='space-y-2 rounded-lg border bg-muted/20 p-3'>
              <p className='text-xs font-medium'>平台凭据（加密存储）</p>
              {CREDENTIAL_FIELDS[newPlatform].map((f) => (
                <div key={f.key} className='space-y-1'>
                  <Label htmlFor={`cred-${f.key}`} className='text-xs'>{f.label}</Label>
                  <Input
                    id={`cred-${f.key}`}
                    type='password'
                    value={newCreds[f.key] ?? ''}
                    onChange={(e) =>
                      setNewCreds((prev) => ({ ...prev, [f.key]: e.target.value }))
                    }
                    placeholder={`输入 ${f.label}`}
                  />
                </div>
              ))}
            </div>

            <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
              <Label htmlFor='ch-mention' className='text-xs'>群聊内需 @机器人才响应</Label>
              <Switch
                id='ch-mention'
                checked={newMentionRequired}
                onCheckedChange={setNewMentionRequired}
              />
            </div>
          </div>
          <DialogFooter>
            <Button type='button' variant='outline' onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button
              type='button'
              disabled={createMutation.isPending || !newName.trim() || !newAgentId}
              onClick={() => createMutation.mutate()}
              className='gap-1.5'
            >
              {createMutation.isPending && <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />}
              <span>创建渠道</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Channel Configuration & Routing Sheet */}
      <Sheet
        open={Boolean(selectedChannel)}
        onOpenChange={(open) => {
          if (!open) setSelectedChannel(null)
        }}
      >
        <SheetContent className='w-full overflow-y-auto p-6 sm:max-w-2xl'>
          {selectedChannel && (
            <>
              <SheetHeader className='pb-4'>
                <SheetTitle className='flex items-center gap-2'>
                  <span>{selectedChannel.name}</span>
                  <Badge variant={selectedChannel.enabled ? 'secondary' : 'outline'}>
                    {PLATFORM_LABELS[selectedChannel.platform]}
                  </Badge>
                </SheetTitle>
                <SheetDescription className='text-xs'>
                  空间 {workspaceId} · {selectedChannel.default_agent_name} · 版本 {selectedChannel.revision}
                  {selectedChannel.transport_mode==='gateway'?<span className='block break-all'>Gateway · 租约 {selectedChannel.lease_epoch} · 最后心跳 {selectedChannel.heartbeat_at??'尚未连接'}</span>:<span className='block break-all'>Webhook · {location.origin}{selectedChannel.webhook_path}</span>}
                </SheetDescription>
              </SheetHeader>

              {actionError && (
                <Alert variant='destructive' className='mb-3'>
                  <AlertDescription>{actionError}</AlertDescription>
                </Alert>
              )}

              <Tabs defaultValue='routes' className='space-y-4'>
                <TabsList className='grid w-full grid-cols-3'>
                  <TabsTrigger value='routes' className='gap-1.5 text-xs'>
                    <Route className='size-3.5' aria-hidden='true' />
                    <span>路由规则</span>
                  </TabsTrigger>
                  <TabsTrigger value='simulate' className='gap-1.5 text-xs'>
                    <Play className='size-3.5' aria-hidden='true' />
                    <span>路由模拟</span>
                  </TabsTrigger>
                  <TabsTrigger value='settings' className='gap-1.5 text-xs'>
                    <Activity className='size-3.5' aria-hidden='true' />
                    <span>设置与事件</span>
                  </TabsTrigger>
                </TabsList>

                {/* Tab 1: Ordered Routing Rules */}
                <TabsContent value='routes' className='space-y-4'>
                  <div className='space-y-3 rounded-lg border bg-muted/20 p-3'>
                    <p className='text-xs font-semibold'>添加路由规则（按优先级从低到高匹配）</p>
                    <div className='grid gap-2.5 sm:grid-cols-2'>
                      <div className='space-y-1'>
                        <Label className='text-xs'>目标智能体</Label>
                        <Select value={routeAgentId} onValueChange={setRouteAgentId}>
                          <SelectTrigger aria-label='路由目标智能体'>
                            <SelectValue placeholder='选择工作区智能体' />
                          </SelectTrigger>
                          <SelectContent>
                            {sharedAgents.map((a) => (
                              <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className='space-y-1'>
                        <Label className='text-xs'>会话隔离策略</Label>
                        <Select
                          value={routeStrategy}
                          onValueChange={(v) => setRouteStrategy(v as ChannelPublic['session_strategy'])}
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value='chat'>按群聊共享（per_chat）</SelectItem>
                            <SelectItem value='sender'>群内按人隔离（per_chat_user）</SelectItem>
                            <SelectItem value='thread'>按话题隔离（thread）</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className='space-y-1'>
                        <Label htmlFor='rt-chat' className='text-xs'>群聊 ID（chat_id）</Label>
                        <Input
                          id='rt-chat'
                          value={routeChatId}
                          onChange={(e) => setRouteChatId(e.target.value)}
                          placeholder='如 oc_demo_group'
                        />
                      </div>
                      <div className='space-y-1'>
                        <Label htmlFor='rt-sender' className='text-xs'>发送者 ID（user_id）</Label>
                        <Input
                          id='rt-sender'
                          value={routeSenderId}
                          onChange={(e) => setRouteSenderId(e.target.value)}
                          placeholder='可选'
                        />
                      </div>
                      <div className='space-y-1'>
                        <Label htmlFor='rt-kw' className='text-xs'>关键词前缀</Label>
                        <Input
                          id='rt-kw'
                          value={routeKeyword}
                          onChange={(e) => setRouteKeyword(e.target.value)}
                          placeholder='如 /arch'
                        />
                      </div>
                      <div className='space-y-1'>
                        <Label htmlFor='rt-prio' className='text-xs'>优先级（越小越先）</Label>
                        <Input
                          id='rt-prio'
                          type='number'
                          min={0}
                          max={10000}
                          value={routePriority}
                          onChange={(e) => setRoutePriority(Number(e.target.value) || 0)}
                        />
                      </div>
                    </div>
                    <Button
                      type='button'
                      size='sm'
                      disabled={createRouteMutation.isPending}
                      onClick={handleCreateRoute}
                      className='gap-1.5'
                    >
                      <Plus className='size-3.5' aria-hidden='true' />
                      <span>添加规则</span>
                    </Button>
                  </div>

                  <div className='space-y-2'>
                    {(routesQuery.data?.items ?? []).length === 0 ? (
                      <p className='rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground'>
                        暂无自定义路由规则，所有消息将走默认智能体「{selectedChannel.default_agent_name ?? agentName(selectedChannel.default_agent_id)}」。
                      </p>
                    ) : (
                      (routesQuery.data?.items ?? []).map((rule) => (
                        <div
                          key={rule.id}
                          className='group/row flex items-center justify-between gap-3 rounded-lg border p-3 text-xs'
                        >
                          <div className='min-w-0 space-y-1'>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <Badge variant='outline' className='font-mono text-[10px]'>
                                P{rule.priority}
                              </Badge>
                              <span className='font-medium'>→ {agentName(rule.agent_id)}</span>
                              <Badge variant='secondary' className='text-[10px] font-normal'>
                                {rule.session_strategy
                                  ? STRATEGY_LABELS[rule.session_strategy]
                                  : STRATEGY_LABELS.thread}
                              </Badge>
                            </div>
                            <p className='text-muted-foreground'>
                              {[
                                rule.external_chat_id ? `chat=${rule.external_chat_id}` : null,
                                rule.external_sender_id ? `sender=${rule.external_sender_id}` : null,
                                rule.keyword_prefix ? `prefix=${rule.keyword_prefix}` : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                          <div className='w-[96px] min-w-[96px] shrink-0 pe-2 text-end'>
                            <ListRowActions>
                              <ListRowActionMenu label='路由规则操作'>
                                <DropdownMenuItem
                                  variant='destructive'
                                  onClick={() => {
                                    if (
                                      !window.confirm(
                                        '确定删除这条路由规则？删除后消息将按后续规则或默认智能体处理。'
                                      )
                                    ) {
                                      return
                                    }
                                    deleteRouteMutation.mutate(rule.id)
                                  }}
                                >
                                  <Trash2
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                  删除规则
                                </DropdownMenuItem>
                              </ListRowActionMenu>
                            </ListRowActions>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </TabsContent>

                {/* Tab 2: Live Route Simulator */}
                <TabsContent value='simulate' className='space-y-3'>
                  <div className='grid gap-3 sm:grid-cols-2'>
                    <div className='space-y-1'>
                      <Label htmlFor='sim-chat' className='text-xs'>模拟群聊 ID</Label>
                      <Input id='sim-chat' value={simChatId} onChange={(e) => setSimChatId(e.target.value)} />
                    </div>
                    <div className='space-y-1'>
                      <Label htmlFor='sim-sender' className='text-xs'>模拟发送者 ID</Label>
                      <Input id='sim-sender' value={simSenderId} onChange={(e) => setSimSenderId(e.target.value)} />
                    </div>
                  </div>
                  <div className='space-y-1'>
                    <Label htmlFor='sim-text' className='text-xs'>模拟消息文本</Label>
                    <Input id='sim-text' value={simText} onChange={(e) => setSimText(e.target.value)} />
                  </div>
                  <div className='flex flex-wrap gap-4 text-xs'>
                    <label className='flex items-center gap-2'>
                      <Switch checked={simGroup} onCheckedChange={setSimGroup} /> 群聊消息
                    </label>
                    <label className='flex items-center gap-2'>
                      <Switch checked={simMentioned} onCheckedChange={setSimMentioned} /> 已 @ 机器人
                    </label>
                  </div>
                  <Button
                    type='button'
                    size='sm'
                    disabled={simulateMutation.isPending}
                    onClick={() => simulateMutation.mutate()}
                    className='gap-1.5'
                  >
                    {simulateMutation.isPending ? (
                      <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
                    ) : (
                      <Play className='size-3.5' aria-hidden='true' />
                    )}
                    <span>执行路由模拟</span>
                  </Button>
                  {simResult && (
                    <div className='space-y-1 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs'>
                      <div className='flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300'>
                        <CheckCircle2 className='size-4' aria-hidden='true' />
                        <span>
                          匹配结果：{simResult.status === 'matched' ? '命中路由' : '已忽略（需 @ 机器人）'}
                        </span>
                      </div>
                      {simResult.status === 'matched' && (
                        <>
                          <p>目标智能体：{agentName(simResult.agent_id)}</p>
                          <p>会话策略：{simResult.session_strategy ? STRATEGY_LABELS[simResult.session_strategy] : '-'}</p>
                          <p>命中规则：{simResult.route_id ? `自定义规则 (${simResult.route_id.slice(0, 8)})` : '默认兜底规则'}</p>
                        </>
                      )}
                    </div>
                  )}
                </TabsContent>

                {/* Tab 3: Settings & Event Log */}
                <TabsContent value='settings' className='space-y-4'>
                  <div className='space-y-2 rounded-lg border p-3 text-sm break-all'>
                    <p>最近事件 {selectedChannel.last_activity_at??'暂无'} · 最近测试 {selectedChannel.synced_at??'未测试'}</p>
                    <p>已配置 {selectedChannel.configured_fields.join('、')}</p>
                    <div className='flex flex-wrap gap-2'>
                    {selectedChannel.transport_mode!=='gateway'&&<Button variant='outline' onClick={()=>void navigator.clipboard.writeText(location.origin+selectedChannel.webhook_path).then(()=>setProbeMessage('回调地址已复制'),()=>setProbeMessage('复制失败，请手动选择地址'))}>复制回调地址</Button>}
                    <Button disabled={connection.isPending||Object.values(candidate).some(Boolean)} onClick={()=>connection.mutate({channel:selectedChannel,rotate:false})}>测试当前连接</Button>
                    </div>
                    <details><summary>轮换凭据</summary>
                    <p>留空保留原值。验证通过后替换，旧凭据将停止使用。</p>
                    {CREDENTIAL_FIELDS[selectedChannel.platform].map(f=><label className='block' key={f.key}>{f.label}<Input type='password' autoComplete='new-password' value={candidate[f.key]??''} onChange={e=>{setCandidate({...candidate,[f.key]:e.target.value});setProbeMessage('')}}/></label>)}
                    <Button disabled={connection.isPending||!Object.values(candidate).some(v=>v.trim())} onClick={()=>connection.mutate({channel:selectedChannel,rotate:true})}>验证并替换凭据</Button>
                    </details>
                    <p role='status'>{connection.isPending?'正在测试，不会发送消息。':probeMessage}</p>
                  </div>
                  <div className='flex items-center justify-between rounded-lg border p-3'>
                    <div>
                      <p className='text-sm font-medium'>启用状态</p>
                      <p className='text-xs text-muted-foreground'>停用后将拒绝处理入站 Webhook 事件。</p>
                    </div>
                    <Switch
                      checked={selectedChannel.enabled}
                      onCheckedChange={(enabled) =>
                        toggleChannelMutation.mutate({ id: selectedChannel.id, enabled })
                      }
                    />
                  </div>
                  <div className='space-y-2'>
                    <p className='text-xs font-semibold'>最近事件日志</p>
                    {(eventsQuery.data?.items ?? []).length === 0 ? (
                      <p className='rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground'>
                        暂无入站或出站事件记录。
                      </p>
                    ) : (
                      (eventsQuery.data?.items ?? []).map((ev) => (
                        <div key={ev.id} className='flex items-center justify-between rounded-md border p-2 text-xs'>
                          <span>{ev.direction} · {ev.external_chat_id}</span>
                          <Badge variant='outline'>{ev.status}</Badge>
                        </div>
                      ))
                    )}
                  </div>
                  <div className='flex justify-end border-t pt-3'>
                    <ListRowActions>
                      <ListRowActionMenu label='渠道操作'>
                        <DropdownMenuItem
                          variant='destructive'
                          onClick={() => {
                            if (
                              !window.confirm(
                                `确定删除渠道「${selectedChannel.name}」？其路由规则与模拟配置将一并移除。`
                              )
                            ) {
                              return
                            }
                            deleteChannelMutation.mutate(selectedChannel.id)
                          }}
                        >
                          <Trash2 className='size-4' aria-hidden='true' />
                          删除此渠道
                        </DropdownMenuItem>
                      </ListRowActionMenu>
                    </ListRowActions>
                  </div>
                </TabsContent>
              </Tabs>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
