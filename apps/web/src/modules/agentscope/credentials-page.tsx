import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { AgentPagesNav } from './agent-pages-nav'
import {
  deleteCredential,
  listCredentials,
  saveCredential,
} from './api/credentials'

export function CredentialsPage({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore((state) => state.user)
  const tenantId = useAuthStore((state) => state.tenantId)
  const permissions = useContextStore((state) => state.permissions)
  const workspace = useActiveWorkspace()
  const allowed = (code: string) =>
    hasPermission(permissions, code, Boolean(user?.is_superuser))
  const canRead = allowed('agent:read')
  const canEdit =
    workspace?.status === 'active' &&
    workspace.my_role !== 'viewer' &&
    allowed('agent:execute')
  const queryClient = useQueryClient()
  const queryKey = [
    ...synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope'),
    'credentials',
    workspaceId,
  ]
  const listing = useQuery({
    queryKey,
    queryFn: ({ signal }) => listCredentials(workspaceId, signal),
    enabled: canRead,
    retry: false,
  })
  const [formOpen, setFormOpen] = useState(false)
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [removeId, setRemoveId] = useState<string>()
  const add = useMutation({
    mutationFn: () =>
      saveCredential(workspaceId, {
        title: name.trim(),
        gateway_key: key.trim(),
      }),
    onSuccess: () => {
      setKey('')
      setFormOpen(false)
      void queryClient.invalidateQueries({ queryKey })
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteCredential(workspaceId, id),
    onSuccess: () => {
      setRemoveId(undefined)
      void queryClient.invalidateQueries({ queryKey })
    },
  })

  if (!canRead)
    return (
      <p className='rounded-lg border p-4 text-sm'>
        当前账号无权访问模型凭据。
      </p>
    )

  return (
    <section className='grid gap-4'>
      <AgentPagesNav workspaceId={workspaceId} />
      <header className='flex flex-wrap items-center justify-between gap-3'>
        <h1 className='text-2xl font-semibold'>模型与凭据</h1>
        <div className='flex flex-wrap items-center gap-2'>
          {allowed('gateway:group:list') && (
            <Button asChild variant='outline'>
              <Link to='/gateway/groups'>模型路由</Link>
            </Button>
          )}
          {canEdit && (
            <Button
              onClick={() => {
                add.reset()
                setName('')
                setKey('')
                setFormOpen(true)
              }}
            >
              添加凭据
            </Button>
          )}
        </div>
      </header>
      <div className='rounded-lg border bg-card'>
        {listing.isPending && <p className='p-4 text-sm'>正在加载凭据…</p>}
        {listing.isError && (
          <div className='grid gap-2 p-4 text-sm' role='alert'>
            <p>读取模型凭据失败。</p>
            <Button
              variant='outline'
              className='justify-self-start'
              onClick={() => void listing.refetch()}
            >
              重试
            </Button>
          </div>
        )}
        {listing.data?.length === 0 && (
          <p className='p-4 text-sm text-muted-foreground'>
            此空间暂无个人凭据。
          </p>
        )}
        {listing.data?.map((item) => (
          <div
            className='flex flex-wrap items-center justify-between gap-2 border-b p-4 last:border-b-0'
            key={item.id}
          >
            <div className='grid gap-1'>
              <span className='font-medium break-words'>{item.title}</span>
              <time
                className='text-sm text-muted-foreground'
                dateTime={item.updated_at}
              >
                {new Date(item.updated_at).toLocaleString()}
              </time>
            </div>
            {canEdit &&
              (removeId === item.id ? (
                <div className='flex gap-2'>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => setRemoveId(undefined)}
                  >
                    取消
                  </Button>
                  <Button
                    variant='destructive'
                    size='sm'
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(item.id)}
                  >
                    确认删除
                  </Button>
                </div>
              ) : (
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    remove.reset()
                    setRemoveId(item.id)
                  }}
                >
                  删除
                </Button>
              ))}
          </div>
        ))}
        {remove.error && (
          <p className='p-4 text-sm text-destructive' role='alert'>
            删除失败，请重试。
          </p>
        )}
      </div>
      {formOpen && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !add.isPending) {
              setFormOpen(false)
              setKey('')
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>添加凭据</DialogTitle>
              <DialogDescription>
                保存后的凭据可在此空间的对话和流程中选择。
              </DialogDescription>
            </DialogHeader>
            <form
              className='grid gap-3'
              onSubmit={(event) => {
                event.preventDefault()
                add.mutate()
              }}
            >
              <label className='grid gap-2 text-sm'>
                凭据名称
                <Input
                  maxLength={80}
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className='grid gap-2 text-sm'>
                网关密钥
                <Input
                  type='password'
                  autoComplete='off'
                  maxLength={512}
                  required
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                />
              </label>
              {add.error && (
                <p className='text-sm text-destructive' role='alert'>
                  {add.error instanceof ApiError && add.error.status === 422
                    ? '密钥无效或不适用于当前空间。'
                    : '保存失败，请检查名称或网关状态。'}
                </p>
              )}
              <DialogFooter>
                <Button
                  type='submit'
                  disabled={add.isPending || !name.trim() || !key.trim()}
                >
                  保存凭据
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
