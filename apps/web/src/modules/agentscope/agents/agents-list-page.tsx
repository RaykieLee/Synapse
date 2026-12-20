import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import emptyAgents from '@/assets/empty/empty-agents.webp'
import { AgentPagesNav } from '../agent-pages-nav'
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
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from '../shared-badges'
import {
  DigitalEmployeeAvatar,
  inferEmployeeRole,
} from './components/digital-employee-avatar'

type ScopeFilter = 'all' | ResourceScope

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
  const filteredAgents = allAgents.filter((agent) => {
    if (scopeFilter !== 'all' && agent.scope !== scopeFilter) return false
    const q = searchKeyword.trim().toLowerCase()
    if (!q) return true
    return (
      agent.name.toLowerCase().includes(q) ||
      (agent.description ?? '').toLowerCase().includes(q)
    )
  })

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
        <AgentPagesNav workspaceId={workspaceId} />
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <h1 className='text-2xl font-semibold tracking-tight'>智能体</h1>
          <p className='max-w-3xl text-sm text-muted-foreground'>
            创建与配置工作空间共享或个人私有的智能体，点击「配置」进入 Studio 分栏工作台。
          </p>
        </div>
        {perms.canConfigure && (
          <Button asChild className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'>
            <Link to='/w/$workspaceId/agent-library/new' params={{ workspaceId }}>
              <Plus className='size-4' aria-hidden='true' />
              <span>新建智能体</span>
            </Link>
          </Button>
        )}
      </div>

      <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div
          className='bg-muted/60 inline-flex flex-wrap items-center gap-1 rounded-lg p-1'
          role='group'
          aria-label='按作用域筛选智能体'
        >
          {(
            [
              { key: 'all', label: `全部 (${allAgents.length})` },
              {
                key: 'workspace',
                label: `空间共享 (${allAgents.filter((a) => a.scope === 'workspace').length})`,
              },
              {
                key: 'personal',
                label: `个人私有 (${allAgents.filter((a) => a.scope === 'personal').length})`,
              },
            ] as const
          ).map(({ key, label }) => (
            <Button
              key={key}
              type='button'
              size='sm'
              variant={scopeFilter === key ? 'secondary' : 'ghost'}
              onClick={() => setScopeFilter(key)}
              aria-pressed={scopeFilter === key}
              className={`min-h-11 sm:min-h-8 ${scopeFilter === key ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
            >
              {label}
            </Button>
          ))}
        </div>

        <div className='relative w-full sm:w-72'>
          <Label htmlFor={searchInputId} className='sr-only'>
            搜索智能体名称或简介
          </Label>
          <Search
            className='text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            id={searchInputId}
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            placeholder='搜索智能体名称或简介…'
            className='min-h-11 pl-9 sm:min-h-9'
          />
        </div>
      </div>

      {agentsQuery.isLoading ? (
        <div className='grid gap-4 md:grid-cols-2'>
          {[0, 1, 2, 3].map((idx) => (
            <Card key={idx}>
              <CardContent className='space-y-3 p-4'>
                <Skeleton className='h-5 w-44' />
                <Skeleton className='h-4 w-full' />
                <Skeleton className='h-8 w-32' />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : agentsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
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
        <Card>
          <CardContent className='flex flex-col items-center gap-3 p-8 text-center'>
            <img
              src={emptyAgents}
              alt=''
              aria-hidden='true'
              className='h-32 w-auto rounded-xl border border-border/50 bg-white object-contain p-2'
            />
            <p className='max-w-md text-sm text-muted-foreground'>
              {allAgents.length === 0
                ? perms.canConfigure
                  ? '当前工作空间尚未配置数字员工，创建一个即可开始对话。'
                  : '当前工作空间暂无可用数字员工，请联系具备配置权限的管理员创建。'
                : '未找到匹配的数字员工。'}
            </p>
            {allAgents.length === 0 && perms.canConfigure ? (
              <Button asChild className='min-h-11 sm:min-h-9'>
                <Link to='/w/$workspaceId/agent-library/new' params={{ workspaceId }}>
                  创建第一个智能体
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
                  className='min-h-11 sm:min-h-9'
                >
                  清除筛选条件
                </Button>
              )
            )}
          </CardContent>
        </Card>
      ) : (
        <div className='grid gap-4 md:grid-cols-2'>
          {filteredAgents.map((agent) => {
            const ownerLabel =
              agent.scope === 'workspace'
                ? `创建者：${agent.owner_display_name || '空间成员'}${agent.owner_user_id === user?.id ? '（由我创建）' : ''}`
                : '仅自己可见'

            return (
              <Card
                key={agent.id}
                className='flex h-full flex-col justify-between transition-colors hover:border-foreground/25'
              >
                <CardHeader className='space-y-2.5 pb-3'>
                  <div className='flex items-start justify-between gap-2'>
                    <div className='flex min-w-0 items-center gap-3'>
                      <DigitalEmployeeAvatar
                        name={agent.name}
                        description={agent.description ?? undefined}
                        size='lg'
                        status={
                          agent.default_credential_id && !agent.default_credential_available
                            ? 'warning'
                            : agent.default_model
                              ? 'ready'
                              : 'idle'
                        }
                      />
                      <div className='min-w-0 space-y-0.5'>
                        <Link
                          to='/w/$workspaceId/agent-library/$agentId'
                          params={{ workspaceId, agentId: agent.id }}
                          className='block min-w-0 truncate text-base font-semibold hover:underline'
                        >
                          <CardTitle className='truncate text-base'>
                            {agent.name}
                          </CardTitle>
                        </Link>
                        <div className='flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground'>
                          <span>{inferEmployeeRole(agent.name, agent.description ?? undefined).label}</span>
                          <span>·</span>
                          <span>
                            {agent.default_credential_id && !agent.default_credential_available
                              ? '凭据异常'
                              : agent.default_model
                                ? '在岗就绪'
                                : '待绑模型'}
                          </span>
                        </div>
                      </div>
                    </div>
                    <ScopeBadge scope={agent.scope} />
                  </div>
                  <CardDescription className='line-clamp-2 min-h-[2.25rem] text-xs leading-relaxed'>
                    {agent.description ||
                      agent.system_prompt ||
                      '暂无简介或系统提示词'}
                  </CardDescription>
                  <div className='flex flex-wrap items-center gap-1.5 pt-0.5 text-xs text-muted-foreground'>
                    <span className='truncate'>{ownerLabel}</span>
                    {agent.default_model ? (
                      <Badge variant='outline' className='max-w-full truncate font-mono text-[11px] font-normal'>
                        {agent.default_credential_id
                          ? agent.default_credential_name || '已绑凭据'
                          : '网关路由'}{' '}
                        · {agent.default_model}
                      </Badge>
                    ) : (
                      <span className='text-[11px]'>· 未预设默认模型</span>
                    )}
                    {agent.default_credential_id &&
                      !agent.default_credential_available && (
                        <Badge variant='destructive' className='text-[11px]'>
                          关联凭据不可用
                        </Badge>
                      )}
                  </div>
                </CardHeader>

                <CardContent className='flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3'>
                  <div>
                    {perms.canExecute && (
                      <Button size='sm' asChild className='min-h-11 gap-1.5 sm:min-h-8'>
                        <Link
                          to='/w/$workspaceId/chat'
                          params={{ workspaceId }}
                          search={{ agentId: agent.id }}
                        >
                          <MessageSquare className='size-3.5' aria-hidden='true' />
                          <span>使用对话</span>
                        </Link>
                      </Button>
                    )}
                  </div>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <Button
                      variant='ghost'
                      size='sm'
                      asChild
                      className='min-h-11 gap-1 sm:min-h-8'
                    >
                      <Link
                        to='/w/$workspaceId/agent-library/$agentId'
                        params={{ workspaceId, agentId: agent.id }}
                      >
                        <Settings2 className='size-3.5' aria-hidden='true' />
                        <span>{agent.can_edit ? '配置' : '查看'}</span>
                      </Link>
                    </Button>
                    {agent.can_delete && (
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        onClick={() => {
                          setDeleteError(null)
                          setDeleteTarget(agent)
                        }}
                        className='min-h-11 gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive sm:min-h-8'
                      >
                        <Trash2 className='size-3.5' aria-hidden='true' />
                        <span>删除</span>
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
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
              删除「{deleteTarget?.name}」后无法恢复，相关历史会话将保留但无法继续以该智能体发起新回复。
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
