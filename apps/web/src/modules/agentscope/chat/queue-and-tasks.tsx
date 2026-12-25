import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import {
  chatQueue,
  backgroundTask,
  listBackgroundTasks,
} from '../api/chat-interactions'
import type { ChatQueueItemPublic } from '../api/generated'
import { formatApiErrorMessage } from '../api/request-meta'

export function queuedText(item: ChatQueueItemPublic): string {
  const messages = Array.isArray(item.input) ? item.input : [item.input]
  return messages
    .flatMap((msg) => (Array.isArray(msg?.content) ? msg.content : []))
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

type QueueMutation = NonNullable<Parameters<typeof chatQueue>[2]>

export function QueueBar({
  workspaceId,
  sessionId,
  queryKey,
  canExecute,
  replyId,
  active,
}: {
  workspaceId: string
  sessionId: string
  queryKey: readonly unknown[]
  canExecute: boolean
  replyId: string | null
  active: boolean
}) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<{ id: string; content: string } | null>(
    null
  )
  const queue = useQuery({
    queryKey,
    queryFn: () => chatQueue(workspaceId, sessionId),
    refetchInterval: active ? 3000 : false,
  })
  const mutation = useMutation({
    mutationFn: (change: QueueMutation) =>
      chatQueue(workspaceId, sessionId, change),
    onSuccess: () => setDraft(null),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  })
  const items = queue.data?.items ?? []
  const disabled = !canExecute || mutation.isPending
  if (!active && !items.length && !queue.error && !mutation.error && !draft)
    return null
  return (
    <details
      open={items.length > 0 || undefined}
      className='max-h-56 space-y-2 overflow-auto rounded border p-2 text-sm'
    >
      <summary className='cursor-pointer font-medium'>
        消息队列（{items.length}）
      </summary>
      {queue.isPending && <p role='status'>正在加载队列…</p>}
      {queue.error && (
        <p role='alert'>
          {formatApiErrorMessage(queue.error, '无法读取队列。')}{' '}
          <Button
            size='sm'
            variant='outline'
            onClick={() => void queue.refetch()}
          >
            重试
          </Button>
        </p>
      )}
      {!items.length && !queue.isPending && !queue.error && (
        <p className='text-muted-foreground'>
          暂无排队消息。生成期间可以发送下一条消息。
        </p>
      )}
      {mutation.error && (
        <p role='alert'>
          {formatApiErrorMessage(
            mutation.error,
            '队列已变化或操作失败，请核对最新队列。'
          )}
        </p>
      )}
      <ol className='space-y-2'>
        {items.map((item, index) => {
          const move = (target: number) => {
            const ids = items.map((entry) => entry.id)
            ids[index] = items[target].id
            ids[target] = item.id
            mutation.mutate({ kind: 'order', ids })
          }
          const isSteering = item.state === 'steering'
          return (
            <li key={item.id} className='space-y-1 rounded bg-muted p-2'>
              <p className='break-words whitespace-pre-wrap'>
                {queuedText(item) || '消息内容不可预览'}
              </p>
              {isSteering && <p role='status'>等待当前回复接收引导消息…</p>}
              {item.error && (
                <p role='alert' className='break-words'>
                  {item.error}
                </p>
              )}
              {draft?.id === item.id && (
                <div className='space-y-1'>
                  <Textarea
                    aria-label='编辑排队消息'
                    maxLength={32000}
                    value={draft.content}
                    onChange={(event) =>
                      setDraft({ id: item.id, content: event.target.value })
                    }
                  />
                  <Button
                    size='sm'
                    disabled={disabled || !draft.content.trim()}
                    onClick={() =>
                      mutation.mutate({
                        kind: 'edit',
                        id: item.id,
                        content: draft.content,
                      })
                    }
                  >
                    保存队列消息
                  </Button>
                  <Button
                    size='sm'
                    variant='ghost'
                    onClick={() => setDraft(null)}
                  >
                    结束编辑
                  </Button>
                </div>
              )}
              <div className='flex flex-wrap gap-1'>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={disabled || isSteering}
                  onClick={() =>
                    setDraft({ id: item.id, content: queuedText(item) })
                  }
                >
                  编辑
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={disabled || isSteering}
                  onClick={() =>
                    mutation.mutate({ kind: 'delete', id: item.id })
                  }
                >
                  删除
                </Button>
                <Button
                  size='sm'
                  variant='ghost'
                  disabled={disabled || isSteering || index === 0}
                  onClick={() => move(index - 1)}
                >
                  上移
                </Button>
                <Button
                  size='sm'
                  variant='ghost'
                  disabled={
                    disabled || isSteering || index === items.length - 1
                  }
                  onClick={() => move(index + 1)}
                >
                  下移
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  disabled={disabled || isSteering || !replyId}
                  onClick={() =>
                    replyId &&
                    mutation.mutate({ kind: 'steer', id: item.id, replyId })
                  }
                >
                  引导当前回复
                </Button>
              </div>
            </li>
          )
        })}
      </ol>
    </details>
  )
}

const statusLabels: Record<string, string> = {
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export function BackgroundTasks({
  workspaceId,
  sessionId,
  scopeKey,
  canExecute,
}: {
  workspaceId: string
  sessionId?: string
  scopeKey: readonly unknown[]
  canExecute: boolean
}) {
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [requestedId, setRequestedId] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const listKey = [...scopeKey, 'list']
  const detailKey = [...scopeKey, 'detail', selectedId]
  const list = useQuery({
    queryKey: listKey,
    queryFn: () => listBackgroundTasks(workspaceId, sessionId),
    enabled: open,
    refetchInterval: open ? 2500 : false,
  })
  const detail = useQuery({
    queryKey: detailKey,
    queryFn: () => backgroundTask(workspaceId, selectedId!),
    enabled: open && Boolean(selectedId),
    refetchInterval: open ? 2500 : false,
  })
  const cancel = useMutation({
    mutationFn: (id: string) => backgroundTask(workspaceId, id, true),
    onSuccess: (_, id) => {
      setRequestedId(id)
      void queryClient.invalidateQueries({ queryKey: scopeKey })
    },
  })
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button type='button' size='sm' variant='outline' className='min-h-10'>
          后台任务
        </Button>
      </SheetTrigger>
      <SheetContent
        side='right'
        className='w-full overflow-auto p-4 sm:max-w-lg'
      >
        <SheetHeader className='px-0'>
          <SheetTitle>后台任务</SheetTitle>
          <SheetDescription>
            {sessionId ? '当前个人会话的任务' : '您在当前工作空间中的任务'}
          </SheetDescription>
        </SheetHeader>
        {list.isPending && <p role='status'>正在加载任务…</p>}
        {list.error && (
          <p role='alert'>
            {formatApiErrorMessage(list.error, '无法读取后台任务。')}{' '}
            <Button size='sm' onClick={() => void list.refetch()}>
              重试
            </Button>
          </p>
        )}
        {list.data?.tasks.length === 0 && <p>暂无后台任务。</p>}
        <ul className='space-y-2'>
          {list.data?.tasks.map((task) => (
            <li key={task.task_id}>
              <Button
                variant='outline'
                className='h-auto min-h-10 w-full justify-between whitespace-normal'
                aria-pressed={selectedId === task.task_id}
                onClick={() => {
                  setSelectedId(task.task_id)
                  cancel.reset()
                }}
              >
                <span className='break-all'>
                  {task.tool_name || task.task_id}
                </span>
                <span>{statusLabels[task.status ?? ''] ?? task.status}</span>
              </Button>
            </li>
          ))}
        </ul>
        {selectedId && detail.isPending && (
          <p role='status'>正在加载任务详情…</p>
        )}
        {detail.error && (
          <p role='alert'>
            {formatApiErrorMessage(detail.error, '无法读取任务详情。')}
          </p>
        )}
        {detail.data && (
          <section
            aria-label='任务详情'
            className='space-y-2 rounded border p-3 text-sm'
          >
            <h3 className='font-semibold break-all'>{detail.data.tool_name}</h3>
            <p className='break-words'>{detail.data.summary}</p>
            <p>
              {statusLabels[detail.data.status ?? ''] ?? detail.data.status}
            </p>
            {detail.data.error_summary && (
              <p role='alert' className='break-words'>
                {detail.data.error_summary}
              </p>
            )}
            {detail.data.output && detail.data.output !== detail.data.error_summary && (
              <pre className='max-h-80 overflow-auto break-all whitespace-pre-wrap'>
                {detail.data.output}
              </pre>
            )}
            {!detail.data.output && detail.data.status !== 'running' && (
              <p className='text-muted-foreground'>暂无可显示的任务输出。</p>
            )}
            {detail.data.status === 'running' && canExecute && (
              <Button
                size='sm'
                variant='destructive'
                disabled={cancel.isPending || requestedId === selectedId}
                onClick={() => selectedId && cancel.mutate(selectedId)}
              >
                取消任务
              </Button>
            )}
            {requestedId === selectedId && detail.data.status === 'running' && (
              <p role='status'>已请求取消，等待运行服务更新。</p>
            )}
            {cancel.error && (
              <p role='alert'>
                {formatApiErrorMessage(cancel.error, '无法取消任务，请重试。')}
              </p>
            )}
          </section>
        )}
      </SheetContent>
    </Sheet>
  )
}
