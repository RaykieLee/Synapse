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
      <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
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

  return (
    <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
        <div className='space-y-1 min-w-0'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-semibold tracking-tight'>
              智能体工作台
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
            查看当前工作空间的智能体共享资产、Model Gateway 凭据就绪度与最近个人会话入口。
          </p>
        </div>

        <Button asChild className='min-h-11 shrink-0 gap-1.5'>
          <Link to='/w/$workspaceId/chat' params={{ workspaceId }}>
            <MessageSquare className='size-4' aria-hidden='true' />
            <span>进入智能体对话</span>
          </Link>
        </Button>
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
            <Button variant='outline' size='sm' asChild className='min-h-11 shrink-0'>
              <Link to='/w/$workspaceId/schedule' params={{ workspaceId }}>
                前往核对
              </Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <div className='grid gap-4 md:grid-cols-3'>
        <Card>
          <CardHeader className='pb-2'>
            <CardDescription className='flex items-center gap-1.5'>
              <Bot className='size-4' aria-hidden='true' />
              <span>可用智能体</span>
            </CardDescription>
            <CardTitle className='text-2xl'>{agents.length}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3 text-xs text-muted-foreground'>
            <p>其中空间共享 {sharedAgentsCount} 个 · 个人私有 {agents.length - sharedAgentsCount} 个</p>
            <Button variant='outline' size='sm' asChild className='min-h-11 gap-1.5'>
              <Link to='/w/$workspaceId/agent-library' params={{ workspaceId }}>
                <span>管理智能体</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardDescription className='flex items-center gap-1.5'>
              <KeyRound className='size-4' aria-hidden='true' />
              <span>模型网关凭据</span>
            </CardDescription>
            <CardTitle className='text-2xl'>{credentials.length}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3 text-xs text-muted-foreground'>
            <p>其中空间共享 {sharedCredsCount} 条 · 个人私有 {credentials.length - sharedCredsCount} 条</p>
            <Button variant='outline' size='sm' asChild className='min-h-11 gap-1.5'>
              <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
                <span>查看模型与凭据</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardDescription className='flex items-center gap-1.5'>
              <History className='size-4' aria-hidden='true' />
              <span>我的个人会话</span>
            </CardDescription>
            <CardTitle className='text-2xl'>
              {sessionsQuery.data?.total ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className='space-y-3 text-xs text-muted-foreground'>
            <p>仅当前账号在本工作空间内可见</p>
            <Button variant='outline' size='sm' asChild className='min-h-11 gap-1.5'>
              <Link to='/w/$workspaceId/sessions' params={{ workspaceId }}>
                <span>全部个人会话</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardDescription className='flex items-center gap-1.5'>
              <Plug className='size-4' aria-hidden='true' />
              <span>MCP 服务与风控</span>
            </CardDescription>
            <CardTitle className='text-2xl'>{mcpItems.length}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3 text-xs text-muted-foreground'>
            <p>已受 SSRF 与白名单保护的接入服务</p>
            <Button variant='outline' size='sm' asChild className='min-h-11 gap-1.5'>
              <Link to='/w/$workspaceId/mcp' params={{ workspaceId }}>
                <span>管理 MCP 与风控</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardDescription className='flex items-center gap-1.5'>
              <Sparkles className='size-4' aria-hidden='true' />
              <span>可复用技能</span>
            </CardDescription>
            <CardTitle className='text-2xl'>{skillItems.length}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3 text-xs text-muted-foreground'>
            <p>支持工作空间共享与个人私有指令</p>
            <Button variant='outline' size='sm' asChild className='min-h-11 gap-1.5'>
              <Link to='/w/$workspaceId/skills' params={{ workspaceId }}>
                <span>管理技能</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardDescription className='flex items-center gap-1.5'>
              <CalendarClock className='size-4' aria-hidden='true' />
              <span>个人定时任务</span>
            </CardDescription>
            <CardTitle className='text-2xl'>{scheduleItems.length}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3 text-xs text-muted-foreground'>
            <p>
              已启用 {activeSchedulesCount} 个
              {revokedSchedulesCount > 0 ? ` · 撤权停用 ${revokedSchedulesCount} 个` : ''}
            </p>
            <Button variant='outline' size='sm' asChild className='min-h-11 gap-1.5'>
              <Link to='/w/$workspaceId/schedule' params={{ workspaceId }}>
                <span>管理定时任务</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='pb-2'>
            <CardDescription className='flex items-center gap-1.5'>
              <BookOpen className='size-4' aria-hidden='true' />
                <span>向量知识库</span>
            </CardDescription>
            <CardTitle className='text-2xl'>{knowledgeBasesQuery.isError ? '—' : knowledgeCount}</CardTitle>
          </CardHeader>
          <CardContent className='space-y-3 text-xs text-muted-foreground'>
            <p>
              其中空间共享 {sharedKbsCount} 个 · 个人私有 {Math.max(0, knowledgeCount - sharedKbsCount)} 个
            </p>
            <Button variant='outline' size='sm' asChild className='min-h-11 gap-1.5'>
              <Link to='/w/$workspaceId/knowledge' params={{ workspaceId }}>
                <span>管理知识库</span>
                <ArrowRight className='size-3.5' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className='text-base'>最近个人会话</CardTitle>
          <CardDescription>
            点击任意会话即可直接恢复并连接原生 SSE 对话流。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {recentSessions.length === 0 ? (
            <p className='text-sm text-muted-foreground'>
              暂无个人会话记录，前往「智能体对话」发起第一轮沟通。
            </p>
          ) : (
            <div className='space-y-2'>
              {recentSessions.map((session) => (
                <div
                  key={session.id}
                  className='flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between'
                >
                  <div className='space-y-1 min-w-0'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='font-medium break-words'>
                        {session.name}
                      </span>
                      <ScopeBadge scope='personal' />
                    </div>
                    <p className='text-xs text-muted-foreground'>
                      {session.agent_name || '已移除智能体'}
                      {session.model ? ` · ${session.model}` : ''}
                    </p>
                  </div>
                  <Button
                    variant='outline'
                    size='sm'
                    asChild
                    className='min-h-11 shrink-0'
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
