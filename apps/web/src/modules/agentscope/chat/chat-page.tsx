import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  Lock,
  PanelLeft,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Square,
  Wrench,
} from 'lucide-react'
import { toast } from 'sonner'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { AgentPagesNav } from '../agent-pages-nav'
import { listAgents, type AgentPublic } from '../api/agents'
import { listCredentials } from '../api/credentials'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import {
  createSession,
  getSession,
  interruptSession,
  listSessionMessages,
  listSessions,
  submitToolApproval,
  updateSession,
  type SessionPublic,
} from '../api/sessions'
import { streamSessionEvents } from '../api/stream'
import { ModelSelector } from '../model-selector'
import { computeAgentScopePermissions } from '../permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from '../shared-badges'
import {
  chatStreamReducer,
  createInitialChatStreamState,
  hasPendingToolApproval,
  type ChatTimelineMessage,
  type HistoryMessageInput,
  type ToolApprovalContentBlock,
  type ToolCallContentBlock,
} from './stream-reducer'

export interface ChatPageProps {
  workspaceId: string
  sessionId?: string
  initialAgentId?: string
}

function historyToTimeline(
  messages: HistoryMessageInput[],
): ChatTimelineMessage[] {
  return chatStreamReducer(createInitialChatStreamState(), {
    type: 'LOAD_HISTORY',
    messages,
  }).messages
}

function ToolCallCard({ block }: { block: ToolCallContentBlock }) {
  const [open, setOpen] = useState(false)

  const statusLabel =
    block.status === 'running'
      ? '执行中'
      : block.status === 'failed'
        ? '执行失败'
        : '已完成'

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className='rounded-md border bg-background/80'
    >
      <CollapsibleTrigger asChild>
        <button
          type='button'
          aria-expanded={open}
          className='flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-muted/50'
        >
          <span className='flex min-w-0 items-center gap-2 font-medium'>
            <Wrench className='size-3.5 shrink-0' aria-hidden='true' />
            <span className='truncate font-mono'>{block.name}</span>
          </span>
          <span className='flex shrink-0 items-center gap-1.5'>
            <Badge
              variant={
                block.status === 'failed'
                  ? 'destructive'
                  : block.status === 'running'
                    ? 'secondary'
                    : 'outline'
              }
              className='text-[11px]'
            >
              {statusLabel}
            </Badge>
            {open ? (
              <ChevronDown className='size-4' aria-hidden='true' />
            ) : (
              <ChevronRight className='size-4' aria-hidden='true' />
            )}
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className='border-t px-3 py-2.5 text-xs space-y-2'>
        {block.argumentsText && (
          <div>
            <p className='mb-1 font-medium text-muted-foreground'>参数</p>
            <pre className='max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all'>
              {block.argumentsText}
            </pre>
          </div>
        )}
        {block.resultText && (
          <div>
            <p className='mb-1 font-medium text-muted-foreground'>输出</p>
            <pre className='max-h-56 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all'>
              {block.resultText}
            </pre>
          </div>
        )}
        {!block.argumentsText && !block.resultText && (
          <p className='text-muted-foreground'>暂无参数或输出详情。</p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

function ToolApprovalCard({
  block,
  canExecute,
  readOnlyReason,
  onSubmitDecision,
}: {
  block: ToolApprovalContentBlock
  canExecute: boolean
  readOnlyReason: string | null
  onSubmitDecision: (approvalId: string, approved: boolean, reason: string) => void
}) {
  const headingId = useId()
  const reasonInputId = useId()
  const [reason, setReason] = useState('')
  const [historyArgsOpen, setHistoryArgsOpen] = useState(false)
  const summaryRef = useRef<HTMLDivElement | null>(null)
  const wasSubmittingRef = useRef(false)

  const isPending = block.status === 'pending'
  const isSubmitting = Boolean(block.submittingDecision)

  useEffect(() => {
    if (isSubmitting) {
      wasSubmittingRef.current = true
      return
    }
    if (wasSubmittingRef.current && !isPending) {
      wasSubmittingRef.current = false
      summaryRef.current?.focus()
    }
  }, [isSubmitting, isPending])

  const statusMeta =
    block.status === 'approved'
      ? {
          icon: ShieldCheck,
          label: '已允许本次执行',
          variant: 'secondary' as const,
        }
      : block.status === 'denied'
        ? {
            icon: ShieldX,
            label: '已拒绝执行',
            variant: 'destructive' as const,
          }
        : block.status === 'expired'
          ? {
              icon: Clock,
              label: '已超时失效',
              variant: 'outline' as const,
            }
          : block.status === 'conflict'
            ? {
                icon: ShieldAlert,
                label: '状态已变更',
                variant: 'outline' as const,
              }
            : {
                icon: ShieldAlert,
                label: isSubmitting ? '正在提交…' : '待审批',
                variant: 'default' as const,
              }
  const StatusIcon = statusMeta.icon

  return (
    <section
      role='region'
      aria-labelledby={headingId}
      className='rounded-md border border-amber-500/40 bg-background p-3 space-y-2.5 text-xs min-w-0'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div id={headingId} className='flex min-w-0 items-center gap-2 font-medium'>
          <StatusIcon className='size-4 shrink-0 text-amber-600 dark:text-amber-400' aria-hidden='true' />
          <span className='font-mono break-all'>{block.toolName}</span>
        </div>
        <div className='flex flex-wrap items-center gap-1.5'>
          <Badge variant='outline' className='text-[11px] font-normal'>
            人工确认 · ask
          </Badge>
          <Badge variant={statusMeta.variant} className='text-[11px]'>
            {statusMeta.label}
          </Badge>
        </div>
      </div>

      {block.policyReason && (
        <p className='text-muted-foreground'>{block.policyReason}</p>
      )}

      {block.expiresAt && isPending && (
        <p className='text-[11px] text-muted-foreground'>
          有效期至：{new Date(block.expiresAt).toLocaleTimeString()}
        </p>
      )}

      {isPending ? (
        <div className='space-y-1'>
          <p className='font-medium text-muted-foreground'>调用入参预览</p>
          <pre className='max-h-56 max-w-full overflow-x-auto overflow-y-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all'>
            {block.argumentsText || '无额外入参'}
          </pre>
        </div>
      ) : (
        <div ref={summaryRef} tabIndex={-1} className='space-y-1.5 outline-none'>
          {block.decisionReason && (
            <p className='text-muted-foreground'>
              审批备注：{block.decisionReason}
            </p>
          )}
          <Collapsible open={historyArgsOpen} onOpenChange={setHistoryArgsOpen}>
            <CollapsibleTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                aria-expanded={historyArgsOpen}
                className='min-h-11 h-auto px-2 py-1 text-xs gap-1'
              >
                {historyArgsOpen ? (
                  <ChevronDown className='size-3.5' aria-hidden='true' />
                ) : (
                  <ChevronRight className='size-3.5' aria-hidden='true' />
                )}
                <span>{historyArgsOpen ? '收起调用入参' : '查看调用入参'}</span>
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <pre className='mt-1 max-h-48 max-w-full overflow-x-auto overflow-y-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all'>
                {block.argumentsText || '无额外入参'}
              </pre>
            </CollapsibleContent>
          </Collapsible>
        </div>
      )}

      {block.errorMessage && (
        <Alert
          variant={block.status === 'expired' ? 'default' : 'destructive'}
          role={block.status === 'expired' ? 'status' : 'alert'}
        >
          <AlertDescription>
            <p>{block.errorMessage}</p>
            <RequestIdCopyLine requestId={block.errorRequestId} />
          </AlertDescription>
        </Alert>
      )}

      {isPending && canExecute && (
        <div className='space-y-2 pt-1'>
          <div className='space-y-1'>
            <Label htmlFor={reasonInputId} className='text-xs'>
              审批备注（可选）
            </Label>
            <Input
              id={reasonInputId}
              value={reason}
              maxLength={500}
              disabled={isSubmitting}
              onChange={(e) => setReason(e.target.value)}
              placeholder='可选：说明允许或拒绝原因，将记入工作空间工具审计日志'
              className='text-xs'
            />
          </div>
          <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
            <Button
              type='button'
              size='sm'
              disabled={isSubmitting}
              aria-busy={block.submittingDecision === 'approve'}
              onClick={() => onSubmitDecision(block.approvalId, true, reason)}
              className='min-h-11 gap-1.5'
            >
              {block.submittingDecision === 'approve' && (
                <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              )}
              <span>
                {block.submittingDecision === 'approve'
                  ? '正在提交允许…'
                  : '允许本次执行'}
              </span>
            </Button>
            <Button
              type='button'
              size='sm'
              variant='destructive'
              disabled={isSubmitting}
              aria-busy={block.submittingDecision === 'deny'}
              onClick={() => onSubmitDecision(block.approvalId, false, reason)}
              className='min-h-11 gap-1.5'
            >
              {block.submittingDecision === 'deny' && (
                <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              )}
              <span>
                {block.submittingDecision === 'deny'
                  ? '正在提交拒绝…'
                  : '拒绝执行'}
              </span>
            </Button>
          </div>
        </div>
      )}

      {isPending && !canExecute && (
        <p className='rounded bg-muted px-2.5 py-2 text-xs text-muted-foreground'>
          当前处于只读状态（{readOnlyReason || '无执行权限'}），无法提交工具审批决策。
        </p>
      )}
    </section>
  )
}

export function ChatPage({
  workspaceId,
  sessionId,
  initialAgentId,
}: ChatPageProps) {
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

  const [streamState, dispatch] = useReducer(
    chatStreamReducer,
    undefined,
    createInitialChatStreamState,
  )
  const [liveOwnerKey, setLiveOwnerKey] = useState<string | null>(null)
  const [draftInput, setDraftInput] = useState('')
  const [isConnectingSend, setIsConnectingSend] = useState(false)
  const [submitError, setSubmitError] = useState<{
    message: string
    requestId?: string
  } | null>(null)
  const [sidebarDrawerOpen, setSidebarDrawerOpen] = useState(false)
  const [mobileConfigOpen, setMobileConfigOpen] = useState(false)
  const [notFoundSessionNotice, setNotFoundSessionNotice] = useState<string | null>(null)
  const [selectedAgentOverride, setSelectedAgentOverride] = useState<string | null>(null)
  const [selectedCredOverride, setSelectedCredOverride] = useState<string | null>(null)
  const [selectedModelOverride, setSelectedModelOverride] = useState<string | null>(null)
  const [showScrollBottom, setShowScrollBottom] = useState(false)

  const streamAbortRef = useRef<AbortController | null>(null)
  const streamSessionIdRef = useRef<string | null>(null)
  const nearBottomRef = useRef(true)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null)
  const inFlightApprovalsRef = useRef<Set<string>>(new Set())

  const agentSelectId = useId()
  const messageInputId = useId()
  const mobileDrawerId = useId()

  const abortActiveStream = useCallback(() => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort()
      streamAbortRef.current = null
    }
    streamSessionIdRef.current = null
  }, [])

  // Abort SSE on unmount or when tenant / workspace / actor changes.
  useEffect(() => {
    return () => {
      abortActiveStream()
    }
  }, [abortActiveStream, tenantId, workspaceId, user?.id])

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

  const credentialsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'credentials',
    ),
    queryFn: () => listCredentials({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const sessionsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'sessions',
      { page: 1, pageSize: 50 },
    ),
    queryFn: () => listSessions({ workspaceId, page: 1, pageSize: 50 }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const activeSessionQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'session',
      sessionId ?? 'none',
    ),
    queryFn: () => getSession({ workspaceId, sessionId: sessionId! }),
    enabled: Boolean(workspaceId && perms.canRead && sessionId),
    retry: false,
  })

  const messagesQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'session-messages',
      sessionId ?? 'none',
    ),
    queryFn: () => listSessionMessages({ workspaceId, sessionId: sessionId! }),
    enabled: Boolean(
      workspaceId && perms.canRead && sessionId && !activeSessionQuery.isError,
    ),
    retry: false,
  })

  const isSession404 =
    Boolean(sessionId) &&
    ((activeSessionQuery.isError &&
      activeSessionQuery.error instanceof ApiError &&
      activeSessionQuery.error.status === 404) ||
      (messagesQuery.isError &&
        messagesQuery.error instanceof ApiError &&
        messagesQuery.error.status === 404))

  // Clean up stale ?sessionId URL parameter & cache immediately when server isolates with 404.
  useEffect(() => {
    if (!isSession404 || !sessionId) return
    abortActiveStream()
    queryClient.removeQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'session',
        sessionId,
      ),
    })
    queryClient.removeQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'session-messages',
        sessionId,
      ),
    })
    void queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'sessions',
      ),
    })
    void navigate({
      to: '/w/$workspaceId/chat',
      params: { workspaceId },
      search: { agentId: initialAgentId },
      replace: true,
    })
    queueMicrotask(() => {
      setNotFoundSessionNotice(
        '该会话不存在、已被删除，或不属于当前账号与工作空间。',
      )
    })
  }, [
    isSession404,
    sessionId,
    abortActiveStream,
    queryClient,
    user?.id,
    tenantId,
    workspaceId,
    navigate,
    initialAgentId,
  ])

  const agents = agentsQuery.data?.items ?? []
  const credentials = credentialsQuery.data?.items ?? []
  const sessions = sessionsQuery.data?.items ?? []
  const activeSession: SessionPublic | undefined = activeSessionQuery.data

  const resolvedAgentId =
    selectedAgentOverride ??
    activeSession?.agent_id ??
    initialAgentId ??
    agents[0]?.id ??
    ''
  const selectedAgentObj: AgentPublic | undefined = agents.find(
    (a) => a.id === resolvedAgentId,
  )

  const resolvedCredentialId =
    selectedCredOverride ??
    activeSession?.credential_id ??
    (selectedAgentObj?.default_credential_available
      ? selectedAgentObj.default_credential_id ?? ''
      : '')
  const resolvedModel =
    selectedModelOverride ??
    activeSession?.model ??
    (selectedAgentObj?.default_credential_available
      ? selectedAgentObj.default_model ?? ''
      : '')

  const hasLiveOverlay = Boolean(liveOwnerKey && liveOwnerKey === (sessionId ?? null))
  const historyMessages: ChatTimelineMessage[] = sessionId && messagesQuery.data?.items
    ? historyToTimeline(messagesQuery.data.items)
    : []
  const renderedMessages = hasLiveOverlay ? streamState.messages : historyMessages

  const isStreaming =
    streamState.phase === 'streaming' ||
    streamState.phase === 'reconnecting' ||
    streamState.phase === 'interrupting'

  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el || !nearBottomRef.current) return
    el.scrollTop = el.scrollHeight
  }, [renderedMessages.length, streamState.messages])

  const handleTimelineScroll = () => {
    const el = scrollContainerRef.current
    if (!el) return
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = distanceToBottom <= 48
    nearBottomRef.current = nearBottom
    setShowScrollBottom(!nearBottom && renderedMessages.length > 0)
  }

  const scrollToBottom = () => {
    const el = scrollContainerRef.current
    if (!el) return
    nearBottomRef.current = true
    el.scrollTop = el.scrollHeight
    setShowScrollBottom(false)
  }

  const selectSession = (nextSessionId: string) => {
    if (nextSessionId !== sessionId) {
      abortActiveStream()
      dispatch({ type: 'RESET' })
      setLiveOwnerKey(null)
    }
    setNotFoundSessionNotice(null)
    setSubmitError(null)
    setSelectedAgentOverride(null)
    setSelectedCredOverride(null)
    setSelectedModelOverride(null)
    setSidebarDrawerOpen(false)
    void navigate({
      to: '/w/$workspaceId/chat',
      params: { workspaceId },
      search: { sessionId: nextSessionId },
    })
  }

  const startNewSessionDraft = () => {
    abortActiveStream()
    dispatch({ type: 'RESET' })
    setLiveOwnerKey(null)
    setNotFoundSessionNotice(null)
    setSubmitError(null)
    setSelectedAgentOverride(null)
    setSelectedCredOverride(null)
    setSelectedModelOverride(null)
    setSidebarDrawerOpen(false)
    void navigate({
      to: '/w/$workspaceId/chat',
      params: { workspaceId },
      search: {},
    })
  }

  const handleAgentSelection = async (nextAgentId: string) => {
    const picked = agents.find((a) => a.id === nextAgentId)
    const nextCred = picked?.default_credential_available
      ? (picked.default_credential_id ?? '')
      : resolvedCredentialId
    const nextModel =
      picked?.default_credential_available && picked.default_model
        ? picked.default_model
        : nextCred === resolvedCredentialId
          ? resolvedModel
          : ''
    setSelectedAgentOverride(nextAgentId)
    setSelectedCredOverride(nextCred)
    setSelectedModelOverride(nextModel)

    if (sessionId && perms.canExecute && !isStreaming) {
      try {
        const hasCompleteBinding = Boolean(nextCred && nextModel)
        await updateSession({
          workspaceId,
          sessionId,
          body: hasCompleteBinding
            ? {
                agent_id: nextAgentId,
                credential_id: nextCred,
                model: nextModel,
              }
            : { agent_id: nextAgentId },
        })
        await queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'session',
            sessionId,
          ),
        })
      } catch (err) {
        toast.error(formatApiErrorMessage(err, '更新会话智能体失败'))
      }
    }
  }

  const persistSessionModel = async (
    nextCredentialId: string,
    nextModel: string,
  ) => {
    if (!sessionId || !perms.canExecute || isStreaming) return
    if (Boolean(nextCredentialId) !== Boolean(nextModel)) return
    try {
      await updateSession({
        workspaceId,
        sessionId,
        body: {
          credential_id: nextCredentialId || null,
          model: nextModel || null,
        },
      })
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          user?.id,
          tenantId,
          workspaceId,
          'agentscope',
          'session',
          sessionId,
        ),
      })
    } catch (err) {
      toast.error(formatApiErrorMessage(err, '更新会话模型配置失败'))
    }
  }

  const openSseSubscription = useCallback(
    async (params: {
      targetSessionId: string
      initialContent?: string
      resumeLastEventId?: string | null
      onStreamOpen?: () => void
    }) => {
      abortActiveStream()
      const controller = new AbortController()
      streamAbortRef.current = controller
      streamSessionIdRef.current = params.targetSessionId
      let opened = false

      await streamSessionEvents({
        workspaceId,
        sessionId: params.targetSessionId,
        signal: controller.signal,
        initialContent: params.initialContent,
        lastEventId: params.resumeLastEventId,
        onOpen: () => {
          if (controller.signal.aborted) return
          opened = true
          params.onStreamOpen?.()
        },
        onEvent: (envelope, requestId) => {
          if (controller.signal.aborted) return
          dispatch({ type: 'SSE_EVENT', envelope, requestId })
        },
        onReconnecting: (attempt, maxAttempts) => {
          if (controller.signal.aborted) return
          dispatch({ type: 'RECONNECTING', attempt, maxAttempts })
        },
        onError: async (err) => {
          if (controller.signal.aborted) return
          setIsConnectingSend(false)
          if (err.status === 404) {
            setNotFoundSessionNotice(
              '该会话不存在、已被删除，或不属于当前账号与工作空间。',
            )
            setLiveOwnerKey(null)
            void navigate({
              to: '/w/$workspaceId/chat',
              params: { workspaceId },
              search: {},
              replace: true,
            })
            await queryClient.invalidateQueries({
              queryKey: synapseQueryKey(
                user?.id,
                tenantId,
                workspaceId,
                'agentscope',
                'sessions',
              ),
            })
            return
          }
          if (err.status === 403 || err.status === 409) {
            await queryClient.invalidateQueries({
              queryKey: synapseQueryKey(
                user?.id,
                tenantId,
                workspaceId,
                'workspace-detail',
              ),
            })
          }
          if (!opened && params.initialContent) {
            setSubmitError({
              message: err.message,
              requestId: err.requestId,
            })
            return
          }
          dispatch({
            type: 'STREAM_HTTP_ERROR',
            message: err.message,
            status: err.status,
            requestId: err.requestId,
          })
        },
        onComplete: async () => {
          if (controller.signal.aborted) return
          setIsConnectingSend(false)
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: synapseQueryKey(
                user?.id,
                tenantId,
                workspaceId,
                'agentscope',
                'sessions',
              ),
            }),
            queryClient.invalidateQueries({
              queryKey: synapseQueryKey(
                user?.id,
                tenantId,
                workspaceId,
                'agentscope',
                'session-messages',
                params.targetSessionId,
              ),
            }),
            queryClient.invalidateQueries({
              queryKey: [
                'synapse',
                user?.id ?? 'anonymous',
                tenantId ?? 'global',
                workspaceId ?? 'tenant',
                'agentscope',
                'tool-audits',
              ],
            }),
          ])
        },
      })
    },
    [
      abortActiveStream,
      workspaceId,
      navigate,
      queryClient,
      user?.id,
      tenantId,
    ],
  )

  const hasPendingApproval = hasPendingToolApproval(renderedMessages)

  const handleSend = async () => {
    const trimmed = draftInput.trim()
    if (
      !trimmed ||
      !perms.canExecute ||
      isStreaming ||
      isConnectingSend ||
      hasPendingApproval ||
      !resolvedAgentId ||
      !resolvedCredentialId ||
      !resolvedModel
    ) {
      return
    }

    setSubmitError(null)
    setNotFoundSessionNotice(null)
    setIsConnectingSend(true)
    const requestId = createClientRequestId()

    let targetSessionId = sessionId
    if (!targetSessionId) {
      try {
        const created = await createSession({
          workspaceId,
          requestId,
          body: {
            agent_id: resolvedAgentId,
            credential_id: resolvedCredentialId,
            model: resolvedModel,
            name: trimmed.slice(0, 48),
          },
        })
        targetSessionId = created.id
        void navigate({
          to: '/w/$workspaceId/chat',
          params: { workspaceId },
          search: { sessionId: targetSessionId },
          replace: true,
        })
        await queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'sessions',
          ),
        })
      } catch (err) {
        setIsConnectingSend(false)
        setSubmitError({
          message: formatApiErrorMessage(err, '创建个人会话失败，请重试'),
          requestId: extractErrorRequestId(err, requestId),
        })
        return
      }
    }

    const ensuredSessionId = targetSessionId
    await openSseSubscription({
      targetSessionId: ensuredSessionId,
      initialContent: trimmed,
      onStreamOpen: () => {
        setIsConnectingSend(false)
        if (!hasLiveOverlay && messagesQuery.data?.items) {
          dispatch({
            type: 'LOAD_HISTORY',
            messages: messagesQuery.data.items,
          })
        }
        setLiveOwnerKey(ensuredSessionId)
        dispatch({
          type: 'APPEND_OPTIMISTIC_USER',
          id: `local-user-${Date.now()}`,
          text: trimmed,
          createdAt: new Date().toISOString(),
        })
        setDraftInput('')
        nearBottomRef.current = true
      },
    })
  }

  const handleInterrupt = async () => {
    const activeId = streamSessionIdRef.current ?? sessionId
    if (!activeId || streamState.phase === 'interrupting') return
    dispatch({ type: 'INTERRUPT_REQUESTED' })
    const requestId = createClientRequestId()
    try {
      await interruptSession({
        workspaceId,
        sessionId: activeId,
        requestId,
      })
      abortActiveStream()
      dispatch({ type: 'INTERRUPT_COMPLETED' })
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        abortActiveStream()
        dispatch({ type: 'INTERRUPT_COMPLETED' })
        return
      }
      dispatch({ type: 'INTERRUPT_FAILED' })
      toast.error(formatApiErrorMessage(err, '停止生成失败'))
    }
  }

  const handleSubmitApproval = async (
    approvalId: string,
    approved: boolean,
    reason: string,
  ) => {
    const activeId = streamSessionIdRef.current ?? sessionId
    if (!activeId || !perms.canExecute) return
    if (inFlightApprovalsRef.current.has(approvalId)) return
    inFlightApprovalsRef.current.add(approvalId)

    if (!hasLiveOverlay && messagesQuery.data?.items) {
      dispatch({ type: 'LOAD_HISTORY', messages: messagesQuery.data.items })
      setLiveOwnerKey(activeId)
    }
    dispatch({
      type: 'APPROVAL_SUBMIT_START',
      approvalId,
      decision: approved ? 'approve' : 'deny',
    })

    const requestId = createClientRequestId()
    try {
      await submitToolApproval({
        workspaceId,
        sessionId: activeId,
        approvalId,
        body: { approved, reason: reason.trim() },
        requestId,
      })
      dispatch({
        type: 'APPROVAL_SUBMIT_SUCCESS',
        approvalId,
        approved,
        reason,
      })
      await queryClient.invalidateQueries({
        queryKey: [
          'synapse',
          user?.id ?? 'anonymous',
          tenantId ?? 'global',
          workspaceId ?? 'tenant',
          'agentscope',
          'tool-audits',
        ],
      })
    } catch (err) {
      const rid = extractErrorRequestId(err, requestId)
      if (err instanceof ApiError && err.status === 410) {
        dispatch({
          type: 'APPROVAL_SUBMIT_EXPIRED',
          approvalId,
          message:
            '该工具审批已超时失效，系统已自动取消本次执行；您可以重新发送请求。',
          requestId: rid,
        })
      } else if (err instanceof ApiError && err.status === 409) {
        dispatch({
          type: 'APPROVAL_SUBMIT_CONFLICT',
          approvalId,
          message:
            '该审批已由其他操作完成或工作空间状态已变更，正在同步最新状态。',
          requestId: rid,
        })
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: synapseQueryKey(
              user?.id,
              tenantId,
              workspaceId,
              'agentscope',
              'session-messages',
              activeId,
            ),
          }),
          queryClient.invalidateQueries({
            queryKey: synapseQueryKey(
              user?.id,
              tenantId,
              workspaceId,
              'workspace-detail',
            ),
          }),
        ])
        if (!streamAbortRef.current) {
          try {
            const refreshed = await listSessionMessages({
              workspaceId,
              sessionId: activeId,
            })
            const stillPendingInServer = refreshed.items.some((msg) =>
              msg.content.some((raw) => {
                const rawType = typeof raw.type === 'string' ? raw.type : ''
                if (
                  rawType !== 'tool_approval' &&
                  rawType !== 'confirmation' &&
                  rawType !== 'permission_request'
                ) {
                  return false
                }
                const rawId = String(raw.approval_id || raw.id || '')
                if (rawId !== approvalId) return false
                const rawStatus = String(
                  raw.status ?? raw.decision ?? '',
                ).toLowerCase()
                return (
                  raw.approved === undefined &&
                  rawStatus !== 'approved' &&
                  rawStatus !== 'denied' &&
                  rawStatus !== 'rejected' &&
                  rawStatus !== 'expired' &&
                  rawStatus !== 'timeout'
                )
              }),
            )
            if (!stillPendingInServer) {
              dispatch({ type: 'LOAD_HISTORY', messages: refreshed.items })
            }
          } catch {
            // Keep terminal conflict state if background history refresh fails.
          }
        }
      } else if (err instanceof ApiError && err.status === 403) {
        abortActiveStream()
        dispatch({
          type: 'APPROVAL_SUBMIT_ERROR',
          approvalId,
          message: formatApiErrorMessage(err, '当前账号无权提交工具审批决策'),
          requestId: rid,
        })
        await queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'workspace-detail',
          ),
        })
      } else if (err instanceof ApiError && err.status === 404) {
        abortActiveStream()
        setLiveOwnerKey(null)
        setNotFoundSessionNotice('会话或审批请求不存在，或无权访问。')
        void navigate({
          to: '/w/$workspaceId/chat',
          params: { workspaceId },
          search: {},
          replace: true,
        })
      } else {
        dispatch({
          type: 'APPROVAL_SUBMIT_ERROR',
          approvalId,
          message: formatApiErrorMessage(err, '提交审批失败，请稍后重试'),
          requestId: rid,
        })
      }
    } finally {
      inFlightApprovalsRef.current.delete(approvalId)
    }
  }

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6'>
        <AgentPagesNav workspaceId={workspaceId} />
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const renderSessionSidebarContent = () => (
    <div className='flex h-full flex-col gap-3'>
      <div className='flex items-center justify-between gap-2'>
        <div className='flex items-center gap-1.5 text-xs font-medium text-muted-foreground'>
          <Lock className='size-3.5' aria-hidden='true' />
          <span>个人会话 · 仅自己可见</span>
        </div>
        {perms.canExecute && (
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={startNewSessionDraft}
            className='min-h-11 gap-1'
          >
            <Plus className='size-3.5' aria-hidden='true' />
            <span>新会话</span>
          </Button>
        )}
      </div>

      <div className='flex-1 space-y-1.5 overflow-y-auto pr-1'>
        {sessionsQuery.isLoading ? (
          <div className='space-y-2'>
            <Skeleton className='h-12 w-full' />
            <Skeleton className='h-12 w-full' />
          </div>
        ) : sessions.length === 0 ? (
          <p className='rounded-md border border-dashed p-3 text-xs text-muted-foreground'>
            暂无历史会话，配置右侧模型后发送首条消息即可创建。
          </p>
        ) : (
          sessions.map((item) => {
            const isSelected = item.id === sessionId
            return (
              <button
                key={item.id}
                type='button'
                onClick={() => selectSession(item.id)}
                className={`flex min-h-11 w-full flex-col items-start gap-0.5 rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                  isSelected
                    ? 'border-primary bg-primary/5 font-medium'
                    : 'border-transparent hover:bg-muted/60'
                }`}
              >
                <span className='w-full truncate'>{item.name}</span>
                <span className='w-full truncate text-[11px] text-muted-foreground'>
                  {item.agent_name || '已移除智能体'}
                  {item.model ? ` · ${item.model}` : ''}
                </span>
              </button>
            )
          })
        )}
      </div>
    </div>
  )

  const canSend =
    perms.canExecute &&
    !isStreaming &&
    !isConnectingSend &&
    !hasPendingApproval &&
    Boolean(draftInput.trim()) &&
    Boolean(resolvedAgentId) &&
    Boolean(resolvedCredentialId) &&
    Boolean(resolvedModel)

  const displayedComposerError =
    submitError ??
    (streamState.lastError &&
    !renderedMessages.some((m) => m.status === 'error')
      ? {
          message: streamState.lastError.message,
          requestId: streamState.lastError.requestId,
        }
      : null)

  return (
    <div className='mx-auto flex h-[calc(100dvh-5rem)] min-h-[34rem] w-full max-w-7xl flex-col gap-3 p-3 md:p-5'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2 min-w-0'>
          <Button
            ref={drawerTriggerRef}
            type='button'
            variant='outline'
            size='sm'
            aria-expanded={sidebarDrawerOpen}
            aria-controls={mobileDrawerId}
            onClick={() => setSidebarDrawerOpen(true)}
            className='min-h-11 gap-1.5 lg:hidden'
          >
            <PanelLeft className='size-4' aria-hidden='true' />
            <span>会话列表</span>
          </Button>
          <h1 className='truncate text-lg font-semibold tracking-tight md:text-xl'>
            {activeSession?.name || '智能体对话'}
          </h1>
          <Badge variant='outline' className='hidden gap-1 font-normal sm:inline-flex'>
            <Lock className='size-3' aria-hidden='true' />
            <span>个人会话 · 仅当前账号可见</span>
          </Badge>
        </div>

        <Button
          type='button'
          variant='outline'
          size='sm'
          aria-expanded={mobileConfigOpen}
          onClick={() => setMobileConfigOpen((prev) => !prev)}
          className='min-h-11 max-w-full gap-1.5 lg:hidden'
        >
          <Settings2 className='size-4 shrink-0' aria-hidden='true' />
          <span className='truncate'>
            {selectedAgentObj?.name || '选择智能体'} · {resolvedModel || '未选模型'}
          </span>
        </Button>
      </div>

      {/* Dedicated discrete screen-reader announcement region (never per-delta) */}
      <div className='sr-only' aria-live='polite' aria-atomic='true'>
        {streamState.a11yAnnouncement}
      </div>

      <WorkspaceReadOnlyBanner reason={perms.chatReadOnlyReason} />

      {notFoundSessionNotice && (
        <Alert variant='destructive' role='alert'>
          <AlertCircle className='size-4' aria-hidden='true' />
          <AlertTitle>会话不可用</AlertTitle>
          <AlertDescription>{notFoundSessionNotice}</AlertDescription>
        </Alert>
      )}

      <div className='flex min-h-0 flex-1 gap-4'>
        <aside className='hidden w-72 shrink-0 rounded-lg border bg-card p-3 lg:flex lg:flex-col'>
          {renderSessionSidebarContent()}
        </aside>

        <Sheet open={sidebarDrawerOpen} onOpenChange={setSidebarDrawerOpen}>
          <SheetContent
            id={mobileDrawerId}
            side='left'
            className='w-[85vw] max-w-xs p-4'
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              drawerTriggerRef.current?.focus()
            }}
          >
            <SheetHeader className='pb-3'>
              <SheetTitle>个人会话列表</SheetTitle>
              <SheetDescription>仅当前账号在本工作空间内可见</SheetDescription>
            </SheetHeader>
            {renderSessionSidebarContent()}
          </SheetContent>
        </Sheet>

        <section className='flex min-w-0 flex-1 flex-col rounded-lg border bg-card'>
          {/* Model & Agent selector header (collapsible on mobile, always open on lg+) */}
          <div
            className={`border-b p-3 ${
              mobileConfigOpen ? 'block' : 'hidden lg:block'
            }`}
          >
            <div className='grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:items-end'>
              <div className='space-y-1.5 min-w-0'>
                <Label htmlFor={agentSelectId}>智能体</Label>
                {agents.length === 0 ? (
                  <div className='flex min-h-11 items-center justify-between gap-2 rounded-md border px-3 text-xs text-muted-foreground'>
                    <span>暂无可用智能体</span>
                    {perms.canConfigure && (
                      <Link
                        to='/w/$workspaceId/agent-library'
                        params={{ workspaceId }}
                        className='underline'
                      >
                        前往创建
                      </Link>
                    )}
                  </div>
                ) : (
                  <select
                    id={agentSelectId}
                    disabled={isStreaming || !perms.canExecute}
                    value={resolvedAgentId}
                    onChange={(e) => void handleAgentSelection(e.target.value)}
                    className='border-input bg-background flex min-h-11 w-full min-w-0 rounded-md border px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60'
                  >
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.name}（{agent.scope === 'workspace' ? '空间共享' : '个人私有'}）
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <ModelSelector
                workspaceId={workspaceId}
                credentials={credentials}
                credentialId={resolvedCredentialId}
                model={resolvedModel}
                canConfigureCredentials={perms.canConfigure}
                disabled={isStreaming || !perms.canExecute}
                onCredentialChange={(nextCred) => {
                  setSelectedCredOverride(nextCred)
                  setSelectedModelOverride('')
                }}
                onModelChange={(nextModel) => {
                  setSelectedModelOverride(nextModel)
                  void persistSessionModel(resolvedCredentialId, nextModel)
                }}
              />
            </div>

            {selectedAgentObj && (
              <div className='mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                <ScopeBadge scope={selectedAgentObj.scope} />
                {selectedAgentObj.description && (
                  <span className='truncate'>{selectedAgentObj.description}</span>
                )}
              </div>
            )}
          </div>

          {/* Messages timeline */}
          <div className='relative min-h-0 flex-1'>
            <div
              ref={scrollContainerRef}
              onScroll={handleTimelineScroll}
              role='log'
              aria-label='对话消息记录'
              className='h-full overflow-y-auto p-3 md:p-4 space-y-4'
            >
              {sessionId && messagesQuery.isLoading && !hasLiveOverlay ? (
                <div className='space-y-3'>
                  <Skeleton className='h-16 w-3/4' />
                  <Skeleton className='ml-auto h-14 w-2/3' />
                </div>
              ) : renderedMessages.length === 0 ? (
                <div className='flex h-full min-h-[12rem] flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground'>
                  <p>
                    个人会话仅当前账号在本工作空间内可见；选择智能体与模型后即可直接开聊。
                  </p>
                </div>
              ) : (
                renderedMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-2 ${
                      msg.role === 'user' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div
                      className={`max-w-[92%] sm:max-w-[82%] rounded-lg px-3.5 py-2.5 text-sm space-y-2 ${
                        msg.role === 'user'
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted/60 text-foreground border w-full sm:w-auto'
                      }`}
                    >
                      {msg.blocks.map((block) =>
                        block.type === 'text' ? (
                          <div
                            key={block.blockId}
                            className='whitespace-pre-wrap break-words leading-relaxed'
                          >
                            {block.text}
                            {block.status === 'streaming' && (
                              <span
                                className='ml-1 inline-block h-4 w-1.5 animate-pulse bg-current align-text-bottom'
                                aria-hidden='true'
                              />
                            )}
                          </div>
                        ) : block.type === 'tool_approval' ? (
                          <ToolApprovalCard
                            key={block.blockId}
                            block={block}
                            canExecute={perms.canExecute}
                            readOnlyReason={perms.chatReadOnlyReason}
                            onSubmitDecision={(id, ok, note) =>
                              void handleSubmitApproval(id, ok, note)
                            }
                          />
                        ) : (
                          <ToolCallCard key={block.blockId} block={block} />
                        ),
                      )}

                      {msg.status === 'streaming' && msg.blocks.length === 0 && (
                        <p className='text-xs text-muted-foreground'>
                          正在生成回复…
                        </p>
                      )}

                      {msg.status === 'interrupted' && (
                        <p className='text-xs text-muted-foreground'>
                          已停止生成
                        </p>
                      )}

                      {msg.status === 'error' && msg.errorMessage && (
                        <Alert variant='destructive' role='alert' className='mt-2'>
                          <AlertDescription className='space-y-2'>
                            <p>{msg.errorMessage}</p>
                            <RequestIdCopyLine requestId={msg.requestId} />
                            <div className='flex flex-wrap gap-2'>
                              {sessionId && (
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  onClick={() =>
                                    void openSseSubscription({
                                      targetSessionId: sessionId,
                                      resumeLastEventId: streamState.lastEventId,
                                    })
                                  }
                                  className='min-h-11 gap-1.5'
                                >
                                  <RefreshCw
                                    className='size-3.5'
                                    aria-hidden='true'
                                  />
                                  <span>恢复连接</span>
                                </Button>
                              )}
                              <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                asChild
                                className='min-h-11'
                              >
                                <Link
                                  to='/w/$workspaceId/credential'
                                  params={{ workspaceId }}
                                >
                                  检查凭据
                                </Link>
                              </Button>
                            </div>
                          </AlertDescription>
                        </Alert>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {showScrollBottom && (
              <Button
                type='button'
                size='sm'
                variant='secondary'
                onClick={scrollToBottom}
                aria-label='回到底部'
                className='min-h-11 absolute bottom-3 right-3 shadow-md gap-1'
              >
                <ArrowDown className='size-4' aria-hidden='true' />
                <span>回到底部</span>
              </Button>
            )}
          </div>

          {/* Connection status strip during reconnect */}
          {streamState.phase === 'reconnecting' && (
            <div
              role='status'
              className='border-t bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300'
            >
              连接中断，正在尝试恢复流式连接（第 {streamState.reconnectAttempt}/
              {streamState.maxReconnectAttempts} 次）…
            </div>
          )}

          {/* Composer footer */}
          <div className='border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2'>
            {displayedComposerError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  <p>{displayedComposerError.message}</p>
                  <RequestIdCopyLine
                    requestId={displayedComposerError.requestId}
                  />
                </AlertDescription>
              </Alert>
            )}

            {!perms.canExecute ? (
              <p className='rounded-md bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground'>
                {perms.chatReadOnlyReason ||
                  '当前为只读模式，仅可浏览个人历史对话记录与展开工具详情。'}
              </p>
            ) : (
              <div className='space-y-2'>
                {hasPendingApproval && (
                  <div
                    role='status'
                    className='rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300'
                  >
                    当前有待审批的工具调用，请先在对话卡片中完成“允许/拒绝”或点击“停止生成”。
                  </div>
                )}
                <div className='flex flex-col gap-2 sm:flex-row sm:items-end'>
                  <div className='flex-1 min-w-0'>
                    <Label htmlFor={messageInputId} className='sr-only'>
                      发送对话消息
                    </Label>
                    <Textarea
                      id={messageInputId}
                      rows={2}
                      value={draftInput}
                      disabled={hasPendingApproval}
                      onChange={(e) => setDraftInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing) return
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault()
                          void handleSend()
                        }
                      }}
                      placeholder='输入问题，Enter 发送 · Shift+Enter 换行…'
                      className='min-h-[3rem] resize-none'
                    />
                  </div>

                  {isStreaming ? (
                    <Button
                      type='button'
                      variant='destructive'
                      disabled={streamState.phase === 'interrupting'}
                      onClick={() => void handleInterrupt()}
                      className='min-h-11 shrink-0 gap-1.5'
                    >
                      <Square className='size-4' aria-hidden='true' />
                      <span>
                        {streamState.phase === 'interrupting'
                          ? '正在停止…'
                          : '停止生成'}
                      </span>
                    </Button>
                  ) : (
                    <Button
                      type='button'
                      disabled={!canSend}
                      onClick={() => void handleSend()}
                      className='min-h-11 shrink-0 gap-1.5'
                    >
                      <Send className='size-4' aria-hidden='true' />
                      <span>发送</span>
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
