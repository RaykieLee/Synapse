import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { Plus } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { Button } from '@/components/ui/button'
import { AgentPagesNav } from '../agent-pages-nav'
import type { ConversationView } from '../api/generated'
import {
  createSession,
  deleteSession,
  listSessions,
  renameSession,
} from '../api/sessions'
import { ConversationThread } from './conversation-thread'
import { SessionDialog } from './session-dialog'

export interface SessionSearch {
  page?: number
  session?: string
}

export function ConversationsPage({
  workspaceId,
  search,
  mode,
  onSearch,
}: {
  workspaceId: string
  search: SessionSearch
  mode: 'chat' | 'sessions'
  onSearch: (search: SessionSearch) => void
}) {
  const user = useAuthStore((state) => state.user)
  const tenantId = useAuthStore((state) => state.tenantId)
  const permissions = useContextStore((state) => state.permissions)
  const workspace = useActiveWorkspace()
  const canRead = hasPermission(
    permissions,
    'agent:read',
    Boolean(user?.is_superuser)
  )
  const canExecute =
    workspace?.status === 'active' &&
    workspace.my_role !== 'viewer' &&
    hasPermission(permissions, 'agent:execute', Boolean(user?.is_superuser))
  const queryClient = useQueryClient()
  const prefix = synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope')
  const page = search.page ?? 1
  const [dialog, setDialog] = useState<ConversationView | 'new'>()
  const [deleteTarget, setDeleteTarget] = useState<string>()
  const sessions = useQuery({
    queryKey: [...prefix, 'sessions', workspaceId, page],
    queryFn: () => listSessions(workspaceId, page),
    enabled: canRead,
    retry: false,
  })
  const save = useMutation({
    mutationFn: ({
      title,
      definitionId,
    }: {
      title: string
      definitionId: string
    }) =>
      dialog && dialog !== 'new'
        ? renameSession(workspaceId, dialog.id, title)
        : createSession(workspaceId, { title, definition_id: definitionId }),
    onSuccess: (item) => {
      setDialog(undefined)
      onSearch({ page: 1, session: mode === 'chat' ? item.id : undefined })
      queryClient.setQueryData(
        [...prefix, 'session', workspaceId, item.id],
        item
      )
      void queryClient.invalidateQueries({ queryKey: [...prefix, 'sessions'] })
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteSession(workspaceId, id),
    onSuccess: (_result, id) => {
      setDeleteTarget(undefined)
      if (search.session === id) onSearch({ ...search, session: undefined })
      queryClient.removeQueries({
        queryKey: [...prefix, 'session', workspaceId, id],
      })
      queryClient.removeQueries({
        queryKey: [...prefix, 'turns', workspaceId, id],
      })
      void queryClient.invalidateQueries({ queryKey: [...prefix, 'sessions'] })
      void queryClient.invalidateQueries({ queryKey: [...prefix, 'runs'] })
    },
  })

  if (!canRead)
    return (
      <p className='rounded-lg border p-4 text-sm'>当前账号无权访问会话。</p>
    )
  const chat = mode === 'chat'

  return (
    <section className='grid gap-4'>
      <AgentPagesNav workspaceId={workspaceId} />
      <header className='flex flex-wrap items-center justify-between gap-3'>
        <h1 className='text-2xl font-semibold'>
          {chat ? '智能体对话' : '会话管理'}
        </h1>
        {canExecute && (
          <Button
            onClick={() => {
              save.reset()
              setDialog('new')
            }}
          >
            <Plus aria-hidden='true' />
            新建会话
          </Button>
        )}
      </header>
      <div
        className={
          chat ? 'grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]' : 'grid gap-4'
        }
      >
        <aside
          className='min-w-0 self-start rounded-lg border bg-card'
          aria-label='会话列表'
        >
          {sessions.isPending && (
            <p className='p-4 text-sm text-muted-foreground'>正在加载会话…</p>
          )}
          {sessions.isError && (
            <div className='grid gap-3 p-4 text-sm' role='alert'>
              <p>无法加载会话列表。</p>
              <Button
                className='justify-self-start'
                variant='outline'
                onClick={() => void sessions.refetch()}
              >
                重试
              </Button>
            </div>
          )}
          {sessions.data?.items.length === 0 && (
            <p className='p-4 text-sm text-muted-foreground'>此页暂无会话。</p>
          )}
          {sessions.data?.items.map((item) => (
            <div
              className='flex flex-wrap items-center justify-between gap-3 border-b p-3'
              key={item.id}
            >
              <Button
                variant={item.id === search.session ? 'secondary' : 'ghost'}
                size='sm'
                asChild
              >
                <Link
                  className='max-w-full overflow-hidden'
                  to='/w/$workspaceId/chat'
                  params={{ workspaceId }}
                  search={{ page, session: item.id }}
                >
                  <span className='truncate'>{item.title}</span>
                </Link>
              </Button>
              {!chat && (
                <div className='flex flex-wrap items-center gap-2'>
                  <time
                    className='text-sm text-muted-foreground'
                    dateTime={item.updated_at}
                  >
                    {new Date(item.updated_at).toLocaleString()}
                  </time>
                  {canExecute && (
                    <>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => {
                          save.reset()
                          setDialog(item)
                        }}
                      >
                        重命名
                      </Button>
                      {deleteTarget === item.id ? (
                        <>
                          <Button
                            size='sm'
                            variant='destructive'
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(item.id)}
                          >
                            删除会话和消息
                          </Button>
                          <Button
                            size='sm'
                            variant='ghost'
                            onClick={() => setDeleteTarget(undefined)}
                          >
                            取消
                          </Button>
                        </>
                      ) : (
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => {
                            remove.reset()
                            setDeleteTarget(item.id)
                          }}
                        >
                          删除
                        </Button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
          {remove.error && (
            <p className='p-3 text-sm text-destructive' role='alert'>
              {remove.error instanceof ApiError && remove.error.status === 409
                ? '请先在对话页停止当前运行。'
                : '删除失败，请重试。'}
            </p>
          )}
          {(page > 1 || (sessions.data?.total ?? 0) > 20) && (
            <div className='flex justify-between gap-2 p-2'>
              <Button
                size='sm'
                variant='outline'
                disabled={page === 1}
                onClick={() => onSearch({ ...search, page: page - 1 })}
              >
                上一页
              </Button>
              <Button
                size='sm'
                variant='outline'
                disabled={page * 20 >= (sessions.data?.total ?? 0)}
                onClick={() => onSearch({ ...search, page: page + 1 })}
              >
                下一页
              </Button>
            </div>
          )}
        </aside>
        {chat && (
          <div className='min-w-0 rounded-lg border bg-card'>
            {!sessions.isError && search.session ? (
              <ConversationThread
                key={search.session}
                workspaceId={workspaceId}
                sessionId={search.session}
                queryPrefix={prefix}
                canExecute={Boolean(canExecute)}
              />
            ) : (
              <p className='p-5 text-sm text-muted-foreground'>
                选择或新建一个会话。
              </p>
            )}
          </div>
        )}
      </div>
      {dialog && (
        <SessionDialog
          workspaceId={workspaceId}
          queryPrefix={prefix}
          initial={dialog}
          busy={save.isPending}
          error={
            save.error ? '保存失败，请检查名称和智能体后重试。' : undefined
          }
          onClose={() => setDialog(undefined)}
          onSave={(title, definitionId) => save.mutate({ title, definitionId })}
        />
      )}
    </section>
  )
}
