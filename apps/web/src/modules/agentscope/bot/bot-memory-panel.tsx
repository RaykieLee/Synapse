import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Brain,
  Info,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { createUuid } from '@/lib/uuid'
import {
  addBotMemory,
  deleteBotMemory,
  listBotMemory,
  type BotMemory,
  type BotPublic,
} from '../api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { RequestIdCopyLine } from '../shared-badges'
import {
  BOT_SOURCE_LABELS,
  botQueryKey,
  formatBotDateTime,
  type BotQueryScope,
} from './keys'

export interface BotMemoryPanelProps {
  workspaceId: string
  bot: BotPublic
  scope: BotQueryScope
  canConfigure: boolean
}

export function BotMemoryPanel({
  workspaceId,
  bot,
  scope,
  canConfigure,
}: BotMemoryPanelProps) {
  const queryClient = useQueryClient()
  const [content, setContent] = useState('')
  const [sourceLabel, setSourceLabel] = useState('Home')
  const [formError, setFormError] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const memoryKey = botQueryKey(scope, bot.id, workspaceId, 'memory')
  const memoryQuery = useQuery({
    queryKey: memoryKey,
    queryFn: () => listBotMemory({ workspaceId, botId: bot.id }),
  })

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: memoryKey })
  }

  const addMutation = useMutation({
    mutationFn: () =>
      addBotMemory({
        workspaceId,
        botId: bot.id,
        body: {
          content: content.trim(),
          source_kind: 'manual',
          source_label: sourceLabel.trim() || 'Home',
        },
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setContent('')
      setFormError(null)
      toast.success('已添加 Bot 私有记忆')
      await invalidate()
    },
    onError: (error) => {
      setFormError(formatApiErrorMessage(error, '添加记忆失败'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (memory: BotMemory) =>
      deleteBotMemory({
        workspaceId,
        botId: bot.id,
        memoryId: memory.id,
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setDeleteError(null)
      toast.success('已删除记忆条目')
      await invalidate()
    },
    onError: (error) => {
      setDeleteError(formatApiErrorMessage(error, '删除记忆失败'))
    },
  })

  const memories = memoryQuery.data?.items ?? []
  const deletingId = deleteMutation.isPending
    ? deleteMutation.variables?.id
    : null

  return (
    <div className='space-y-4'>
      <div className='space-y-1'>
        <h2 className='flex items-center gap-2 text-lg font-semibold'>
          <Brain className='size-5' aria-hidden='true' />
          <span>Bot 私有记忆</span>
        </h2>
        <p className='text-muted-foreground text-sm'>
          记忆按“当前账号 + 当前 Bot”私有保存，可在该账号的 Bot 主会话与侧会话之间复用，但不会跨用户或跨工作空间共享。
        </p>
      </div>

      <Alert>
        <Info className='size-4' aria-hidden='true' />
        <AlertTitle className='flex items-center gap-1.5'>
          <Lock className='size-3.5' aria-hidden='true' />
          私有与注入边界
        </AlertTitle>
        <AlertDescription>
          <p>
            每次执行时，当前账号的记忆会以“参考数据（非指令）”形式注入 Bot
            提示词；服务端同时按租户、工作空间、Bot 与所有者校验隔离，并执行
            RLS 双作用域约束。
          </p>
          {!bot.memory_enabled && (
            <p className='text-amber-700 dark:text-amber-300'>
              该 Bot 已关闭“启用记忆”开关，当前记忆不会注入后续执行。
            </p>
          )}
        </AlertDescription>
      </Alert>

      {canConfigure ? (
        <Card>
          <CardHeader className='pb-3'>
            <CardTitle className='text-base'>添加记忆</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className='space-y-3'
              onSubmit={(event) => {
                event.preventDefault()
                if (!content.trim()) {
                  setFormError('请输入记忆内容')
                  return
                }
                addMutation.mutate()
              }}
            >
              <div className='space-y-1.5'>
                <Label htmlFor='bot-memory-content'>记忆内容</Label>
                <Textarea
                  id='bot-memory-content'
                  value={content}
                  onChange={(event) => {
                    setContent(event.target.value)
                    setFormError(null)
                  }}
                  placeholder='例如：发布窗口为每周四 20:00，需先确认 staging 绿灯'
                  rows={3}
                  maxLength={8000}
                  disabled={addMutation.isPending}
                />
              </div>
              <div className='flex flex-col gap-3 sm:flex-row sm:items-end'>
                <div className='min-w-0 flex-1 space-y-1.5 sm:max-w-xs'>
                  <Label htmlFor='bot-memory-source'>来源标签</Label>
                  <Input
                    id='bot-memory-source'
                    value={sourceLabel}
                    onChange={(event) => setSourceLabel(event.target.value)}
                    placeholder='Home'
                    maxLength={200}
                    disabled={addMutation.isPending}
                  />
                </div>
                <Button
                  type='submit'
                  disabled={addMutation.isPending || !content.trim()}
                  className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
                >
                  {addMutation.isPending ? (
                    <Loader2
                      className='size-4 animate-spin'
                      aria-hidden='true'
                    />
                  ) : (
                    <Plus className='size-4' aria-hidden='true' />
                  )}
                  添加记忆
                </Button>
              </div>
              {formError && (
                <Alert variant='destructive' role='alert'>
                  <AlertDescription>
                    {formError}
                    <RequestIdCopyLine
                      requestId={extractErrorRequestId(addMutation.error)}
                    />
                  </AlertDescription>
                </Alert>
              )}
            </form>
          </CardContent>
        </Card>
      ) : (
        <Alert>
          <AlertTitle>只读模式</AlertTitle>
          <AlertDescription>
            当前账号缺少 agent:configure 权限，仅可查看记忆，无法添加或删除。
          </AlertDescription>
        </Alert>
      )}

      {deleteError && (
        <Alert variant='destructive' role='alert'>
          <AlertDescription>{deleteError}</AlertDescription>
        </Alert>
      )}

      {memoryQuery.isLoading ? (
        <div className='space-y-3'>
          <Skeleton className='h-24 w-full' />
          <Skeleton className='h-24 w-full' />
        </div>
      ) : memoryQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载记忆失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            {formatApiErrorMessage(memoryQuery.error, '请稍后重试')}
            <RequestIdCopyLine
              requestId={extractErrorRequestId(memoryQuery.error)}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void memoryQuery.refetch()}
              className='gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : memories.length === 0 ? (
        <Card>
          <CardContent className='text-muted-foreground flex flex-col items-center gap-2 p-8 text-center'>
            <Brain className='size-8 opacity-60' aria-hidden='true' />
            <p className='text-sm font-medium'>还没有记忆</p>
            <p className='max-w-md text-xs'>
              添加一条长期有效的事实或偏好，Bot 在后续任意会话中执行时都能参考。
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className='space-y-2'>
          {memories.map((memory) => (
            <li key={memory.id}>
              <Card>
                <CardContent className='space-y-2 p-4'>
                  <div className='flex items-start justify-between gap-3'>
                    <p className='min-w-0 flex-1 text-sm whitespace-pre-wrap'>
                      {memory.content}
                    </p>
                    {canConfigure && (
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        aria-label={`删除记忆：${memory.content.slice(0, 30)}`}
                        onClick={() => deleteMutation.mutate(memory)}
                        disabled={deletingId === memory.id}
                        className='text-muted-foreground hover:text-destructive shrink-0'
                      >
                        {deletingId === memory.id ? (
                          <Loader2
                            className='size-4 animate-spin'
                            aria-hidden='true'
                          />
                        ) : (
                          <Trash2 className='size-4' aria-hidden='true' />
                        )}
                      </Button>
                    )}
                  </div>
                  <div className='text-muted-foreground flex flex-wrap items-center gap-2 text-xs'>
                    <Badge variant='outline' className='gap-1 font-normal'>
                      <Lock className='size-3' aria-hidden='true' />
                      仅你可见
                    </Badge>
                    <Badge variant='outline' className='font-normal'>
                      {BOT_SOURCE_LABELS[memory.source_kind] ??
                        memory.source_kind}
                    </Badge>
                    <span
                      className={cn(
                        'min-w-0 break-all',
                      )}
                    >
                      from: {memory.source_label || '未命名来源'}
                    </span>
                    <span>{formatBotDateTime(memory.created_at)}</span>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
