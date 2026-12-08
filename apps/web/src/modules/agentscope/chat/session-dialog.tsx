import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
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
import type { ConversationView } from '../api/generated'
import { listWorkflows } from '../api/workbench'

export function SessionDialog({
  workspaceId,
  queryPrefix,
  initial,
  busy,
  error,
  onClose,
  onSave,
}: {
  workspaceId: string
  queryPrefix: readonly unknown[]
  initial: ConversationView | 'new'
  busy: boolean
  error?: string
  onClose: () => void
  onSave: (title: string, definitionId: string) => void
}) {
  const [title, setTitle] = useState(initial === 'new' ? '' : initial.title)
  const [definitionId, setDefinitionId] = useState('')
  const [page, setPage] = useState(1)
  const agents = useQuery({
    queryKey: [...queryPrefix, 'workflows', workspaceId, page, 'chat', 20],
    queryFn: () => listWorkflows(workspaceId, page, 'chat', 20),
    enabled: initial === 'new',
  })
  const selectedId = definitionId || agents.data?.items[0]?.id || ''
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {initial === 'new' ? '新建会话' : '重命名会话'}
          </DialogTitle>
          <DialogDescription>会话和消息仅对发起人可见。</DialogDescription>
        </DialogHeader>
        <form
          className='grid gap-4'
          onSubmit={(event) => {
            event.preventDefault()
            onSave(title.trim(), selectedId)
          }}
        >
          <label className='grid gap-2 text-sm'>
            会话名称
            <Input
              autoFocus
              required
              maxLength={80}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          {initial === 'new' && (
            <>
              <label className='grid gap-2 text-sm'>
                智能体
                <select
                  className='h-9 w-full rounded-md border bg-background px-3'
                  required
                  value={selectedId}
                  onChange={(event) => setDefinitionId(event.target.value)}
                >
                  {!selectedId && (
                    <option value=''>
                      {agents.isPending ? '正在加载…' : '选择智能体'}
                    </option>
                  )}
                  {agents.data?.items.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.title}
                    </option>
                  ))}
                </select>
              </label>
              {agents.isError && (
                <Button
                  variant='outline'
                  type='button'
                  onClick={() => void agents.refetch()}
                >
                  重新加载智能体
                </Button>
              )}
              {agents.data?.total === 0 && (
                <Button
                  variant='link'
                  className='justify-self-start px-0'
                  asChild
                >
                  <Link
                    to='/w/$workspaceId/agent-library'
                    params={{ workspaceId }}
                  >
                    去创建智能体
                  </Link>
                </Button>
              )}
              {Boolean(agents.data && agents.data.total > 20) && (
                <div className='flex gap-2'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={page <= 1}
                    onClick={() => {
                      setDefinitionId('')
                      setPage(page - 1)
                    }}
                  >
                    上一页
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={page * 20 >= (agents.data?.total ?? 0)}
                    onClick={() => {
                      setDefinitionId('')
                      setPage(page + 1)
                    }}
                  >
                    下一页
                  </Button>
                </div>
              )}
            </>
          )}
          {error && (
            <p className='text-sm text-destructive' role='alert'>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={onClose}
              disabled={busy}
            >
              取消
            </Button>
            <Button
              type='submit'
              disabled={
                busy || !title.trim() || (initial === 'new' && !selectedId)
              }
            >
              {initial === 'new' ? '创建会话' : '保存名称'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
