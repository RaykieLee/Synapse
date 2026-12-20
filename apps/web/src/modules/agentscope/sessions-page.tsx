import { useId, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  History,
  Lock,
  MessageSquare,
  Pencil,
  RefreshCw,
  Search,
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
import { Skeleton } from '@/components/ui/skeleton'
import { AgentPagesNav } from './agent-pages-nav'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from './api/request-meta'
import {
  deleteSession,
  listSessions,
  updateSession,
  type SessionPublic,
} from './api/sessions'
import { computeAgentScopePermissions } from './permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from './shared-badges'

function renderSessionStatusBadge(item: SessionPublic) {
  const raw = (item.runtime_status || '').toLowerCase()
  if (raw === 'running' || raw === 'streaming') {
    return <Badge variant='secondary'>回复中</Badge>
  }
  if (raw === 'interrupted') {
    return <Badge variant='outline'>已停止</Badge>
  }
  if (raw === 'error' || raw === 'failed' || item.status !== 'active') {
    return <Badge variant='destructive'>异常</Badge>
  }
  return <Badge variant='outline'>空闲</Badge>
}

export interface SessionsPageProps {
  workspaceId: string
  searchQuery: string
  page: number
  pageSize: number
}

export function SessionsPage({
  workspaceId,
  searchQuery,
  page,
  pageSize,
}: SessionsPageProps) {
  const navigate = useNavigate()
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

  const [draftKeyword, setDraftKeyword] = useState(searchQuery)
  const [renameTarget, setRenameTarget] = useState<SessionPublic | null>(null)
  const [renameTitle, setRenameTitle] = useState('')
  const [renameError, setRenameError] = useState<{
    message: string
    requestId?: string
  } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SessionPublic | null>(null)
  const [deleteConflictRunning, setDeleteConflictRunning] = useState(false)
  const [deleteError, setDeleteError] = useState<{
    message: string
    requestId?: string
  } | null>(null)

  const searchInputId = useId()
  const renameInputId = useId()

  const sessionsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'sessions',
      { q: searchQuery || undefined, page, pageSize },
    ),
    queryFn: () =>
      listSessions({
        workspaceId,
        q: searchQuery || undefined,
        page,
        pageSize,
      }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const invalidateSessions = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'sessions',
      ),
    })
  }

  const renameMutation = useMutation({
    mutationFn: async ({
      target,
      title,
    }: {
      target: SessionPublic
      title: string
    }) => {
      const requestId = createClientRequestId()
      try {
        return await updateSession({
          workspaceId,
          sessionId: target.id,
          requestId,
          body: { name: title.trim() },
        })
      } catch (err) {
        if (err instanceof ApiError) {
          throw Object.assign(err, { clientRequestId: requestId })
        }
        throw err
      }
    },
    onSuccess: async () => {
      toast.success('会话名称已更新')
      setRenameTarget(null)
      setRenameError(null)
      await invalidateSessions()
    },
    onError: async (error: unknown) => {
      const rid = extractErrorRequestId(
        error,
        (error as { clientRequestId?: string })?.clientRequestId,
      )
      if (error instanceof ApiError && error.status === 404) {
        setRenameTarget(null)
        toast.error('该会话不存在、已被删除，或不属于当前账号与工作空间')
        await invalidateSessions()
        return
      }
      setRenameError({
        message: formatApiErrorMessage(error, '重命名失败，请稍后重试'),
        requestId: rid,
      })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (target: SessionPublic) => {
      const requestId = createClientRequestId()
      try {
        await deleteSession({
          workspaceId,
          sessionId: target.id,
          requestId,
        })
      } catch (err) {
        if (err instanceof ApiError) {
          throw Object.assign(err, { clientRequestId: requestId })
        }
        throw err
      }
    },
    onSuccess: async (_data, target) => {
      toast.success(`已删除会话「${target.name}」`)
      setDeleteTarget(null)
      setDeleteError(null)
      setDeleteConflictRunning(false)
      await invalidateSessions()
    },
    onError: async (error: unknown) => {
      const rid = extractErrorRequestId(
        error,
        (error as { clientRequestId?: string })?.clientRequestId,
      )
      if (error instanceof ApiError && error.status === 404) {
        setDeleteTarget(null)
        toast.error('该会话不存在、已被删除，或不属于当前账号与工作空间')
        await invalidateSessions()
        return
      }
      if (error instanceof ApiError && error.status === 409) {
        setDeleteConflictRunning(true)
        setDeleteError({
          message:
            '该会话正在生成回复，请先进入对话页点击“停止生成”后再删除。',
          requestId: rid,
        })
        return
      }
      setDeleteConflictRunning(false)
      setDeleteError({
        message: formatApiErrorMessage(error, '删除会话失败'),
        requestId: rid,
      })
    },
  })

  const updateUrlSearch = (next: { q?: string; page?: number }) => {
    const resolvedSize: 10 | 20 | 50 =
      pageSize === 10 || pageSize === 50 ? pageSize : 20
    void navigate({
      to: '/w/$workspaceId/sessions',
      params: { workspaceId },
      search: {
        q: next.q?.trim() ? next.q.trim() : undefined,
        page: next.page ?? 1,
        page_size: resolvedSize,
      },
    })
  }

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    updateUrlSearch({ q: draftKeyword, page: 1 })
  }

  const sessions = sessionsQuery.data?.items ?? []
  const total = sessionsQuery.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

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
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-semibold tracking-tight'>会话管理</h1>
            <Badge variant='outline' className='gap-1 font-normal'>
              <Lock className='size-3' aria-hidden='true' />
              <span>仅当前账号可见</span>
            </Badge>
          </div>
          <p className='text-sm text-muted-foreground'>
            查看、搜索与恢复您在该工作空间内创建的个人智能体对话，同空间其他成员不可访问您的会话历史。
          </p>
        </div>
        {perms.canExecute && (
          <Button asChild className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'>
            <Link to='/w/$workspaceId/chat' params={{ workspaceId }}>
              <MessageSquare className='size-4' aria-hidden='true' />
              <span>新建对话</span>
            </Link>
          </Button>
        )}
      </div>

      <WorkspaceReadOnlyBanner reason={perms.chatReadOnlyReason} />

      <form
        onSubmit={handleSearchSubmit}
        className='flex flex-col gap-2 sm:flex-row sm:items-center'
      >
        <div className='relative flex-1 sm:max-w-md'>
          <Label htmlFor={searchInputId} className='sr-only'>
            按会话名称搜索
          </Label>
          <Search
            className='text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            id={searchInputId}
            value={draftKeyword}
            onChange={(e) => setDraftKeyword(e.target.value)}
            placeholder='搜索会话标题…'
            className='min-h-11 pl-9 sm:min-h-9'
          />
        </div>
        <div className='flex items-center gap-2'>
          <Button type='submit' variant='secondary' className='min-h-11 sm:min-h-9'>
            搜索
          </Button>
          {searchQuery && (
            <Button
              type='button'
              variant='outline'
              onClick={() => {
                setDraftKeyword('')
                updateUrlSearch({ q: undefined, page: 1 })
              }}
              className='min-h-11 sm:min-h-9'
            >
              重置
            </Button>
          )}
        </div>
      </form>

      {sessionsQuery.isLoading ? (
        <div className='space-y-3'>
          {[0, 1, 2].map((idx) => (
            <Card key={idx}>
              <CardContent className='space-y-2 p-4'>
                <Skeleton className='h-5 w-52' />
                <Skeleton className='h-4 w-72' />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : sessionsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>无法加载个人会话列表</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {formatApiErrorMessage(
                sessionsQuery.error,
                '读取个人会话列表失败。',
              )}
            </p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(sessionsQuery.error)}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void sessionsQuery.refetch()}
              className='min-h-11 gap-1.5 sm:min-h-8'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : sessions.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-start gap-3 p-6'>
            <div className='flex items-center gap-2 text-muted-foreground'>
              <History className='size-5' aria-hidden='true' />
              <p className='text-sm'>
                {searchQuery
                  ? `未找到包含「${searchQuery}」的个人会话。`
                  : '您在当前工作空间还没有个人会话，发起对话后将自动记录在此处。'}
              </p>
            </div>
            {perms.canExecute && !searchQuery && (
              <Button asChild className='min-h-11 sm:min-h-9'>
                <Link to='/w/$workspaceId/chat' params={{ workspaceId }}>
                  前往开始第一段对话
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className='overflow-hidden py-0'>
            <div className='divide-y divide-border/70'>
              {sessions.map((item) => (
                <div
                  key={item.id}
                  className='flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:justify-between'
                >
                  <div className='min-w-0 space-y-1.5'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='truncate text-sm font-semibold'>
                        {item.name}
                      </span>
                      <ScopeBadge scope='personal' />
                      {renderSessionStatusBadge(item)}
                    </div>
                    <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground'>
                      {item.agent_available && item.agent_name ? (
                        <span className='inline-flex items-center gap-1.5'>
                          <span>智能体：{item.agent_name}</span>
                          {item.agent_scope && (
                            <ScopeBadge scope={item.agent_scope} />
                          )}
                        </span>
                      ) : (
                        <span className='text-amber-600 dark:text-amber-400'>
                          关联智能体已移除（仅可查看历史）
                        </span>
                      )}
                      {item.model && (
                        <span className='font-mono text-[11px]'>
                          {item.credential_name || '凭据'} · {item.model}
                          {!item.credential_available ? '（凭据已失效）' : ''}
                        </span>
                      )}
                      <span className='tabular-nums'>
                        更新于 {new Date(item.updated_at).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className='flex shrink-0 flex-wrap items-center gap-1.5'>
                    <Button size='sm' asChild className='min-h-11 gap-1.5 sm:min-h-8'>
                      <Link
                        to='/w/$workspaceId/chat'
                        params={{ workspaceId }}
                        search={{ sessionId: item.id }}
                      >
                        <MessageSquare
                          className='size-3.5'
                          aria-hidden='true'
                        />
                        <span>{perms.canExecute ? '继续对话' : '查看记录'}</span>
                      </Link>
                    </Button>
                    {perms.canExecute && (
                      <>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          onClick={() => {
                            setRenameError(null)
                            setRenameTitle(item.name)
                            setRenameTarget(item)
                          }}
                          className='min-h-11 gap-1 sm:min-h-8'
                        >
                          <Pencil className='size-3.5' aria-hidden='true' />
                          <span>重命名</span>
                        </Button>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          onClick={() => {
                            setDeleteError(null)
                            setDeleteConflictRunning(false)
                            setDeleteTarget(item)
                          }}
                          className='min-h-11 gap-1 text-destructive hover:bg-destructive/10 hover:text-destructive sm:min-h-8'
                        >
                          <Trash2 className='size-3.5' aria-hidden='true' />
                          <span>删除</span>
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {totalPages > 1 && (
            <div className='flex flex-wrap items-center justify-between gap-2 pt-1 text-sm'>
              <span className='text-muted-foreground tabular-nums'>
                共 {total} 条会话 · 第 {page} / {totalPages} 页
              </span>
              <div className='flex items-center gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={page <= 1}
                  onClick={() => updateUrlSearch({ q: searchQuery, page: page - 1 })}
                  className='min-h-11 sm:min-h-8'
                >
                  上一页
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={page >= totalPages}
                  onClick={() => updateUrlSearch({ q: searchQuery, page: page + 1 })}
                  className='min-h-11'
                >
                  下一页
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (renameMutation.isPending) return
          if (!open) setRenameTarget(null)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-md'>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!renameTarget || !renameTitle.trim()) return
              renameMutation.mutate({ target: renameTarget, title: renameTitle })
            }}
            className='space-y-4'
          >
            <DialogHeader>
              <DialogTitle>重命名个人会话</DialogTitle>
              <DialogDescription>输入新的会话标题（1–120 个字符）。</DialogDescription>
            </DialogHeader>
            <div className='space-y-1.5'>
              <Label htmlFor={renameInputId}>会话标题</Label>
              <Input
                id={renameInputId}
                value={renameTitle}
                maxLength={120}
                onChange={(e) => setRenameTitle(e.target.value)}
              />
            </div>
            {renameError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  <p>{renameError.message}</p>
                  <RequestIdCopyLine requestId={renameError.requestId} />
                </AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                disabled={renameMutation.isPending}
                onClick={() => setRenameTarget(null)}
                className='min-h-11'
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={renameMutation.isPending || !renameTitle.trim()}
                className='min-h-11'
              >
                {renameMutation.isPending ? '保存中…' : '保存'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (deleteMutation.isPending) return
          if (!open) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除个人会话？</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className='space-y-3 text-sm'>
                <p>
                  将永久删除会话「{deleteTarget?.name}」及全部历史消息记录，删除后不可恢复。
                </p>
                {deleteError && (
                  <Alert variant='destructive' role='alert'>
                    <AlertDescription className='space-y-2'>
                      <p>{deleteError.message}</p>
                      <RequestIdCopyLine requestId={deleteError.requestId} />
                      {deleteConflictRunning && deleteTarget && (
                        <Button variant='outline' size='sm' asChild className='min-h-11'>
                          <Link
                            to='/w/$workspaceId/chat'
                            params={{ workspaceId }}
                            search={{ sessionId: deleteTarget.id }}
                          >
                            前往对话页停止生成
                          </Link>
                        </Button>
                      )}
                    </AlertDescription>
                  </Alert>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={deleteMutation.isPending}
              className='min-h-11'
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (deleteTarget) deleteMutation.mutate(deleteTarget)
              }}
              className='min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              {deleteMutation.isPending ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
