import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  CircleDot,
  Clock3,
  Link2,
  ListChecks,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  ShieldCheck,
  XCircle,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { createUuid } from '@/lib/uuid'
import {
  acceptBotItem,
  addBotItemComment,
  closeBotItem,
  createBotItem,
  getBotItem,
  handoffBotItem,
  listBots,
  listBotConversations,
  listBotItemQuestions,
  listBotItems,
  updateBotItem,
  type BotItemStatus,
  type BotPublic,
} from '../api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { RequestIdCopyLine } from '../shared-badges'
import {
  BOT_ACCEPTANCE_LABELS,
  BOT_ITEM_STATUS_LABELS,
  BOT_ITEM_STATUS_ORDER,
  botQueryKey,
  botStatusBadgeClass,
  formatBotDateTime,
  type BotQueryScope,
} from './keys'
import { QuestionAnswerCard } from './question-answer-card'

const EVENT_KIND_LABELS: Record<string, string> = {
  item_created: '创建任务',
  item_updated: '更新任务',
  comment: '添加评论',
  item_closed: '关闭任务',
  acceptance_recorded: '记录业务验收',
  run_queued: '派发执行',
  run_retried: '重试执行',
  run_canceled: '取消执行',
  run_completed: '执行完成',
  run_failed: '执行失败',
  question_asked: '发起人工提问',
  question_answered: '提交人工答复',
  handoff_out: '交接给其他 Bot',
  handoff_in: '接收其他 Bot 的交接',
}

type EditableItemStatus = 'planned' | 'working' | 'waiting' | 'needs_you'

const STATUS_SELECT_OPTIONS: EditableItemStatus[] = [
  'planned',
  'working',
  'waiting',
  'needs_you',
]

export interface BotTasksPanelProps {
  workspaceId: string
  bot: BotPublic
  scope: BotQueryScope
  canExecute: boolean
  focusItemId?: string | null
}

export function BotTasksPanel({
  workspaceId,
  bot,
  scope,
  canExecute,
  focusItemId,
}: BotTasksPanelProps) {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<'all' | BotItemStatus>('all')
  const [detailItemId, setDetailItemId] = useState<string | null>(
    () => focusItemId ?? null,
  )
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({
    title: '',
    description: '',
    doneMeans: '',
    status: 'planned' as 'planned' | 'working',
    conversationId: '__none__',
  })
  const [createError, setCreateError] = useState<string | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  const [closeNote, setCloseNote] = useState('')
  const [acceptanceNote, setAcceptanceNote] = useState('')
  const [handoffTargetId, setHandoffTargetId] = useState('__none__')
  const [handoffNote, setHandoffNote] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const handoffKeyRef = useRef<string | null>(null)

  const itemsKey = botQueryKey(scope, bot.id, workspaceId, 'items')
  const itemsQuery = useQuery({
    queryKey: itemsKey,
    queryFn: () => listBotItems({ workspaceId, botId: bot.id }),
    refetchInterval: 3500,
  })

  const conversationsQuery = useQuery({
    queryKey: botQueryKey(scope, bot.id, workspaceId, 'conversations'),
    queryFn: () => listBotConversations({ workspaceId, botId: bot.id }),
  })

  const botsQuery = useQuery({
    queryKey: botQueryKey(scope, null, workspaceId),
    queryFn: () => listBots({ workspaceId }),
    enabled: Boolean(detailItemId),
  })
  const handoffTargets = (botsQuery.data?.items ?? []).filter(
    (candidate) => candidate.id !== bot.id,
  )

  const detailQuery = useQuery({
    queryKey: botQueryKey(
      scope,
      bot.id,
      workspaceId,
      'items',
      detailItemId ?? 'none',
    ),
    queryFn: () =>
      getBotItem({
        workspaceId,
        botId: bot.id,
        itemId: detailItemId ?? '',
      }),
    enabled: Boolean(detailItemId),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'done' || status === 'canceled' ? false : 2500
    },
  })
  const detailItem = detailQuery.data ?? null

  const questionsQuery = useQuery({
    queryKey: botQueryKey(
      scope,
      bot.id,
      workspaceId,
      'items',
      detailItemId ?? 'none',
      'questions',
    ),
    queryFn: () =>
      listBotItemQuestions({
        workspaceId,
        botId: bot.id,
        itemId: detailItemId ?? '',
      }),
    enabled: Boolean(detailItemId),
    refetchInterval: 2500,
  })

  const invalidateBot = async () => {
    await queryClient.invalidateQueries({
      queryKey: botQueryKey(scope, bot.id),
    })
  }

  const createMutation = useMutation({
    mutationFn: () =>
      createBotItem({
        workspaceId,
        botId: bot.id,
        body: {
          title: form.title.trim(),
          description: form.description.trim(),
          done_means: form.doneMeans.trim() || null,
          status: form.status,
          conversation_id:
            form.conversationId === '__none__' ? null : form.conversationId,
          source_kind: 'manual',
        },
        requestId: createUuid(),
      }),
    onSuccess: async (item) => {
      setCreateError(null)
      setCreateOpen(false)
      setForm({
        title: '',
        description: '',
        doneMeans: '',
        status: 'planned',
        conversationId: '__none__',
      })
      setDetailItemId(item.id)
      toast.success('已创建 Bot 任务')
      await invalidateBot()
    },
    onError: (error) => {
      setCreateError(formatApiErrorMessage(error, '创建任务失败，请重试'))
    },
  })

  const updateStatusMutation = useMutation({
    mutationFn: (status: EditableItemStatus) => {
      if (!detailItem) return Promise.reject(new Error('未选择任务'))
      return updateBotItem({
        workspaceId,
        botId: bot.id,
        itemId: detailItem.id,
        body: { status },
        requestId: createUuid(),
      })
    },
    onSuccess: async () => {
      setActionError(null)
      toast.success('任务状态已更新')
      await invalidateBot()
    },
    onError: (error) => {
      setActionError(formatApiErrorMessage(error, '更新任务状态失败'))
    },
  })

  const commentMutation = useMutation({
    mutationFn: () => {
      if (!detailItem) return Promise.reject(new Error('未选择任务'))
      return addBotItemComment({
        workspaceId,
        botId: bot.id,
        itemId: detailItem.id,
        body: commentDraft.trim(),
        requestId: createUuid(),
      })
    },
    onSuccess: async () => {
      setActionError(null)
      setCommentDraft('')
      toast.success('评论已添加')
      await invalidateBot()
    },
    onError: (error) => {
      setActionError(formatApiErrorMessage(error, '添加评论失败'))
    },
  })

  const closeMutation = useMutation({
    mutationFn: (status: 'done' | 'canceled') => {
      if (!detailItem) return Promise.reject(new Error('未选择任务'))
      return closeBotItem({
        workspaceId,
        botId: bot.id,
        itemId: detailItem.id,
        body: { status, note: closeNote.trim() },
        requestId: createUuid(),
      })
    },
    onSuccess: async (_item, status) => {
      setActionError(null)
      setCloseNote('')
      toast.success(
        status === 'done'
          ? '任务已完成，等待你单独进行业务验收'
          : '任务已取消',
      )
      await invalidateBot()
    },
    onError: (error) => {
      setActionError(formatApiErrorMessage(error, '关闭任务失败'))
    },
  })

  const acceptMutation = useMutation({
    mutationFn: (passed: boolean) => {
      if (!detailItem) return Promise.reject(new Error('未选择任务'))
      return acceptBotItem({
        workspaceId,
        botId: bot.id,
        itemId: detailItem.id,
        body: { passed, note: acceptanceNote.trim() },
        requestId: createUuid(),
      })
    },
    onSuccess: async (_item, passed) => {
      setActionError(null)
      setAcceptanceNote('')
      toast.success(passed ? '业务验收已通过' : '已记录业务验收未通过')
      await invalidateBot()
    },
    onError: (error) => {
      setActionError(formatApiErrorMessage(error, '记录业务验收失败'))
    },
  })

  const handoffMutation = useMutation({
    mutationFn: () => {
      if (!detailItem) return Promise.reject(new Error('未选择任务'))
      if (handoffTargetId === '__none__') {
        return Promise.reject(new Error('请选择要交接的 Bot'))
      }
      if (!handoffKeyRef.current) handoffKeyRef.current = createUuid()
      return handoffBotItem({
        workspaceId,
        botId: bot.id,
        itemId: detailItem.id,
        body: {
          target_bot_id: handoffTargetId,
          note: handoffNote.trim(),
          idempotency_key: handoffKeyRef.current,
        },
        requestId: createUuid(),
      })
    },
    onSuccess: async (result) => {
      setActionError(null)
      setHandoffTargetId('__none__')
      setHandoffNote('')
      handoffKeyRef.current = null
      toast.success(
        `已交接为 #${result.target_item.number} ${result.target_item.title}`,
      )
      await invalidateBot()
    },
    onError: (error) => {
      setActionError(formatApiErrorMessage(error, '交接任务失败'))
    },
  })

  const items = useMemo(() => itemsQuery.data?.items ?? [], [itemsQuery.data])
  const counts = useMemo(() => {
    const next: Record<string, number> = { all: items.length }
    for (const status of BOT_ITEM_STATUS_ORDER) next[status] = 0
    for (const item of items) {
      next[item.status] = (next[item.status] ?? 0) + 1
    }
    return next
  }, [items])
  const filteredItems =
    statusFilter === 'all'
      ? items
      : items.filter((item) => item.status === statusFilter)

  const openCreate = () => {
    setForm((prev) => ({
      ...prev,
      title: '',
      description: '',
      doneMeans: '',
      status: 'planned',
      conversationId: '__none__',
    }))
    setCreateError(null)
    setCreateOpen(true)
  }

  return (
    <div className='space-y-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='space-y-1'>
          <h2 className='flex items-center gap-2 text-lg font-semibold'>
            <ListChecks className='size-5' aria-hidden='true' />
            <span>Bot 任务</span>
          </h2>
          <p className='text-muted-foreground text-sm'>
            跟踪任务进展、时间线、来源与验收结果。执行完成和业务验收分开记录。
          </p>
        </div>
        <div className='flex shrink-0 items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => void itemsQuery.refetch()}
            disabled={itemsQuery.isFetching}
            className='min-h-11 gap-1.5 sm:min-h-8'
          >
            <RefreshCw
              className={cn('size-3.5', itemsQuery.isFetching && 'animate-spin')}
              aria-hidden='true'
            />
            <span>刷新</span>
          </Button>
          {canExecute && (
            <Button
              type='button'
              onClick={openCreate}
              className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
            >
              <Plus className='size-4' aria-hidden='true' />
              <span>新建任务</span>
            </Button>
          )}
        </div>
      </div>

      <div
        className='flex flex-wrap items-center gap-1.5'
        role='group'
        aria-label='按任务状态筛选'
      >
        {(['all', ...BOT_ITEM_STATUS_ORDER] as const).map((status) => {
          const active = statusFilter === status
          const label =
            status === 'all' ? '全部' : BOT_ITEM_STATUS_LABELS[status]
          return (
            <Button
              key={status}
              type='button'
              size='sm'
              variant={active ? 'default' : 'outline'}
              aria-pressed={active}
              onClick={() => setStatusFilter(status)}
              className='min-h-9 gap-1.5'
            >
              <span>{label}</span>
              <span
                className={cn(
                  'rounded-full px-1.5 text-[10px]',
                  active ? 'bg-primary-foreground/20' : 'bg-muted',
                )}
              >
                {counts[status] ?? 0}
              </span>
            </Button>
          )
        })}
      </div>

      {itemsQuery.isLoading ? (
        <div className='space-y-3'>
          <Skeleton className='h-28 w-full' />
          <Skeleton className='h-28 w-full' />
        </div>
      ) : itemsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载任务失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            {formatApiErrorMessage(itemsQuery.error, '无法获取 Bot 任务列表')}
            <RequestIdCopyLine
              requestId={extractErrorRequestId(itemsQuery.error)}
            />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void itemsQuery.refetch()}
              className='gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : filteredItems.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-center gap-3 p-8 text-center'>
            <CircleDot className='text-muted-foreground size-8' aria-hidden='true' />
            <div className='space-y-1'>
              <h3 className='text-base font-semibold'>
                {statusFilter === 'all'
                  ? '还没有 Bot 任务'
                  : `没有“${BOT_ITEM_STATUS_LABELS[statusFilter]}”状态的任务`}
              </h3>
              <p className='text-muted-foreground text-xs'>
                可以直接新建任务，也可以在 Home 的聊天中勾选“交办为任务”。
              </p>
            </div>
            {canExecute && (
              <Button type='button' onClick={openCreate} className='gap-1.5'>
                <Plus className='size-4' aria-hidden='true' />
                新建任务
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className='space-y-3'>
          {filteredItems.map((item) => (
            <Card key={item.id} className='transition-shadow hover:shadow-sm'>
              <CardHeader className='space-y-2 pb-3'>
                <div className='flex flex-wrap items-start justify-between gap-2'>
                  <div className='min-w-0 space-y-1'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='text-muted-foreground font-mono text-xs'>
                        #{item.number}
                      </span>
                      <CardTitle className='text-base break-words'>
                        {item.title}
                      </CardTitle>
                    </div>
                    {item.description && (
                      <p className='text-muted-foreground line-clamp-2 text-sm'>
                        {item.description}
                      </p>
                    )}
                  </div>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <Badge
                      variant='outline'
                      className={cn(
                        'font-normal',
                        botStatusBadgeClass(item.status),
                      )}
                    >
                      {BOT_ITEM_STATUS_LABELS[
                        item.status as BotItemStatus
                      ] ?? item.status}
                    </Badge>
                    <Badge
                      variant='outline'
                      className={cn(
                        'font-normal',
                        botStatusBadgeClass(item.acceptance_status),
                      )}
                    >
                      {BOT_ACCEPTANCE_LABELS[item.acceptance_status] ??
                        item.acceptance_status}
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className='space-y-3'>
                {item.done_means && (
                  <div className='bg-muted/40 rounded-md border px-3 py-2 text-sm'>
                    <span className='font-medium'>完成标准：</span>
                    <span className='text-muted-foreground whitespace-pre-wrap'>
                      {item.done_means}
                    </span>
                  </div>
                )}
                <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs'>
                  <div className='flex flex-wrap items-center gap-3'>
                    <span className='flex items-center gap-1'>
                      <Clock3 className='size-3' aria-hidden='true' />
                      最近活动：{formatBotDateTime(item.last_activity_at)}
                    </span>
                    <span className='flex items-center gap-1'>
                      <Link2 className='size-3' aria-hidden='true' />
                      来源 {item.links.length} 项 · 事件 {item.events.length} 条
                    </span>
                  </div>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => setDetailItemId(item.id)}
                    className='min-h-9'
                  >
                    查看时间线
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>新建 Bot 任务</DialogTitle>
            <DialogDescription>
              写下任务目标和完成标准，执行结果由你单独确认验收。
            </DialogDescription>
          </DialogHeader>
          <form
            className='space-y-4'
            onSubmit={(event) => {
              event.preventDefault()
              if (!form.title.trim()) {
                setCreateError('请输入任务标题')
                return
              }
              createMutation.mutate()
            }}
          >
            <div className='space-y-1.5'>
              <Label htmlFor='bot-task-title'>任务标题</Label>
              <Input
                id='bot-task-title'
                value={form.title}
                onChange={(event) => {
                  setForm((prev) => ({ ...prev, title: event.target.value }))
                  setCreateError(null)
                }}
                placeholder='例如：准备发布说明'
                maxLength={240}
                disabled={createMutation.isPending}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='bot-task-description'>任务描述</Label>
              <Textarea
                id='bot-task-description'
                value={form.description}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    description: event.target.value,
                  }))
                }
                placeholder='描述目标、上下文与约束'
                rows={3}
                disabled={createMutation.isPending}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='bot-task-done-means'>完成标准</Label>
              <Textarea
                id='bot-task-done-means'
                value={form.doneMeans}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    doneMeans: event.target.value,
                  }))
                }
                placeholder='例如：发布说明包含变更列表且经负责人确认'
                rows={2}
                disabled={createMutation.isPending}
              />
            </div>
            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='bot-task-status'>初始状态</Label>
                <Select
                  value={form.status}
                  onValueChange={(value) =>
                    setForm((prev) => ({
                      ...prev,
                      status: value as 'planned' | 'working',
                    }))
                  }
                  disabled={createMutation.isPending}
                >
                  <SelectTrigger id='bot-task-status'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='planned'>计划中</SelectItem>
                    <SelectItem value='working'>执行中</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='bot-task-conversation'>关联会话（可选）</Label>
                <Select
                  value={form.conversationId}
                  onValueChange={(value) =>
                    setForm((prev) => ({ ...prev, conversationId: value }))
                  }
                  disabled={createMutation.isPending}
                >
                  <SelectTrigger id='bot-task-conversation'>
                    <SelectValue placeholder='不关联会话' />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='__none__'>不关联会话</SelectItem>
                    {(conversationsQuery.data?.items ?? []).map(
                      (conversation) => (
                        <SelectItem
                          key={conversation.id}
                          value={conversation.id}
                        >
                          {conversation.title}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {createError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  {createError}
                  <RequestIdCopyLine
                    requestId={extractErrorRequestId(createMutation.error)}
                  />
                </AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setCreateOpen(false)}
                disabled={createMutation.isPending}
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={createMutation.isPending}
                className='gap-1.5'
              >
                {createMutation.isPending && (
                  <Loader2
                    className='size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                创建任务
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Sheet
        open={Boolean(detailItemId)}
        onOpenChange={(open) => {
          if (!open) {
            setDetailItemId(null)
            setActionError(null)
            setCloseNote('')
            setAcceptanceNote('')
            setCommentDraft('')
          }
        }}
      >
        <SheetContent
          side='right'
          className='w-full overflow-y-auto sm:max-w-xl'
        >
          <SheetHeader>
            <SheetTitle>
              {detailItem
                ? `#${detailItem.number} ${detailItem.title}`
                : '任务详情'}
            </SheetTitle>
            <SheetDescription>
              查看任务状态、时间线、来源关联与业务验收。
            </SheetDescription>
          </SheetHeader>
          <div className='space-y-4 px-4 pb-6'>
            {detailQuery.isLoading ? (
              <div className='space-y-3'>
                <Skeleton className='h-24 w-full' />
                <Skeleton className='h-32 w-full' />
              </div>
            ) : detailQuery.isError ? (
              <Alert variant='destructive' role='alert'>
                <AlertTitle>加载任务详情失败</AlertTitle>
                <AlertDescription className='space-y-2'>
                  {formatApiErrorMessage(
                    detailQuery.error,
                    '无法获取任务详情',
                  )}
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    onClick={() => void detailQuery.refetch()}
                  >
                    重试
                  </Button>
                </AlertDescription>
              </Alert>
            ) : detailItem ? (
              <>
                <div className='flex flex-wrap items-center gap-2'>
                  <Badge
                    variant='outline'
                    className={cn(
                      'font-normal',
                      botStatusBadgeClass(detailItem.status),
                    )}
                  >
                    {BOT_ITEM_STATUS_LABELS[
                      detailItem.status as BotItemStatus
                    ] ?? detailItem.status}
                  </Badge>
                  <Badge
                    variant='outline'
                    className={cn(
                      'font-normal',
                      botStatusBadgeClass(detailItem.acceptance_status),
                    )}
                  >
                    {BOT_ACCEPTANCE_LABELS[detailItem.acceptance_status] ??
                      detailItem.acceptance_status}
                  </Badge>
                  {detailItem.accepted_at && (
                    <span className='text-muted-foreground text-xs'>
                      验收时间：{formatBotDateTime(detailItem.accepted_at)}
                    </span>
                  )}
                </div>

                {detailItem.description && (
                  <div className='space-y-1'>
                    <h3 className='text-sm font-medium'>任务描述</h3>
                    <p className='text-muted-foreground text-sm whitespace-pre-wrap'>
                      {detailItem.description}
                    </p>
                  </div>
                )}

                <div className='bg-muted/40 space-y-1 rounded-lg border p-3'>
                  <h3 className='text-sm font-medium'>完成标准</h3>
                  <p className='text-muted-foreground text-sm whitespace-pre-wrap'>
                    {detailItem.done_means?.trim() || '未填写完成标准'}
                  </p>
                </div>

                {actionError && (
                  <Alert variant='destructive' role='alert'>
                    <AlertDescription>{actionError}</AlertDescription>
                  </Alert>
                )}

                {canExecute &&
                  detailItem.status !== 'done' &&
                  detailItem.status !== 'canceled' && (
                    <section className='space-y-3 rounded-lg border p-3'>
                      <h3 className='flex items-center gap-1.5 text-sm font-medium'>
                        <ListChecks className='size-4' aria-hidden='true' />
                        状态与结束
                      </h3>
                      <div className='space-y-1.5'>
                        <Label htmlFor='bot-item-status-select'>任务状态</Label>
                        <Select
                          value={
                            STATUS_SELECT_OPTIONS.includes(
                              detailItem.status as EditableItemStatus,
                            )
                              ? detailItem.status
                              : undefined
                          }
                          onValueChange={(value) =>
                            updateStatusMutation.mutate(value as EditableItemStatus)
                          }
                          disabled={updateStatusMutation.isPending}
                        >
                          <SelectTrigger id='bot-item-status-select'>
                            <SelectValue placeholder='选择状态' />
                          </SelectTrigger>
                          <SelectContent>
                            {STATUS_SELECT_OPTIONS.map((status) => (
                              <SelectItem key={status} value={status}>
                                {BOT_ITEM_STATUS_LABELS[status]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className='space-y-1.5'>
                        <Label htmlFor='bot-item-close-note'>结束说明（可选）</Label>
                        <Textarea
                          id='bot-item-close-note'
                          value={closeNote}
                          onChange={(event) => setCloseNote(event.target.value)}
                          rows={2}
                          placeholder='记录完成或取消原因'
                          disabled={closeMutation.isPending}
                        />
                      </div>
                      <div className='flex flex-wrap gap-2'>
                        <Button
                          type='button'
                          size='sm'
                          onClick={() => closeMutation.mutate('done')}
                          disabled={closeMutation.isPending}
                          className='min-h-10 gap-1.5'
                        >
                          <CheckCircle2 className='size-4' aria-hidden='true' />
                          标记完成
                        </Button>
                        <Button
                          type='button'
                          size='sm'
                          variant='outline'
                          onClick={() => closeMutation.mutate('canceled')}
                          disabled={closeMutation.isPending}
                          className='min-h-10 gap-1.5'
                        >
                          <XCircle className='size-4' aria-hidden='true' />
                          取消任务
                        </Button>
                      </div>
                    </section>
                  )}

                {detailItem.status === 'done' && (
                  <section className='space-y-3 rounded-lg border p-3'>
                    <h3 className='flex items-center gap-1.5 text-sm font-medium'>
                      <ShieldCheck className='size-4' aria-hidden='true' />
                      业务验收
                    </h3>
                    <p className='text-muted-foreground text-xs'>
                      请根据完成标准确认业务结果。
                    </p>
                    {canExecute &&
                      detailItem.acceptance_status !== 'passed' && (
                        <>
                          <div className='space-y-1.5'>
                            <Label htmlFor='bot-item-acceptance-note'>
                              验收说明（可选）
                            </Label>
                            <Textarea
                              id='bot-item-acceptance-note'
                              value={acceptanceNote}
                              onChange={(event) =>
                                setAcceptanceNote(event.target.value)
                              }
                              rows={2}
                              placeholder='记录验收依据或未通过原因'
                              disabled={acceptMutation.isPending}
                            />
                          </div>
                          <div className='flex flex-wrap gap-2'>
                            <Button
                              type='button'
                              size='sm'
                              onClick={() => acceptMutation.mutate(true)}
                              disabled={acceptMutation.isPending}
                              className='min-h-10 gap-1.5'
                            >
                              <CheckCircle2
                                className='size-4'
                                aria-hidden='true'
                              />
                              验收通过
                            </Button>
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              onClick={() => acceptMutation.mutate(false)}
                              disabled={acceptMutation.isPending}
                              className='min-h-10 gap-1.5'
                            >
                              <AlertCircle
                                className='size-4'
                                aria-hidden='true'
                              />
                              验收不通过
                            </Button>
                          </div>
                        </>
                      )}
                    {(detailItem.acceptance_note ||
                      detailItem.acceptance_status === 'passed') && (
                      <p className='text-sm whitespace-pre-wrap'>
                        {detailItem.acceptance_note?.trim() ||
                          '已通过业务验收'}
                      </p>
                    )}
                    {detailItem.acceptance_status !== 'passed' &&
                      !canExecute && (
                        <p className='text-muted-foreground text-xs'>
                          当前账号缺少 agent:execute 权限，无法记录业务验收。
                        </p>
                      )}
                  </section>
                )}

                <section className='space-y-2'>
                  <h3 className='flex items-center gap-1.5 text-sm font-medium'>
                    <Link2 className='size-4' aria-hidden='true' />
                    来源与关联
                  </h3>
                  {detailItem.links.length === 0 ? (
                    <p className='text-muted-foreground text-xs'>
                      暂无来源或派发关联。
                    </p>
                  ) : (
                    <ul className='space-y-1.5'>
                      {detailItem.links.map((link) => (
                        <li
                          key={link.id}
                          className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs'
                        >
                          <span className='min-w-0 break-all'>
                            <span className='font-medium'>{link.label}</span>
                            <span className='text-muted-foreground'>
                              {' '}
                              · {link.kind} / {link.ref_id}
                            </span>
                          </span>
                          <Badge
                            variant='outline'
                            className={cn(
                              'font-normal',
                              botStatusBadgeClass(link.state),
                            )}
                          >
                            {link.state}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {canExecute &&
                  detailItem.status !== 'done' &&
                  detailItem.status !== 'canceled' &&
                  handoffTargets.length > 0 && (
                    <section className='space-y-2 rounded-lg border p-3'>
                      <h3 className='flex items-center gap-1.5 text-sm font-medium'>
                        <ArrowRightLeft className='size-4' aria-hidden='true' />
                        交给另一个 Bot
                      </h3>
                      <p className='text-muted-foreground text-xs'>
                        在同一空间内把任务复制交接给另一个你有权使用的
                        Bot；两边会保留来源记录，重复提交不会重复创建。
                      </p>
                      <div className='space-y-1.5'>
                        <Label htmlFor='bot-item-handoff-target'>
                          目标 Bot
                        </Label>
                        <Select
                          value={handoffTargetId}
                          onValueChange={(value) => {
                            setHandoffTargetId(value)
                            setHandoffNote('')
                            handoffKeyRef.current = null
                            setActionError(null)
                          }}
                          disabled={handoffMutation.isPending}
                        >
                          <SelectTrigger id='bot-item-handoff-target'>
                            <SelectValue placeholder='选择目标 Bot' />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value='__none__'>选择目标 Bot</SelectItem>
                            {handoffTargets.map((candidate) => (
                              <SelectItem
                                key={candidate.id}
                                value={candidate.id}
                              >
                                {candidate.name}
                                {candidate.access_role === 'shared'
                                  ? '（共享）'
                                  : ''}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className='space-y-1.5'>
                        <Label htmlFor='bot-item-handoff-note'>
                          交接说明（可选）
                        </Label>
                        <Textarea
                          id='bot-item-handoff-note'
                          value={handoffNote}
                          onChange={(event) => {
                            setHandoffNote(event.target.value)
                            handoffKeyRef.current = null
                            setActionError(null)
                          }}
                          rows={2}
                          placeholder='说明已完成的背景和下一步'
                          disabled={handoffMutation.isPending}
                        />
                      </div>
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        onClick={() => handoffMutation.mutate()}
                        disabled={
                          handoffTargetId === '__none__' ||
                          handoffMutation.isPending
                        }
                        className='min-h-10 gap-1.5'
                      >
                        {handoffMutation.isPending && (
                          <Loader2
                            className='size-4 animate-spin'
                            aria-hidden='true'
                          />
                        )}
                        交接任务
                      </Button>
                    </section>
                  )}

                {(questionsQuery.data?.items.length ?? 0) > 0 && (
                  <section className='space-y-2'>
                    <h3 className='text-sm font-medium'>人工提问与答复</h3>
                    <div className='space-y-2'>
                      {(questionsQuery.data?.items ?? []).map((question) => (
                        <QuestionAnswerCard
                          key={question.id}
                          workspaceId={workspaceId}
                          botId={bot.id}
                          itemId={detailItem.id}
                          question={question}
                          canExecute={canExecute}
                          onAnswered={() => {
                            void invalidateBot()
                          }}
                        />
                      ))}
                    </div>
                  </section>
                )}

                <section className='space-y-2'>
                  <h3 className='flex items-center gap-1.5 text-sm font-medium'>
                    <MessageSquare className='size-4' aria-hidden='true' />
                    执行时间线
                  </h3>
                  {detailItem.events.length === 0 ? (
                    <p className='text-muted-foreground text-xs'>暂无事件。</p>
                  ) : (
                    <ol className='space-y-2 border-l pl-3'>
                      {[...detailItem.events]
                        .sort((a, b) => b.seq - a.seq)
                        .map((event) => (
                          <li key={event.id} className='relative text-xs'>
                            <span
                              className='bg-primary absolute top-1.5 -left-[17px] size-2 rounded-full'
                              aria-hidden='true'
                            />
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <span className='font-medium'>
                                {EVENT_KIND_LABELS[event.kind] ?? event.kind}
                              </span>
                              <span className='text-muted-foreground'>
                                {bootTimeLabel(event.actor_type)}
                              </span>
                              <span className='text-muted-foreground'>
                                {formatBotDateTime(event.created_at)}
                              </span>
                            </div>
                            {event.body && (
                              <p className='text-muted-foreground mt-0.5 whitespace-pre-wrap'>
                                {event.body}
                              </p>
                            )}
                          </li>
                        ))}
                    </ol>
                  )}
                </section>

                {canExecute && (
                  <section className='space-y-2'>
                    <Label htmlFor='bot-item-comment'>添加评论</Label>
                    <Textarea
                      id='bot-item-comment'
                      value={commentDraft}
                      onChange={(event) => setCommentDraft(event.target.value)}
                      rows={2}
                      placeholder='补充上下文、决定或备注'
                      disabled={commentMutation.isPending}
                    />
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      onClick={() => commentMutation.mutate()}
                      disabled={
                        !commentDraft.trim() || commentMutation.isPending
                      }
                      className='min-h-10 gap-1.5'
                    >
                      {commentMutation.isPending && (
                        <Loader2
                          className='size-4 animate-spin'
                          aria-hidden='true'
                        />
                      )}
                      添加评论
                    </Button>
                  </section>
                )}
              </>
            ) : (
              <p className='text-muted-foreground text-sm'>任务不存在或无权访问。</p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}

function bootTimeLabel(actorType: string): string {
  if (actorType === 'user') return '你'
  if (actorType === 'bot') return 'Bot'
  if (actorType === 'orca') return 'Orca'
  return actorType
}
