import { useEffect, useMemo, useRef, useState } from 'react'
import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  Bot,
  Clock3,
  ListTodo,
  Loader2,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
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
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { createUuid } from '@/lib/uuid'
import {
  createBotConversation,
  createBotItem,
  ensureBotHome,
  listBotConversations,
  listBotItemQuestions,
  listBotItems,
  listBotMessages,
  listBotRuns,
  sendBotMessage,
  type BotConversation,
  type BotItem,
  type BotMessage,
  type BotPublic,
  type BotQuestion,
  type BotRun,
} from '../api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { RequestIdCopyLine } from '../shared-badges'
import {
  BOT_RUN_STATUS_LABELS,
  botQueryKey,
  botStatusBadgeClass,
  formatBotDateTime,
  isActiveRunStatus,
  type BotQueryScope,
} from './keys'
import { QuestionAnswerCard } from './question-answer-card'

interface NeedsYouEntry {
  item: BotItem
  questions: BotQuestion[]
}

export interface BotHomePanelProps {
  workspaceId: string
  bot: BotPublic
  scope: BotQueryScope
  canExecute: boolean
  onOpenItem?: (itemId: string) => void
  onOpenTasks?: () => void
}

export function BotHomePanel({
  workspaceId,
  bot,
  scope,
  canExecute,
  onOpenItem,
  onOpenTasks,
}: BotHomePanelProps) {
  const queryClient = useQueryClient()
  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(null)
  const [composer, setComposer] = useState('')
  const [linkedItemId, setLinkedItemId] = useState('__none__')
  const [assignTask, setAssignTask] = useState(false)
  const [taskTitle, setTaskTitle] = useState('')
  const [taskDoneMeans, setTaskDoneMeans] = useState('')
  const [sendError, setSendError] = useState<string | null>(null)
  const [homeError, setHomeError] = useState<string | null>(null)
  const [newConversationOpen, setNewConversationOpen] = useState(false)
  const [newConversationTitle, setNewConversationTitle] = useState('')
  const [conversationError, setConversationError] = useState<string | null>(
    null,
  )
  const ensuredRef = useRef<string | null>(null)
  const pendingSendRef = useRef<{
    conversationId: string
    content: string
    itemId: string | null
    assignTask: boolean
    taskTitle: string
    taskDoneMeans: string
    createdItemId: string | null
    key: string
  } | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  const conversationsKey = botQueryKey(
    scope,
    bot.id,
    workspaceId,
    'conversations',
  )
  const conversationsQuery = useQuery({
    queryKey: conversationsKey,
    queryFn: () => listBotConversations({ workspaceId, botId: bot.id }),
    refetchInterval: 4000,
  })

  useEffect(() => {
    if (!canExecute || ensuredRef.current === bot.id) return
    ensuredRef.current = bot.id
    let cancelled = false
    void (async () => {
      try {
        await ensureBotHome({ workspaceId, botId: bot.id, requestId: createUuid() })
        if (cancelled) return
        setHomeError(null)
        await queryClient.invalidateQueries({ queryKey: conversationsKey })
      } catch (error) {
        if (cancelled) return
        setHomeError(formatApiErrorMessage(error, '初始化 Bot 主会话失败'))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bot.id, canExecute, conversationsKey, queryClient, workspaceId])

  const conversations = useMemo(
    () => conversationsQuery.data?.items ?? [],
    [conversationsQuery.data],
  )
  const homeConversation =
    conversations.find((conversation) => conversation.kind === 'home') ?? null
  const sideConversations = conversations.filter(
    (conversation) => conversation.kind !== 'home',
  )

  const activeConversation = useMemo(
    () =>
      conversations.find((item) => item.id === selectedConversationId) ??
      homeConversation ??
      conversations[0] ??
      null,
    [conversations, homeConversation, selectedConversationId],
  )

  const messagesQuery = useQuery({
    queryKey: botQueryKey(
      scope,
      bot.id,
      workspaceId,
      'messages',
      activeConversation?.id ?? 'none',
    ),
    queryFn: () =>
      listBotMessages({
        workspaceId,
        botId: bot.id,
        conversationId: activeConversation?.id ?? '',
      }),
    enabled: Boolean(activeConversation),
    refetchInterval: 2500,
  })

  const conversationRunsQuery = useQuery({
    queryKey: botQueryKey(
      scope,
      bot.id,
      workspaceId,
      'conversations',
      activeConversation?.id ?? 'none',
      'runs',
    ),
    queryFn: () =>
      listBotRuns({
        workspaceId,
        botId: bot.id,
        conversationId: activeConversation?.id,
      }),
    enabled: Boolean(activeConversation),
    refetchInterval: (query) =>
      query.state.data?.items.some((run) =>
        isActiveRunStatus(run.status),
      )
        ? 1500
        : 5000,
  })
  const latestRun: BotRun | null =
    conversationRunsQuery.data?.items[0] ?? null

  const linkableItemsQuery = useQuery({
    queryKey: botQueryKey(scope, bot.id, workspaceId, 'items'),
    queryFn: () => listBotItems({ workspaceId, botId: bot.id }),
    refetchInterval: 5000,
  })
  const linkableItems = (linkableItemsQuery.data?.items ?? []).filter(
    (item) => item.status !== 'done' && item.status !== 'canceled',
  )

  const needsYouKey = botQueryKey(
    scope,
    bot.id,
    workspaceId,
    'needs-you',
  )
  const needsYouQuery = useQuery({
    queryKey: needsYouKey,
    queryFn: async (): Promise<NeedsYouEntry[]> => {
      const itemsResponse = await listBotItems({
        workspaceId,
        botId: bot.id,
        status: 'needs_you',
      })
      const entries = await Promise.all(
        itemsResponse.items.map(async (item) => {
          const questions = await listBotItemQuestions({
            workspaceId,
            botId: bot.id,
            itemId: item.id,
          })
          return {
            item,
            questions: questions.items.filter(
              (question) => question.status === 'open',
            ),
          }
        }),
      )
      return entries.filter(
        (entry) =>
          entry.item.status === 'needs_you' || entry.questions.length > 0,
      )
    },
    refetchInterval: 3000,
  })
  const needsYou = needsYouQuery.data ?? []

  useEffect(() => {
    if ((messagesQuery.data?.items.length ?? 0) > 0) {
      messagesEndRef.current?.scrollIntoView({ block: 'end' })
    }
  }, [messagesQuery.data?.items.length, activeConversation?.id])

  const createConversationMutation = useMutation({
    mutationFn: (title: string) =>
      createBotConversation({
        workspaceId,
        botId: bot.id,
        title,
        requestId: createUuid(),
      }),
    onSuccess: async (conversation) => {
      setConversationError(null)
      setNewConversationOpen(false)
      setNewConversationTitle('')
      setSelectedConversationId(conversation.id)
      toast.success('已创建会话')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: conversationsKey }),
        queryClient.invalidateQueries({
          queryKey: botQueryKey(scope, bot.id),
        }),
      ])
    },
    onError: (error) => {
      setConversationError(
        formatApiErrorMessage(error, '创建侧会话失败，请重试'),
      )
    },
  })

  const sendMutation = useMutation({
    mutationFn: async (payload: {
      conversationId: string
      content: string
      itemId: string | null
      assignTask: boolean
      taskTitle: string
      taskDoneMeans: string
      createdItemId: string | null
      idempotencyKey: string
    }): Promise<{ run: BotRun; createdItemId: string | null }> => {
      let itemId = payload.itemId
      let createdItemId = payload.createdItemId
      if (payload.assignTask) {
        if (!createdItemId) {
          const createdItem = await createBotItem({
            workspaceId,
            botId: bot.id,
            body: {
              title:
                payload.taskTitle.trim() ||
                derivedTaskTitle(payload.content),
              description: payload.content,
              done_means: payload.taskDoneMeans.trim() || null,
              status: 'planned',
              conversation_id: payload.conversationId,
              source_kind: 'home',
              source_id: payload.conversationId,
            },
            requestId: createUuid(),
          })
          createdItemId = createdItem.id
          if (pendingSendRef.current?.key === payload.idempotencyKey) {
            pendingSendRef.current = {
              ...pendingSendRef.current,
              createdItemId,
            }
          }
        }
        itemId = createdItemId
      }
      const run = await sendBotMessage({
        workspaceId,
        botId: bot.id,
        conversationId: payload.conversationId,
        body: {
          content: payload.content,
          item_id: itemId,
          source_kind: 'home',
          source_id: payload.conversationId,
          source_label: 'Home 对话',
          idempotency_key: payload.idempotencyKey,
        },
        requestId: createUuid(),
      })
      return { run, createdItemId }
    },
    onSuccess: async ({ createdItemId }) => {
      setSendError(null)
      pendingSendRef.current = null
      setComposer('')
      setAssignTask(false)
      setTaskTitle('')
      setTaskDoneMeans('')
      if (createdItemId) {
        setLinkedItemId(createdItemId)
        toast.success('任务已创建并开始执行，可在任务面板查看进展')
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: botQueryKey(scope, bot.id) }),
      ])
    },
    onError: (error) => {
      setSendError(
        formatApiErrorMessage(error, '消息发送失败，内容已保留可重试'),
      )
    },
  })

  const submitMessage = () => {
    const content = composer.trim()
    if (!content || !activeConversation || !canExecute) return
    if (sendMutation.isPending) return
    const itemId = assignTask
      ? null
      : linkedItemId === '__none__'
        ? null
        : linkedItemId
    const existing = pendingSendRef.current
    const pendingMatches = Boolean(
      existing &&
      existing.conversationId === activeConversation.id &&
      existing.content === content &&
      existing.itemId === itemId &&
      existing.assignTask === assignTask &&
      existing.taskTitle === taskTitle &&
      existing.taskDoneMeans === taskDoneMeans,
    )
    const key =
      pendingMatches && existing ? existing.key : createUuid()
    pendingSendRef.current = {
      conversationId: activeConversation.id,
      content,
      itemId,
      assignTask,
      taskTitle,
      taskDoneMeans,
      createdItemId:
        pendingMatches && existing ? existing.createdItemId : null,
      key,
    }
    sendMutation.mutate({
      conversationId: activeConversation.id,
      content,
      itemId,
      assignTask,
      taskTitle,
      taskDoneMeans,
      createdItemId: pendingSendRef.current.createdItemId,
      idempotencyKey: key,
    })
  }

  const invalidateAfterAnswer = () => {
    void queryClient.invalidateQueries({ queryKey: botQueryKey(scope, bot.id) })
  }

  const conversationKindLabel = (conversation: BotConversation) => {
    if (conversation.kind === 'home') return '主会话'
    if (conversation.kind === 'channel') return '外部渠道'
    return '侧会话'
  }

  const selectConversation = (id: string) => {
    setSelectedConversationId(id)
    setSendError(null)
    pendingSendRef.current = null
  }

  return (
    <div className='grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)]'>
      <Card className='hidden h-fit lg:block'>
        <CardHeader className='space-y-2 pb-2'>
          <div className='flex items-center justify-between gap-2'>
            <CardTitle className='text-sm'>会话</CardTitle>
            <Badge variant='outline' className='font-normal'>
              我的会话
            </Badge>
          </div>
          <p className='text-muted-foreground text-xs'>
            切换会话可恢复各自上下文。
          </p>
          {canExecute && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='w-full gap-1.5'
              onClick={() => {
                setNewConversationTitle('')
                setConversationError(null)
                setNewConversationOpen(true)
              }}
            >
              <Plus className='size-3.5' aria-hidden='true' />
              <span>新建会话</span>
            </Button>
          )}
        </CardHeader>
        <CardContent className='space-y-2'>
          {conversationsQuery.isLoading ? (
            <div className='space-y-2'>
              <Skeleton className='h-14 w-full' />
              <Skeleton className='h-14 w-full' />
            </div>
          ) : conversationsQuery.isError ? (
            <Alert variant='destructive' role='alert'>
              <AlertTitle>加载会话失败</AlertTitle>
              <AlertDescription className='space-y-2'>
                {formatApiErrorMessage(conversationsQuery.error, '请稍后重试')}
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  className='gap-1.5'
                  onClick={() => void conversationsQuery.refetch()}
                >
                  <RefreshCw className='size-3.5' aria-hidden='true' />
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          ) : conversations.length === 0 ? (
            <p className='text-muted-foreground text-sm'>
              {canExecute
                ? '正在初始化主会话…'
                : '尚无会话。当前账号缺少执行权限，无法创建主会话。'}
            </p>
          ) : (
            <ul className='space-y-1.5' aria-label='Bot 会话列表'>
              {[homeConversation, ...sideConversations]
                .filter((item): item is BotConversation => Boolean(item))
                .map((conversation) => {
                  const active = conversation.id === activeConversation?.id
                  return (
                    <li key={conversation.id}>
                      <button
                        type='button'
                        onClick={() => selectConversation(conversation.id)}
                        aria-current={active ? 'true' : undefined}
                        className={cn(
                          'w-full rounded-lg border p-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          active
                            ? 'border-primary/50 bg-primary/5'
                            : 'border-border hover:bg-muted/60',
                        )}
                      >
                        <div className='flex items-center justify-between gap-2'>
                          <span className='truncate text-sm font-medium'>
                            {conversation.kind === 'home'
                              ? '主会话'
                              : conversation.title || '会话'}
                          </span>
                          <Badge
                            variant='outline'
                            className='shrink-0 text-[10px] font-normal'
                          >
                            {conversationKindLabel(conversation)}
                          </Badge>
                        </div>
                        <p className='text-muted-foreground mt-1 flex items-center gap-1 text-[11px]'>
                          <Clock3 className='size-3' aria-hidden='true' />
                          {conversation.last_message_at
                            ? formatBotDateTime(conversation.last_message_at)
                            : '尚无消息'}
                        </p>
                      </button>
                    </li>
                  )
                })}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className='min-w-0 space-y-3'>
        {homeError && (
          <Alert variant='destructive' role='alert'>
            <AlertTitle>初始化主会话失败</AlertTitle>
            <AlertDescription>{homeError}</AlertDescription>
          </Alert>
        )}

        {conversations.length > 0 && (
          <div className='lg:hidden'>
            <Label htmlFor='bot-conversation-mobile' className='sr-only'>
              当前会话
            </Label>
            <div className='flex gap-2'>
              <Select
                value={activeConversation?.id ?? ''}
                onValueChange={selectConversation}
              >
                <SelectTrigger id='bot-conversation-mobile' className='min-w-0 flex-1'>
                  <SelectValue placeholder='选择会话' />
                </SelectTrigger>
                <SelectContent>
                  {conversations.map((conversation) => (
                    <SelectItem key={conversation.id} value={conversation.id}>
                      {conversation.kind === 'home'
                        ? '主会话'
                        : conversation.title}
                      （{conversationKindLabel(conversation)}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {canExecute && (
                <Button
                  type='button'
                  variant='outline'
                  size='icon'
                  aria-label='新建会话'
                  onClick={() => {
                    setNewConversationTitle('')
                    setConversationError(null)
                    setNewConversationOpen(true)
                  }}
                >
                  <MessageSquarePlus className='size-4' aria-hidden='true' />
                </Button>
              )}
            </div>
          </div>
        )}

        <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2'>
          <div className='flex min-w-0 items-center gap-2'>
            <ListTodo className='size-4 shrink-0' aria-hidden='true' />
            <span className='text-sm font-medium'>待我处理</span>
            <Badge
              variant='outline'
              aria-label={`待我处理 ${needsYou.length} 项`}
              className={cn(
                'font-normal tabular-nums',
                needsYou.length > 0 && 'border-orange-500/40 text-orange-700 dark:text-orange-300',
              )}
            >
              {needsYou.length}
            </Badge>
            <span className='text-muted-foreground hidden truncate text-xs sm:inline'>
              {needsYou.length > 0
                ? '有待答复的问题或需要你决定的任务'
                : '暂无需要你处理的事项'}
            </span>
          </div>
          {onOpenTasks && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={onOpenTasks}
              className='min-h-8 shrink-0'
            >
              任务面板
            </Button>
          )}
        </div>

        {needsYou.length > 0 && (
          <section
            className='max-h-[280px] space-y-2 overflow-y-auto rounded-lg border p-2.5'
            aria-label='等待你处理的 Bot 提问'
          >
            {needsYou.map(({ item, questions }) => (
              <div key={`${item.id}-${questions[0]?.id ?? ''}`} className='space-y-2'>
                <div className='flex flex-wrap items-center gap-2 px-0.5'>
                  <span className='text-sm font-medium'>
                    任务 #{item.number} {item.title}
                  </span>
                  <Badge
                    variant='outline'
                    className={cn(
                      'font-normal',
                      botStatusBadgeClass(item.status),
                    )}
                  >
                    需要你
                  </Badge>
                  {onOpenItem && (
                    <Button
                      type='button'
                      variant='link'
                      size='sm'
                      className='h-auto px-1 py-0 text-xs'
                      onClick={() => onOpenItem(item.id)}
                    >
                      查看任务详情
                    </Button>
                  )}
                </div>
                {questions.length === 0 && (
                  <p className='text-muted-foreground text-xs'>
                    这个任务正在等你处理，请打开任务查看详情。
                  </p>
                )}
                {questions.map((question) => (
                  <QuestionAnswerCard
                    key={question.id}
                    workspaceId={workspaceId}
                    botId={bot.id}
                    itemId={item.id}
                    question={question}
                    canExecute={canExecute}
                    onAnswered={invalidateAfterAnswer}
                  />
                ))}
              </div>
            ))}
          </section>
        )}

        <Card className='flex flex-col gap-0 overflow-hidden py-0'>
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 max-sm:has-[div:only-child]:hidden'>
            <div className='min-w-0'>
              <CardTitle className='flex items-center gap-2 text-sm'>
                <Bot className='size-4' aria-hidden='true' />
                <span className='truncate'>
                  {activeConversation?.kind === 'home'
                    ? 'Home'
                    : activeConversation?.title ?? 'Home'}
                </span>
              </CardTitle>
              <p className='text-muted-foreground text-xs'>
                {activeConversation
                  ? conversationKindLabel(activeConversation)
                  : '选择或等待主会话初始化'}
                {!bot.memory_enabled && ' · 记忆已关闭'}
              </p>
            </div>
            {latestRun && isActiveRunStatus(latestRun.status) && (
              <Badge
                variant='outline'
                className={cn(
                  'gap-1.5 font-normal',
                  botStatusBadgeClass(latestRun.status),
                )}
              >
                <Loader2 className='size-3 animate-spin' aria-hidden='true' />
                <span>
                  {BOT_RUN_STATUS_LABELS[latestRun.status] ?? latestRun.status}
                </span>
              </Badge>
            )}
          </CardHeader>

          <CardContent className='flex min-h-0 flex-1 flex-col gap-0 p-0'>
            <div
              className='h-[clamp(100px,calc(100dvh-740px),240px)] sm:h-[clamp(160px,26vh,300px)] space-y-3 overflow-y-auto p-3'
              aria-live='polite'
              aria-label='Bot 会话消息'
            >
              {!activeConversation ? (
                <div className='text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-center text-sm'>
                  <Bot className='size-8 opacity-50' aria-hidden='true' />
                  <p>还没有可用的 Bot 会话。</p>
                </div>
              ) : messagesQuery.isLoading ? (
                <div className='space-y-3'>
                  <Skeleton className='h-12 w-2/3' />
                  <Skeleton className='ml-auto h-12 w-1/2' />
                </div>
              ) : messagesQuery.isError ? (
                <Alert variant='destructive' role='alert'>
                  <AlertTitle>加载消息失败</AlertTitle>
                  <AlertDescription className='space-y-2'>
                    {formatApiErrorMessage(messagesQuery.error, '请稍后重试')}
                    <RequestIdCopyLine
                      requestId={extractErrorRequestId(messagesQuery.error)}
                    />
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => void messagesQuery.refetch()}
                      className='gap-1.5'
                    >
                      <RefreshCw className='size-3.5' aria-hidden='true' />
                      重试
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : (messagesQuery.data?.items.length ?? 0) === 0 ? (
                <div className='text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-center text-sm'>
                  <Sparkles className='size-7 opacity-50' aria-hidden='true' />
                  <p>向 Bot 发送消息开始工作，例如创建任务或询问进展。</p>
                </div>
              ) : (
                (messagesQuery.data?.items ?? []).map((message) => (
                  <MessageBubble key={message.id} message={message} />
                ))
              )}
              {latestRun && latestRun.status === 'failed' && (
                <Alert variant='destructive' role='alert'>
                  <AlertTitle>最近一次执行失败</AlertTitle>
                  <AlertDescription>
                    {latestRun.error || '执行失败，请在“执行记录”中查看或重试。'}
                  </AlertDescription>
                </Alert>
              )}
              {latestRun &&
                latestRun.status === 'waiting' &&
                needsYou.length === 0 && (
                  <Alert>
                    <AlertTitle>Bot 正在等待你的答复</AlertTitle>
                    <AlertDescription>
                      执行已暂停，请在“任务”中打开关联任务并答复提问。
                    </AlertDescription>
                  </Alert>
                )}
              <div ref={messagesEndRef} />
            </div>

            <div className='space-y-2 border-t p-3'>
              {sendError && (
                <Alert variant='destructive' role='alert'>
                  <AlertTitle>消息发送失败</AlertTitle>
                  <AlertDescription>
                    {sendError}
                    <RequestIdCopyLine
                      requestId={extractErrorRequestId(sendMutation.error)}
                    />
                  </AlertDescription>
                </Alert>
              )}
              {!activeConversation && canExecute && (
                <p className='text-muted-foreground text-sm'>
                  正在创建主会话，请稍候…
                </p>
              )}
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <Label htmlFor='bot-home-composer' className='text-xs'>
                  发送消息
                </Label>
                <label className='flex cursor-pointer items-center gap-1.5 text-xs'>
                  <Checkbox
                    id='bot-home-assign-task'
                    checked={assignTask}
                    onCheckedChange={(checked) => {
                      setAssignTask(checked === true)
                      pendingSendRef.current = null
                    }}
                    disabled={
                      !canExecute || !activeConversation || sendMutation.isPending
                    }
                    aria-label='交办为任务'
                  />
                  <span>交办为任务</span>
                </label>
              </div>
              <div className='space-y-2'>
                <Textarea
                  id='bot-home-composer'
                  value={composer}
                  onChange={(event) => {
                    setComposer(event.target.value)
                    setSendError(null)
                  }}
                  onKeyDown={(event) => {
                    if (
                      (event.metaKey || event.ctrlKey) &&
                      event.key === 'Enter'
                    ) {
                      event.preventDefault()
                      submitMessage()
                    }
                  }}
                  placeholder={
                    canExecute
                      ? '输入消息，例如“帮我确认发布环境并整理结论”…'
                      : '当前账号仅可查看，无法发送消息'
                  }
                  rows={2}
                  className='min-h-16 resize-y'
                  disabled={!canExecute || !activeConversation || sendMutation.isPending}
                />
                {assignTask && (
                  <div className='grid gap-2 sm:grid-cols-2'>
                    <div className='space-y-1'>
                      <Label
                        htmlFor='bot-home-task-title'
                        className='text-xs font-normal'
                      >
                        任务标题
                      </Label>
                      <Input
                        id='bot-home-task-title'
                        value={taskTitle}
                        onChange={(event) => {
                          setTaskTitle(event.target.value)
                          pendingSendRef.current = null
                        }}
                        placeholder='默认使用消息首行'
                        maxLength={240}
                        disabled={sendMutation.isPending}
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label
                        htmlFor='bot-home-task-done-means'
                        className='text-xs font-normal'
                      >
                        完成标准（可选）
                      </Label>
                      <Input
                        id='bot-home-task-done-means'
                        value={taskDoneMeans}
                        onChange={(event) => {
                          setTaskDoneMeans(event.target.value)
                          pendingSendRef.current = null
                        }}
                        placeholder='例如：结论已核对并记录'
                        disabled={sendMutation.isPending}
                      />
                    </div>
                  </div>
                )}
              </div>
              <div className='flex items-end justify-between gap-2'>
                {assignTask ? (
                  <p className='text-muted-foreground text-xs'>
                    发送后会创建新任务，并把这次执行关联到该任务。
                  </p>
                ) : (
                  <div className='flex min-w-0 flex-1 flex-col gap-1 sm:max-w-xs'>
                    <Label
                      htmlFor='bot-home-item-link'
                      className='text-muted-foreground text-xs font-normal'
                    >
                      关联任务（可选）
                    </Label>
                    <Select
                      value={linkedItemId}
                      onValueChange={(value) => {
                        setLinkedItemId(value)
                        pendingSendRef.current = null
                      }}
                      disabled={!canExecute || !activeConversation}
                    >
                      <SelectTrigger id='bot-home-item-link' className='min-h-9'>
                        <SelectValue placeholder='不关联任务' />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value='__none__'>不关联任务</SelectItem>
                        {linkableItems.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            #{item.number} {item.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <Button
                  type='button'
                  onClick={submitMessage}
                  disabled={
                    !canExecute ||
                    !activeConversation ||
                    !composer.trim() ||
                    sendMutation.isPending
                  }
                  className='min-h-10 shrink-0 gap-1.5 sm:min-h-9'
                >
                  {sendMutation.isPending ? (
                    <Loader2
                      className='size-4 animate-spin'
                      aria-hidden='true'
                    />
                  ) : (
                    <Send className='size-4' aria-hidden='true' />
                  )}
                  <span>{sendMutation.isPending ? '发送中…' : '发送'}</span>
                </Button>
              </div>
              <p className='text-muted-foreground text-[11px]'>
                执行完成后，请在任务中确认验收结果。
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={newConversationOpen} onOpenChange={setNewConversationOpen}>
        <DialogContent>
          <DialogHeader>
        <DialogTitle>新建会话</DialogTitle>
            <DialogDescription>
          每个会话独立恢复上下文；同一 Bot 下可共享记忆。
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              const title = newConversationTitle.trim()
              if (!title) {
                setConversationError('请输入会话标题')
                return
              }
              createConversationMutation.mutate(title)
            }}
            className='space-y-4'
          >
            <div className='space-y-1.5'>
              <Label htmlFor='bot-side-conversation-title'>会话标题</Label>
              <Input
                id='bot-side-conversation-title'
                value={newConversationTitle}
                onChange={(event) => {
                  setNewConversationTitle(event.target.value)
                  setConversationError(null)
                }}
                placeholder='例如：发布准备'
                maxLength={120}
                disabled={createConversationMutation.isPending}
              />
            </div>
            {conversationError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  {conversationError}
                  <RequestIdCopyLine
                    requestId={extractErrorRequestId(
                      createConversationMutation.error,
                    )}
                  />
                </AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                onClick={() => setNewConversationOpen(false)}
                disabled={createConversationMutation.isPending}
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={createConversationMutation.isPending}
                className='gap-1.5'
              >
                {createConversationMutation.isPending && (
                  <Loader2
                    className='size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                创建会话
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function MessageBubble({ message }: { message: BotMessage }) {
  const isUser = message.role === 'user'
  return (
    <div
      className={cn(
        'flex w-full flex-col gap-1',
        isUser ? 'items-end' : 'items-start',
      )}
    >
      <div className='text-muted-foreground flex items-center gap-1.5 px-1 text-[11px]'>
        <span>{isUser ? '你' : 'Bot'}</span>
        <span>{formatBotDateTime(message.created_at)}</span>
        {message.run_id && !isUser && (
          <Badge variant='outline' className='h-4 px-1 text-[10px] font-normal'>
            执行回报
          </Badge>
        )}
      </div>
      <div
        className={cn(
          'max-w-[92%] rounded-2xl border px-3.5 py-2.5 text-sm whitespace-pre-wrap shadow-xs sm:max-w-[80%]',
          isUser
            ? 'bg-primary text-primary-foreground border-primary rounded-br-sm'
            : 'bg-muted/60 rounded-bl-sm',
        )}
      >
        {message.content}
      </div>
    </div>
  )
}

function derivedTaskTitle(content: string): string {
  const firstLine =
    content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? '新任务'
  return firstLine.slice(0, 120)
}
