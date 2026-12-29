import { useEffect, useMemo, useRef, useState } from 'react'
import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  Bot,
  Clock3,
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
}

export function BotHomePanel({
  workspaceId,
  bot,
  scope,
  canExecute,
  onOpenItem,
}: BotHomePanelProps) {
  const queryClient = useQueryClient()
  const [selectedConversationId, setSelectedConversationId] = useState<
    string | null
  >(null)
  const [composer, setComposer] = useState('')
  const [linkedItemId, setLinkedItemId] = useState('__none__')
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
      return entries.filter((entry) => entry.questions.length > 0)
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
      toast.success('已创建 Bot 侧会话')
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
    mutationFn: (payload: {
      conversationId: string
      content: string
      itemId: string | null
      idempotencyKey: string
    }) =>
      sendBotMessage({
        workspaceId,
        botId: bot.id,
        conversationId: payload.conversationId,
        body: {
          content: payload.content,
          item_id: payload.itemId,
          idempotency_key: payload.idempotencyKey,
        },
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setSendError(null)
      pendingSendRef.current = null
      setComposer('')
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
    const itemId = linkedItemId === '__none__' ? null : linkedItemId
    const existing = pendingSendRef.current
    const key =
      existing &&
      existing.conversationId === activeConversation.id &&
      existing.content === content &&
      existing.itemId === itemId
        ? existing.key
        : createUuid()
    pendingSendRef.current = {
      conversationId: activeConversation.id,
      content,
      itemId,
      key,
    }
    sendMutation.mutate({
      conversationId: activeConversation.id,
      content,
      itemId,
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
    <div className='grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]'>
      <Card className='hidden h-fit lg:block'>
        <CardHeader className='space-y-3 pb-3'>
          <div className='flex items-center justify-between gap-2'>
            <CardTitle className='text-base'>Bot 会话</CardTitle>
            <Badge variant='outline' className='gap-1 font-normal'>
              <Sparkles className='size-3' aria-hidden='true' />
              <span>个人私有</span>
            </Badge>
          </div>
          <p className='text-muted-foreground text-xs'>
            主会话与侧会话共享当前 Bot 的私有记忆；切换会话可恢复各自上下文。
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
              <span>新建侧会话</span>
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
                            {conversation.title || 'Bot 会话'}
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

      <div className='min-w-0 space-y-4'>
        {homeError && (
          <Alert variant='destructive' role='alert'>
            <AlertTitle>初始化主会话失败</AlertTitle>
            <AlertDescription>{homeError}</AlertDescription>
          </Alert>
        )}

        {conversations.length > 0 && (
          <div className='lg:hidden'>
            <Label htmlFor='bot-conversation-mobile' className='mb-1.5 block'>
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
                      {conversation.title}（{conversationKindLabel(conversation)}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {canExecute && (
                <Button
                  type='button'
                  variant='outline'
                  size='icon'
                  aria-label='新建侧会话'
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

        {needsYou.length > 0 && (
          <section className='space-y-3' aria-label='等待你处理的 Bot 提问'>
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

        <Card className='flex min-h-[520px] flex-col overflow-hidden'>
          <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 border-b pb-3'>
            <div className='min-w-0 space-y-1'>
              <CardTitle className='flex items-center gap-2 text-base'>
                <Bot className='size-4' aria-hidden='true' />
                <span className='truncate'>
                  {activeConversation?.title ?? 'Bot Home'}
                </span>
              </CardTitle>
              <p className='text-muted-foreground text-xs'>
                {activeConversation
                  ? `${conversationKindLabel(activeConversation)} · 真实 AgentScope 后台执行`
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
              className='max-h-[420px] min-h-[260px] flex-1 space-y-3 overflow-y-auto p-4'
              aria-live='polite'
              aria-label='Bot 会话消息'
            >
              {!activeConversation ? (
                <div className='text-muted-foreground flex h-full min-h-[220px] flex-col items-center justify-center gap-2 text-center text-sm'>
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
                <div className='text-muted-foreground flex h-full min-h-[220px] flex-col items-center justify-center gap-2 text-center text-sm'>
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

            <div className='space-y-3 border-t p-4'>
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
              <div className='space-y-1.5'>
                <Label htmlFor='bot-home-composer'>发送消息</Label>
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
                      ? '输入消息，Ctrl/Cmd + Enter 发送…'
                      : '当前账号仅可查看，无法发送消息'
                  }
                  rows={3}
                  disabled={!canExecute || !activeConversation || sendMutation.isPending}
                />
              </div>
              <div className='flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between'>
                <div className='flex min-w-0 flex-1 flex-col gap-1.5 sm:max-w-xs'>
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
                    <SelectTrigger id='bot-home-item-link'>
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
                <Button
                  type='button'
                  onClick={submitMessage}
                  disabled={
                    !canExecute ||
                    !activeConversation ||
                    !composer.trim() ||
                    sendMutation.isPending
                  }
                  className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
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
              <p className='text-muted-foreground text-xs'>
                消息会进入真实 AgentScope 后台执行；执行完成不等同于业务验收。
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={newConversationOpen} onOpenChange={setNewConversationOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建 Bot 侧会话</DialogTitle>
            <DialogDescription>
              侧会话与主会话属于同一 Bot，可复用该 Bot 的私有记忆，也可独立恢复上下文。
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
