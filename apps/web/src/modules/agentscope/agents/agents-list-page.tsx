import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowRight,
  MessageSquare,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import agentsHero from '@/assets/brand/agents-hero.webp'
import emptyAgents from '@/assets/empty/empty-agents.webp'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { deleteAgent, listAgents, type AgentPublic } from '../api/agents'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import {
  computeAgentScopePermissions,
  type ResourceScope,
} from '../permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  WorkspaceReadOnlyBanner,
} from '../shared-badges'
import { DigitalEmployeeAvatar } from './components/digital-employee-avatar'

type ScopeFilter = 'all' | ResourceScope

interface AgentStatusMeta {
  kind: 'ready' | 'warning' | 'idle'
  label: string
  dotClass: string
  textClass: string
}

function resolveAgentStatus(agent: AgentPublic): AgentStatusMeta {
  if (agent.status && agent.status !== 'active') {
    return {
      kind: 'idle',
      label: agent.status === 'archived' ? '已归档' : '未启用',
      dotClass: 'bg-muted-foreground/50',
      textClass: 'text-muted-foreground',
    }
  }
  if (
    agent.default_credential_id &&
    agent.default_credential_available === false
  ) {
    return {
      kind: 'warning',
      label: '凭据异常',
      dotClass: 'bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
    }
  }
  if (agent.default_model) {
    return {
      kind: 'ready',
      label: '在线就绪',
      dotClass: 'bg-emerald-500',
      textClass: 'text-emerald-700 dark:text-emerald-400',
    }
  }
  return {
    kind: 'idle',
    label: '待绑模型',
    dotClass: 'bg-muted-foreground/55',
    textClass: 'text-muted-foreground',
  }
}

function resolveAgentFooterMeta(
  agent: AgentPublic,
  currentUserId?: string,
): { text: string; title: string } {
  const ownerSummary =
    agent.scope === 'workspace'
      ? `${agent.owner_display_name || '空间成员'}${agent.owner_user_id === currentUserId ? '（我）' : ''}`
      : '个人专属'

  if (agent.default_model) {
    const routeSource = agent.default_credential_id
      ? agent.default_credential_name || '已绑凭据'
      : '网关路由'
    const label = `${routeSource} · ${agent.default_model}`
    return {
      text: label,
      title: `${label} · ${ownerSummary}`,
    }
  }

  return {
    text: `${ownerSummary} · 未预设模型`,
    title: `${ownerSummary} · 未预设默认模型（发起对话时选择）`,
  }
}

export function AgentsPage({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspace = useActiveWorkspace()
  const queryClient = useQueryClient()

  const perms = computeAgentScopePermissions({
    permissions,
    isSuperuser: Boolean(user?.is_superuser),
    workspace: activeWorkspace,
  })

  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<AgentPublic | null>(null)
  const [deleteError, setDeleteError] = useState<{
    message: string
    requestId?: string
  } | null>(null)

  const searchInputId = useId()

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

  const invalidateAgents = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'agents',
      ),
    })
  }

  const deleteMutation = useMutation({
    mutationFn: async (target: AgentPublic) => {
      const requestId = createClientRequestId()
      try {
        await deleteAgent({
          workspaceId,
          agentId: target.id,
          requestId,
        })
      } catch (err) {
        if (err && typeof err === 'object') {
          ;(err as { clientRequestId?: string }).clientRequestId = requestId
        }
        throw err
      }
    },
    onSuccess: async (_data, target) => {
      toast.success(`已删除智能体「${target.name}」`)
      setDeleteTarget(null)
      setDeleteError(null)
      await invalidateAgents()
    },
    onError: async (error: unknown) => {
      const rid = extractErrorRequestId(
        error,
        (error as { clientRequestId?: string })?.clientRequestId,
      )
      if (error instanceof ApiError && error.status === 404) {
        setDeleteTarget(null)
        toast.error('该智能体不存在或已被删除')
        await invalidateAgents()
        return
      }
      setDeleteError({
        message: formatApiErrorMessage(error, '删除智能体失败'),
        requestId: rid,
      })
    },
  })

  const allAgents = agentsQuery.data?.items ?? []
  const workspaceCount = allAgents.filter((a) => a.scope === 'workspace').length
  const personalCount = allAgents.filter((a) => a.scope === 'personal').length

  const filteredAgents = allAgents.filter((agent) => {
    if (scopeFilter !== 'all' && agent.scope !== scopeFilter) return false
    const q = searchKeyword.trim().toLowerCase()
    if (!q) return true
    return (
      agent.name.toLowerCase().includes(q) ||
      (agent.description ?? '').toLowerCase().includes(q) ||
      (agent.default_model ?? '').toLowerCase().includes(q)
    )
  })

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      {/* Header banner with count badge and hero illustration */}
      <header className='flex flex-col gap-4 md:flex-row md:items-center md:justify-between'>
        <div className='min-w-0 flex-1 space-y-1.5'>
          <div className='flex flex-wrap items-center gap-2.5'>
            <h1 className='text-2xl font-semibold tracking-tight text-foreground'>
              智能体
            </h1>
            {agentsQuery.isLoading ? (
              <Skeleton className='h-6 w-16 rounded-full' />
            ) : (
              <span className='inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums'>
                已配置 {allAgents.length}
              </span>
            )}
          </div>
          <p className='max-w-2xl text-sm leading-relaxed text-muted-foreground'>
            创建与配置工作空间共享或个人私有的智能体，点击「配置」进入 Studio
            分栏工作台。
          </p>
        </div>

        <img
          src={agentsHero}
          alt=''
          aria-hidden='true'
          width={960}
          height={640}
          decoding='async'
          className='pointer-events-none hidden h-20 w-auto shrink-0 select-none object-contain mix-blend-multiply md:block lg:h-24 dark:invert dark:mix-blend-screen dark:opacity-85'
        />
      </header>

      <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

      {/* Scope tabs, search & primary action toolbar */}
      <div className='flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'>
        <div
          className='inline-flex w-full shrink-0 flex-wrap items-center gap-1 rounded-xl border border-border/60 bg-muted/60 p-1 sm:w-fit'
          role='group'
          aria-label='按作用域筛选智能体'
        >
          {(
            [
              { key: 'all', label: `全部 (${allAgents.length})` },
              { key: 'workspace', label: `空间共享 (${workspaceCount})` },
              { key: 'personal', label: `个人私有 (${personalCount})` },
            ] as const
          ).map(({ key, label }) => {
            const active = scopeFilter === key
            return (
              <Button
                key={key}
                type='button'
                size='sm'
                variant='ghost'
                onClick={() => setScopeFilter(key)}
                aria-pressed={active}
                className={`min-h-10 flex-1 rounded-lg px-3 text-xs font-medium tabular-nums transition-all sm:min-h-8 sm:flex-none ${
                  active
                    ? 'bg-background text-foreground shadow-xs hover:bg-background'
                    : 'text-muted-foreground hover:bg-transparent hover:text-foreground'
                }`}
              >
                {label}
              </Button>
            )
          })}
        </div>

        <div className='flex w-full min-w-0 items-center gap-2 sm:gap-2.5 lg:w-auto lg:flex-1 lg:justify-end'>
          <div className='relative min-w-0 flex-1 lg:max-w-72 xl:max-w-80'>
            <Label htmlFor={searchInputId} className='sr-only'>
              搜索智能体名称或简介
            </Label>
            <Search
              className='pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground'
              aria-hidden='true'
            />
            <Input
              id={searchInputId}
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder='搜索智能体名称或简介…'
              className={`min-h-11 rounded-xl bg-background pl-9 placeholder:text-sm sm:min-h-9 ${
                searchKeyword ? 'pr-9' : 'pr-2.5'
              }`}
            />
            {searchKeyword && (
              <button
                type='button'
                onClick={() => setSearchKeyword('')}
                aria-label='清除搜索关键词'
                className='absolute top-1/2 right-2.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
              >
                <X className='size-3.5' aria-hidden='true' />
              </button>
            )}
          </div>

          {perms.canConfigure && (
            <Button
              asChild
              className='min-h-11 shrink-0 gap-1.5 rounded-xl px-4 shadow-xs sm:min-h-9'
            >
              <Link
                to='/w/$workspaceId/agent-library/new'
                params={{ workspaceId }}
              >
                <Plus className='size-4' aria-hidden='true' />
                <span>新建智能体</span>
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* Main content area: Loading / Error / Empty / Card Grid */}
      {agentsQuery.isLoading ? (
        <div
          className='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
          aria-label='正在加载智能体列表'
        >
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <Card key={idx} className='rounded-2xl border-border/80'>
              <CardContent className='flex h-full flex-col justify-between gap-4 p-5'>
                <div className='space-y-4'>
                  <div className='flex items-center gap-3.5'>
                    <Skeleton className='size-13 shrink-0 rounded-full' />
                    <div className='min-w-0 flex-1 space-y-2'>
                      <Skeleton className='h-5 w-32' />
                      <div className='flex items-center gap-2'>
                        <Skeleton className='h-4 w-16 rounded-full' />
                        <Skeleton className='h-4 w-14 rounded-md' />
                      </div>
                    </div>
                  </div>
                  <div className='space-y-2'>
                    <Skeleton className='h-3.5 w-full' />
                    <Skeleton className='h-3.5 w-4/5' />
                  </div>
                </div>
                <div className='flex items-center justify-between border-t border-border/50 pt-3'>
                  <Skeleton className='h-4 w-36' />
                  <Skeleton className='h-8 w-24 rounded-lg' />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : agentsQuery.isError ? (
        <Alert variant='destructive' role='alert' className='rounded-2xl'>
          <AlertTitle>无法加载智能体列表</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {formatApiErrorMessage(
                agentsQuery.error,
                '读取工作空间智能体列表失败。',
              )}
            </p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(agentsQuery.error)}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void agentsQuery.refetch()}
              className='min-h-11 gap-1.5 sm:min-h-8'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : filteredAgents.length === 0 ? (
        <Card className='rounded-2xl border-dashed border-border/80'>
          <CardContent className='flex flex-col items-center gap-4 px-6 py-12 text-center'>
            <img
              src={allAgents.length === 0 ? agentsHero : emptyAgents}
              alt=''
              aria-hidden='true'
              loading='lazy'
              decoding='async'
              className={
                allAgents.length === 0
                  ? 'h-32 w-auto object-contain mix-blend-multiply dark:invert dark:mix-blend-screen dark:opacity-85'
                  : 'h-28 w-auto rounded-xl border border-border/50 bg-white object-contain p-2 dark:opacity-90'
              }
            />
            <div className='max-w-md space-y-1'>
              <p className='text-sm font-medium text-foreground'>
                {allAgents.length === 0
                  ? '当前工作空间尚未配置智能体'
                  : '未找到匹配的智能体'}
              </p>
              <p className='text-xs leading-relaxed text-muted-foreground'>
                {allAgents.length === 0
                  ? perms.canConfigure
                    ? '创建一个空间共享或个人私有的智能体，即可绑定模型与能力并开始对话。'
                    : '请联系具备配置权限的管理员创建可用智能体。'
                  : '请尝试更换搜索关键词或切换作用域筛选条件。'}
              </p>
            </div>
            {allAgents.length === 0 && perms.canConfigure ? (
              <Button asChild className='min-h-11 rounded-xl sm:min-h-9'>
                <Link
                  to='/w/$workspaceId/agent-library/new'
                  params={{ workspaceId }}
                >
                  <Plus className='mr-1.5 size-4' aria-hidden='true' />
                  <span>创建第一个智能体</span>
                </Link>
              </Button>
            ) : (
              allAgents.length > 0 && (
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => {
                    setScopeFilter('all')
                    setSearchKeyword('')
                  }}
                  className='min-h-11 rounded-xl sm:min-h-9'
                >
                  清除筛选条件
                </Button>
              )
            )}
          </CardContent>
        </Card>
      ) : (
        <div className='grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'>
          {filteredAgents.map((agent) => {
            const statusMeta = resolveAgentStatus(agent)
            const footerMeta = resolveAgentFooterMeta(agent, user?.id)
            const hasCredentialWarning = Boolean(
              agent.default_credential_id &&
                agent.default_credential_available === false,
            )
            const descriptionText =
              agent.description?.trim() || agent.system_prompt?.trim()

            return (
              <article
                key={agent.id}
                className='group relative flex h-full flex-col justify-between rounded-2xl border border-border/80 bg-card p-5 shadow-2xs transition-all duration-200 hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-md'
              >
                <div className='space-y-4'>
                  {/* Card Top: Avatar + Name + Status/Scope + More menu */}
                  <div className='flex items-start justify-between gap-2'>
                    <div className='flex min-w-0 flex-1 items-center gap-3.5'>
                      <DigitalEmployeeAvatar
                        name={agent.name}
                        description={agent.description ?? undefined}
                        size='lg'
                        shape='circle'
                        status={statusMeta.kind}
                        showStatusDot={false}
                      />
                      <div className='min-w-0 flex-1 space-y-1.5'>
                        <Link
                          to='/w/$workspaceId/agent-library/$agentId'
                          params={{ workspaceId, agentId: agent.id }}
                          className='block min-w-0 truncate text-base font-semibold tracking-tight text-foreground hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
                          title={agent.name}
                        >
                          {agent.name}
                        </Link>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${statusMeta.textClass}`}
                          >
                            <span
                              className={`size-1.5 shrink-0 rounded-full ${statusMeta.dotClass}`}
                              aria-hidden='true'
                            />
                            <span>{statusMeta.label}</span>
                          </span>
                          {agent.scope === 'workspace' ? (
                            <span className='inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground'>
                              空间共享
                            </span>
                          ) : (
                            <span className='inline-flex items-center rounded-md border border-amber-200/70 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/50 dark:text-amber-300'>
                              个人私有
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon'
                          aria-label={`更多操作：${agent.name}`}
                          className='-mt-1 -mr-1.5 size-8 shrink-0 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground'
                        >
                          <MoreHorizontal className='size-4' aria-hidden='true' />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align='end' className='w-40'>
                        {perms.canExecute && (
                          <DropdownMenuItem asChild>
                            <Link
                              to='/w/$workspaceId/chat'
                              params={{ workspaceId }}
                              search={{ agentId: agent.id }}
                            >
                              <MessageSquare
                                className='size-3.5'
                                aria-hidden='true'
                              />
                              <span>开始对话</span>
                            </Link>
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem asChild>
                          <Link
                            to='/w/$workspaceId/agent-library/$agentId'
                            params={{ workspaceId, agentId: agent.id }}
                          >
                            <Settings2
                              className='size-3.5'
                              aria-hidden='true'
                            />
                            <span>
                              {agent.can_edit ? '配置智能体' : '查看配置'}
                            </span>
                          </Link>
                        </DropdownMenuItem>
                        {agent.can_delete && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant='destructive'
                              onSelect={() => {
                                setDeleteError(null)
                                setDeleteTarget(agent)
                              }}
                            >
                              <Trash2
                                className='size-3.5'
                                aria-hidden='true'
                              />
                              <span>删除智能体</span>
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  {/* Card Body: Description & optional credential warning */}
                  <div className='space-y-2'>
                    <p
                      className={`line-clamp-3 min-h-[3.75rem] text-[13px] leading-relaxed ${
                        descriptionText
                          ? 'text-muted-foreground'
                          : 'text-muted-foreground/70 italic'
                      }`}
                    >
                      {descriptionText || '暂无简介或系统提示词'}
                    </p>
                    {hasCredentialWarning && (
                      <div
                        role='status'
                        className='inline-flex items-center gap-1.5 rounded-md bg-destructive/10 px-2 py-1 text-[11px] font-medium text-destructive'
                      >
                        <AlertTriangle
                          className='size-3 shrink-0'
                          aria-hidden='true'
                        />
                        <span>关联凭据不可用，请检查配置</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Footer: Route/Model metadata + Primary CTA */}
                <div className='mt-5 flex items-center justify-between gap-3 border-t border-border/50 pt-3.5'>
                  <span
                    className='min-w-0 flex-1 truncate text-xs text-muted-foreground'
                    title={footerMeta.title}
                  >
                    {footerMeta.text}
                  </span>

                  {perms.canExecute ? (
                    <Button
                      size='sm'
                      variant='secondary'
                      asChild
                      className='min-h-10 shrink-0 gap-1 rounded-lg bg-muted/80 px-3 text-xs font-medium text-foreground shadow-none transition-colors hover:bg-primary hover:text-primary-foreground group-hover:bg-primary group-hover:text-primary-foreground sm:min-h-8'
                    >
                      <Link
                        to='/w/$workspaceId/chat'
                        params={{ workspaceId }}
                        search={{ agentId: agent.id }}
                      >
                        <span>开始对话</span>
                        <ArrowRight
                          className='size-3.5 transition-transform group-hover:translate-x-0.5'
                          aria-hidden='true'
                        />
                      </Link>
                    </Button>
                  ) : (
                    <Button
                      size='sm'
                      variant='secondary'
                      asChild
                      className='min-h-10 shrink-0 gap-1 rounded-lg bg-muted/80 px-3 text-xs font-medium text-foreground shadow-none transition-colors hover:bg-primary hover:text-primary-foreground sm:min-h-8'
                    >
                      <Link
                        to='/w/$workspaceId/agent-library/$agentId'
                        params={{ workspaceId, agentId: agent.id }}
                      >
                        <span>{agent.can_edit ? '配置' : '查看'}</span>
                        <ArrowRight className='size-3.5' aria-hidden='true' />
                      </Link>
                    </Button>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (deleteMutation.isPending) return
          if (!open) {
            setDeleteTarget(null)
            setDeleteError(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除智能体</AlertDialogTitle>
            <AlertDialogDescription>
              删除「{deleteTarget?.name}
              」后无法恢复，相关历史会话将保留但无法继续以该智能体发起新回复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <Alert variant='destructive' role='alert'>
              <AlertDescription>
                <p>{deleteError.message}</p>
                <RequestIdCopyLine requestId={deleteError.requestId} />
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (deleteTarget) deleteMutation.mutate(deleteTarget)
              }}
              className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
