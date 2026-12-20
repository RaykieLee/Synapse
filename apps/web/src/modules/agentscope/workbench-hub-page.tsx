import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowRight,
  BookOpen,
  Bot,
  CalendarClock,
  History,
  KeyRound,
  MessageSquare,
  Plug,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { synapseQueryKey } from '@/lib/query-keys'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import workbenchHero from '@/assets/brand/workbench-hero.webp'
import { AgentPagesNav } from './agent-pages-nav'
import { listAgents } from './api/agents'
import { listCredentials } from './api/credentials'
import { nativeKnowledge } from './api/native-knowledge'
import { useKnowledgeKey } from './native-knowledge-page'
import { listManagedResources } from './api/resources'
import { listSchedules } from './api/schedules'
import { listSessions } from './api/sessions'
import { computeAgentScopePermissions } from './permissions'
import {
  MissingReadPermissionCard,
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from './shared-badges'

export function WorkbenchHubPage({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspace = useActiveWorkspace()

  const perms = computeAgentScopePermissions({
    permissions,
    isSuperuser: Boolean(user?.is_superuser),
    workspace: activeWorkspace,
  })

  const agentsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'agents',
    ),
    queryFn: () => listAgents({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const credentialsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'credentials',
    ),
    queryFn: () => listCredentials({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const sessionsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'sessions',
      { page: 1, pageSize: 5 },
    ),
    queryFn: () => listSessions({ workspaceId, page: 1, pageSize: 5 }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const mcpQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'resources',
      'mcp',
      {},
    ),
    queryFn: () => listManagedResources({ workspaceId, kind: 'mcp' }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const skillsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'resources',
      'skill',
      {},
    ),
    queryFn: () => listManagedResources({ workspaceId, kind: 'skill' }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const schedulesQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'schedules',
      {},
    ),
    queryFn: () => listSchedules({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const knowledgeKey = useKnowledgeKey(workspaceId)
  const knowledgeBasesQuery = useQuery({
    queryKey: [...knowledgeKey, 'summary'],
    queryFn: async () => {
      const [all, shared] = await Promise.all([
        nativeKnowledge.list(workspaceId, undefined, 1, 1),
        nativeKnowledge.list(workspaceId, 'workspace', 1, 1),
      ])
      return { total: all.total, shared: shared.total }
    },
    enabled: Boolean(workspaceId && perms.canRead),
  })

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
        <AgentPagesNav workspaceId={workspaceId} />
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const agents = agentsQuery.data?.items ?? []
  const credentials = credentialsQuery.data?.items ?? []
  const recentSessions = sessionsQuery.data?.items ?? []
  const mcpItems = mcpQuery.data?.items ?? []
  const skillItems = skillsQuery.data?.items ?? []
  const scheduleItems = schedulesQuery.data?.items ?? []
  const revokedSchedulesCount = scheduleItems.filter(
    (s) => s.status === 'paused_revoked',
  ).length
  const activeSchedulesCount = scheduleItems.filter(
    (s) => s.status === 'active',
  ).length
  const knowledgeCount = knowledgeBasesQuery.data?.total ?? 0
  const sharedAgentsCount = agents.filter((a) => a.scope === 'workspace').length
  const sharedCredsCount = credentials.filter((c) => c.scope === 'workspace').length
  const sharedKbsCount = knowledgeBasesQuery.data?.shared ?? 0

  const statTiles = [
    {
      to: '/w/$workspaceId/agent-library' as const,
      icon: Bot,
      iconClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
      label: '可用智能体',
      value: agents.length,
      detail: `共享 ${sharedAgentsCount} · 私有 ${agents.length - sharedAgentsCount}`,
      action: '管理智能体',
    },
    {
      to: '/w/$workspaceId/credential' as const,
      icon: KeyRound,
      iconClass: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
      label: '模型网关凭据',
      value: credentials.length,
      detail: `共享 ${sharedCredsCount} · 私有 ${credentials.length - sharedCredsCount}`,
      action: '查看模型与凭据',
    },
    {
      to: '/w/$workspaceId/sessions' as const,
      icon: History,
      iconClass: 'bg-violet-500/10 text-violet-600 dark:text-violet-400',
      label: '我的个人会话',
      value: sessionsQuery.data?.total ?? 0,
      detail: '仅当前账号在本工作空间可见',
      action: '全部个人会话',
    },
    {
      to: '/w/$workspaceId/knowledge' as const,
      icon: BookOpen,
      iconClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
      label: '向量知识库',
      value: knowledgeBasesQuery.isError ? '—' : knowledgeCount,
      detail: `共享 ${sharedKbsCount} · 私有 ${Math.max(0, knowledgeCount - sharedKbsCount)}`,
      action: '管理知识库',
    },
    {
      to: '/w/$workspaceId/mcp' as const,
      icon: Plug,
      iconClass: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
      label: 'MCP 服务与风控',
      value: mcpItems.length,
      detail: '受 SSRF 与白名单保护的接入服务',
      action: '管理 MCP',
    },
    {
      to: '/w/$workspaceId/skills' as const,
      icon: Sparkles,
      iconClass: 'bg-pink-500/10 text-pink-600 dark:text-pink-400',
      label: '可复用技能',
      value: skillItems.length,
      detail: '支持工作空间共享与个人私有指令',
      action: '管理技能',
    },
    {
      to: '/w/$workspaceId/schedule' as const,
      icon: CalendarClock,
      iconClass: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
      label: '个人定时任务',
      value: scheduleItems.length,
      detail: `已启用 ${activeSchedulesCount}${revokedSchedulesCount > 0 ? ` · 停用 ${revokedSchedulesCount}` : ''}`,
      action: '管理定时任务',
    },
  ]

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='relative overflow-hidden rounded-xl border bg-card'>
        <img
          src={workbenchHero}
          alt=''
          aria-hidden='true'
          className='pointer-events-none hidden h-full w-auto max-w-[52%] object-cover object-right opacity-90 sm:block dark:opacity-15 sm:absolute sm:inset-y-0 sm:right-0'
        />
        <div className='relative z-10 flex flex-col gap-4 p-5 sm:max-w-[60%] sm:p-6'>
          <div className='min-w-0 space-y-1.5'>
            <div className='flex flex-wrap items-center gap-2'>
              <h1 className='text-2xl font-semibold tracking-tight'>
                数字员工工作台
              </h1>
              <Badge variant={perms.isWorkspaceWritable ? 'secondary' : 'outline'}>
                {perms.isArchived
                  ? '已归档 · 只读'
                  : perms.isViewer
                    ? '访客 · 只读'
                    : '工作空间活跃'}
              </Badge>
            </div>
            <p className='text-sm text-muted-foreground'>
              查看当前工作空间的数字员工共享资产、Model Gateway 凭据就绪度与最近个人会话入口。
            </p>
          </div>

          <div>
            <Button asChild className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'>
              <Link to='/w/$workspaceId/chat' params={{ workspaceId }}>
                <MessageSquare className='size-4' aria-hidden='true' />
                <span>进入智能体对话</span>
              </Link>
            </Button>
          </div>
        </div>
      </div>

      <WorkspaceReadOnlyBanner
        reason={perms.configReadOnlyReason || perms.chatReadOnlyReason}
      />

      {revokedSchedulesCount > 0 && (
        <Alert variant='destructive' role='alert'>
          <ShieldAlert className='size-4' aria-hidden='true' />
          <AlertTitle>定时任务撤权停用提醒</AlertTitle>
          <AlertDescription className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
            <span>
              当前有 {revokedSchedulesCount} 个个人定时任务因权限撤销、空间归档或绑定资源失效被自动停用（paused_revoked），恢复后需手动重新启用。
            </span>
            <Button variant='outline' size='sm' asChild className='min-h-11 shrink-0 sm:min-h-8'>
              <Link to='/w/$workspaceId/schedule' params={{ workspaceId }}>
                前往核对
              </Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-4'>
        {statTiles.map((tile) => {
          const Icon = tile.icon
          return (
            <Link
              key={tile.to}
              to={tile.to}
              params={{ workspaceId }}
              className='group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring'
            >
              <Card className='flex h-full flex-col justify-between gap-4 p-4 transition-colors hover:border-foreground/25 hover:bg-muted/30'>
                <div className='flex items-start justify-between gap-3'>
                  <div className='space-y-1'>
                    <p className='text-xs font-medium text-muted-foreground'>
                      {tile.label}
                    </p>
                    <p className='text-2xl font-semibold tracking-tight tabular-nums'>
                      {tile.value}
                    </p>
                  </div>
                  <div
                    className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${tile.iconClass}`}
                  >
                    <Icon className='size-4' aria-hidden='true' />
                  </div>
                </div>
                <div className='flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 text-xs text-muted-foreground'>
                  <span className='truncate'>{tile.detail}</span>
                  <span className='inline-flex shrink-0 items-center gap-0.5 font-medium text-foreground/80 group-hover:text-foreground'>
                    <span className='sr-only'>{tile.action}</span>
                    <ArrowRight
                      className='size-3.5 transition-transform group-hover:translate-x-0.5'
                      aria-hidden='true'
                    />
                  </span>
                </div>
              </Card>
            </Link>
          )
        })}

        <Link
          to='/w/$workspaceId/chat'
          params={{ workspaceId }}
          className='group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring'
        >
          <Card className='border-primary/25 bg-primary/[0.03] hover:border-primary/50 hover:bg-primary/[0.06] flex h-full flex-col justify-between gap-4 p-4 transition-colors'>
            <div className='flex items-start justify-between gap-3'>
              <div className='space-y-1'>
                <p className='text-xs font-medium text-primary'>快速开始</p>
                <p className='text-lg font-semibold tracking-tight'>
                  智能体对话
                </p>
              </div>
              <div className='bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg'>
                <MessageSquare className='size-4' aria-hidden='true' />
              </div>
            </div>
            <div className='flex items-center justify-between gap-2 border-t border-primary/15 pt-2.5 text-xs text-muted-foreground'>
              <span className='truncate'>原生 SSE 流式会话与工具调用</span>
              <ArrowRight
                className='text-primary size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5'
                aria-hidden='true'
              />
            </div>
          </Card>
        </Link>
      </div>

      <Card>
        <CardHeader className='flex flex-row items-center justify-between gap-3 pb-3'>
          <div className='space-y-1'>
            <CardTitle className='text-base'>最近个人会话</CardTitle>
            <CardDescription>
              点击任意会话即可直接恢复并连接原生 SSE 对话流。
            </CardDescription>
          </div>
          {recentSessions.length > 0 && (
            <Button variant='ghost' size='sm' asChild className='shrink-0 gap-1'>
              <Link to='/w/$workspaceId/sessions' params={{ workspaceId }}>
                <span>查看全部</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          )}
        </CardHeader>
        <CardContent className='pt-0'>
          {recentSessions.length === 0 ? (
            <div className='flex flex-col items-start gap-2 rounded-lg border border-dashed p-5 text-sm text-muted-foreground'>
              <p>暂无个人会话记录，前往「智能体对话」发起第一轮沟通。</p>
            </div>
          ) : (
            <div className='divide-y divide-border/70 rounded-lg border'>
              {recentSessions.map((session) => (
                <div
                  key={session.id}
                  className='flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/35 sm:flex-row sm:items-center sm:justify-between'
                >
                  <div className='min-w-0 space-y-1'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='truncate text-sm font-medium'>
                        {session.name}
                      </span>
                      <ScopeBadge scope='personal' />
                    </div>
                    <p className='truncate text-xs text-muted-foreground'>
                      {session.agent_name || '已移除智能体'}
                      {session.model ? ` · ${session.model}` : ''}
                    </p>
                  </div>
                  <Button
                    variant='outline'
                    size='sm'
                    asChild
                    className='min-h-11 shrink-0 sm:min-h-8'
                  >
                    <Link
                      to='/w/$workspaceId/chat'
                      params={{ workspaceId }}
                      search={{ sessionId: session.id }}
                    >
                      打开对话
                    </Link>
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
