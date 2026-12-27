import { NoticeInbox } from '../notice-console'
import { SessionCards } from './session-cards'
import { PlanCard } from './plan-card'
import { transcribeAudio, type ImageAttachment } from '../api/media'
import { DEFAULT_MEDIA_SETTINGS, MAX_AUDIO_BYTES, MAX_IMAGES, readImage, useSpeechPlayback } from './media'
import {
  useCallback,
  useEffect,
  useId,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowDown,
  Lock,
  MessagesSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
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
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
import { DigitalEmployeeAvatar } from '../agents/components/digital-employee-avatar'
import { listAgents, type AgentPublic } from '../api/agents'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import {
  createSession,
  deleteSession,
  getSession,
  interruptSession,
  listSessionMessages,
  listSessions,
  sendSessionMessage,
  updateSession,
  type SessionPublic,
} from '../api/sessions'
import { streamSessionEvents } from '../api/stream'
import { ChatComposer } from './chat-composer'
import { EmptyMessage } from './empty-message'
import { formatMessageTimestamp, groupSessionsByDate } from './format-utils'
import { InteractionCard } from './interaction-card'
import { ChatMessageBubble } from './message-bubble'
import { featureKey } from './agent-feature-panels'
import { QueueBar } from './queue-and-tasks'
import { computeAgentScopePermissions } from '../permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  WorkspaceReadOnlyBanner,
} from '../shared-badges'
import {
  chatStreamReducer,
  createInitialChatStreamState,
  type ChatTimelineMessage,
  type HistoryMessageInput,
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

function resolveChatAgentStatus(params: {
  streamPhase: string
  sessionId?: string
  activeSession?: SessionPublic
  selectedAgentObj?: AgentPublic
  resolvedCredentialId: string
  resolvedModel: string
}): { dotClass: string; textClass: string; label: string } {
  const {
    streamPhase,
    sessionId,
    activeSession,
    selectedAgentObj,
    resolvedCredentialId,
    resolvedModel,
  } = params

  if (streamPhase === 'streaming') {
    return {
      dotClass: 'bg-emerald-500 animate-pulse',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      label: '回复中',
    }
  }
  if (streamPhase === 'reconnecting') {
    return {
      dotClass: 'bg-amber-500 animate-pulse',
      textClass: 'text-amber-700 dark:text-amber-400',
      label: '重连中',
    }
  }
  if (streamPhase === 'interrupting') {
    return {
      dotClass: 'bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
      label: '停止中',
    }
  }
  if (sessionId && activeSession && activeSession.agent_available === false) {
    return {
      dotClass: 'bg-destructive',
      textClass: 'text-destructive',
      label: '智能体已移除',
    }
  }
  if (!selectedAgentObj) {
    return {
      dotClass: 'bg-muted-foreground/50',
      textClass: 'text-muted-foreground',
      label: '未选智能体',
    }
  }
  if (selectedAgentObj.status && selectedAgentObj.status !== 'active') {
    return {
      dotClass: 'bg-muted-foreground/50',
      textClass: 'text-muted-foreground',
      label: selectedAgentObj.status === 'archived' ? '已归档' : '未启用',
    }
  }
  if (
    selectedAgentObj.default_credential_id &&
    selectedAgentObj.default_credential_available === false &&
    !resolvedCredentialId
  ) {
    return {
      dotClass: 'bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
      label: '凭据异常',
    }
  }
  if (
    activeSession?.credential_id &&
    activeSession.credential_available === false &&
    resolvedCredentialId === activeSession.credential_id
  ) {
    return {
      dotClass: 'bg-amber-500',
      textClass: 'text-amber-700 dark:text-amber-400',
      label: '凭据异常',
    }
  }
  if (resolvedModel) {
    return {
      dotClass: 'bg-emerald-500',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      label: '就绪',
    }
  }
  return {
    dotClass: 'bg-muted-foreground/50',
    textClass: 'text-muted-foreground',
    label: '待配置',
  }
}

/**
 * Navigates to the current agent's configuration page, or to the agent list
 * when no agent is resolved. Authorization is enforced by the target routes
 * (read-only users land on the read-only configuration view).
 */
function ChatConfigLink({
  workspaceId,
  agentId,
  className,
  ariaLabel,
  children,
}: {
  workspaceId: string
  agentId?: string
  className: string
  ariaLabel?: string
  children: ReactNode
}) {
  if (agentId) {
    return (
      <Link
        to='/w/$workspaceId/agent-library/$agentId'
        params={{ workspaceId, agentId }}
        aria-label={ariaLabel}
        className={className}
      >
        {children}
      </Link>
    )
  }
  return (
    <Link
      to='/w/$workspaceId/agent-library'
      params={{ workspaceId }}
      aria-label={ariaLabel}
      className={className}
    >
      {children}
    </Link>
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
  const [attachments, setAttachments] = useState<ImageAttachment[]>([])
  const [mediaSettings, setMediaSettings] = useState(DEFAULT_MEDIA_SETTINGS)
  const [mediaError, setMediaError] = useState('')
  const [readingImages, setReadingImages] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const mediaAbort = useRef<AbortController | null>(null)
  const mediaScope = useRef('')
  const scope = [workspaceId, sessionId ?? '', perms.canExecute].join('/')
  const renderSpeech = useSpeechPlayback(workspaceId, scope)
  useEffect(() => {
    mediaScope.current = scope
    queueMicrotask(() => {
      if (mediaScope.current !== scope) return
      setAttachments([])
      setMediaError('')
      setReadingImages(false)
      setTranscribing(false)
    })
    return () => {
      mediaAbort.current?.abort()
      mediaAbort.current = null
      mediaScope.current = ''
    }
  }, [scope])
  const [isConnectingSend, setIsConnectingSend] = useState(false)
  const [submitError, setSubmitError] = useState<{
    message: string
    requestId?: string
  } | null>(null)
  const [sidebarDrawerOpen, setSidebarDrawerOpen] = useState(false)
  const [notFoundSessionNotice, setNotFoundSessionNotice] = useState<string | null>(null)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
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

  const streamAbortRef = useRef<AbortController | null>(null)
  const streamSessionIdRef = useRef<string | null>(null)
  const nearBottomRef = useRef(true)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null)

  const mobileDrawerId = useId()
  const renameInputId = useId()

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
    onSuccess: async (_data, { target }) => {
      toast.success('会话名称已更新')
      setRenameTarget(null)
      setRenameError(null)
      await Promise.all([
        invalidateSessions(),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'session',
            target.id,
          ),
        }),
      ])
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
      if (target.id === sessionId) {
        abortActiveStream()
        dispatch({ type: 'RESET' })
        setLiveOwnerKey(null)
        setNotFoundSessionNotice(null)
        setSubmitError(null)
        queryClient.removeQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'session',
            target.id,
          ),
        })
        queryClient.removeQueries({
          queryKey: synapseQueryKey(
            user?.id,
            tenantId,
            workspaceId,
            'agentscope',
            'session-messages',
            target.id,
          ),
        })
        void navigate({
          to: '/w/$workspaceId/chat',
          params: { workspaceId },
          search: {},
          replace: true,
        })
      }
      await invalidateSessions()
    },
    onError: async (error: unknown, target) => {
      const rid = extractErrorRequestId(
        error,
        (error as { clientRequestId?: string })?.clientRequestId,
      )
      if (error instanceof ApiError && error.status === 404) {
        setDeleteTarget(null)
        toast.error('该会话不存在、已被删除，或不属于当前账号与工作空间')
        if (target.id === sessionId) {
          abortActiveStream()
          dispatch({ type: 'RESET' })
          setLiveOwnerKey(null)
          void navigate({
            to: '/w/$workspaceId/chat',
            params: { workspaceId },
            search: {},
            replace: true,
          })
        }
        await invalidateSessions()
        return
      }
      if (error instanceof ApiError && error.status === 409) {
        setDeleteConflictRunning(true)
        setDeleteError({
          message: '该会话正在生成回复，请先停止生成后再删除。',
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
  const sessions = sessionsQuery.data?.items ?? []
  const activeSession: SessionPublic | undefined = activeSessionQuery.data

  const resolvedAgentId =
    activeSession?.agent_id ??
    initialAgentId ??
    agents[0]?.id ??
    ''
  const selectedAgentObj: AgentPublic | undefined = agents.find(
    (a) => a.id === resolvedAgentId,
  )

  const resolvedCredentialId =
    activeSession?.credential_id ??
    (selectedAgentObj?.default_credential_available
      ? selectedAgentObj.default_credential_id ?? ''
      : '')
  const resolvedModel =
    activeSession?.model ??
    (selectedAgentObj?.default_credential_available
      ? selectedAgentObj.default_model ?? ''
      : '')

  const resolvedAssistantName =
    selectedAgentObj?.name || activeSession?.agent_name || '智能体'

  const headerStatus = resolveChatAgentStatus({
    streamPhase: streamState.phase,
    sessionId,
    activeSession,
    selectedAgentObj,
    resolvedCredentialId,
    resolvedModel,
  })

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
  }, [renderedMessages.length, streamState.messages, streamState.interactions])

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
    setSidebarDrawerOpen(false)
    void navigate({
      to: '/w/$workspaceId/chat',
      params: { workspaceId },
      search: {},
    })
  }

  const openSseSubscription = useCallback(
    async (params: {
      targetSessionId: string
      initialContent?: string
      attachments?: ImageAttachment[]
      resumeLastEventId?: string | null
      onStreamOpen?: () => void
    }) => {
      abortActiveStream()
      const controller = new AbortController()
      streamAbortRef.current = controller
      streamSessionIdRef.current = params.targetSessionId
      let opened = false

      const queueKey = synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope', 'queue', params.targetSessionId)
      try {
        await streamSessionEvents({
        workspaceId,
        sessionId: params.targetSessionId,
        signal: controller.signal,
        initialContent: params.initialContent,
        attachments: params.attachments,
        keepOpen: true,
        lastEventId: params.resumeLastEventId,
        onOpen: () => {
          if (controller.signal.aborted) return
          opened = true
          params.onStreamOpen?.()
        },
        onEvent: (envelope, requestId) => {
          if (controller.signal.aborted) return
          if (envelope.data.type === 'CUSTOM' && envelope.data.name === 'chat_queue_changed') {
            void queryClient.invalidateQueries({ queryKey: queueKey })
          }
          if (envelope.data.type === 'CUSTOM' && envelope.data.name === 'synapse_agent_observation') {
            void queryClient.invalidateQueries({ queryKey: featureKey(user?.id, tenantId, workspaceId) })
          }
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
          if (!opened && (params.initialContent || params.attachments?.length)) {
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
            queryClient.invalidateQueries({ queryKey: queueKey }),
            queryClient.invalidateQueries({ queryKey: featureKey(user?.id, tenantId, workspaceId) }),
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
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null
          streamSessionIdRef.current = null
        }
      }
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

  const addImages = async (files: File[]) => {
    if (readingImages || isConnectingSend || !perms.canExecute) return
    setMediaError('')
    if (files.length + attachments.length > MAX_IMAGES) {
      setMediaError('每条消息最多添加 4 张图片。')
      return
    }
    setReadingImages(true)
    try {
      const images = await Promise.all(files.map(readImage))
      if (mediaScope.current === scope) setAttachments(current => [...current, ...images])
    } catch (err) {
      if (mediaScope.current === scope) setMediaError(formatApiErrorMessage(err, '无法读取图片。'))
    } finally {
      if (mediaScope.current === scope) setReadingImages(false)
    }
  }

  const addTranscription = async (file: File) => {
    if (mediaAbort.current || !perms.canExecute) return
    setMediaError('')
    if (!file.size || file.size > MAX_AUDIO_BYTES || !/\.(wav|mp3|m4a|webm|ogg)$/i.test(file.name)) {
      setMediaError('请选择不超过 10 MiB 的 WAV、MP3、M4A、WebM 或 OGG 音频。')
      return
    }
    const cancel = new AbortController()
    mediaAbort.current = cancel
    setTranscribing(true)
    try {
      const result = await transcribeAudio(workspaceId, file, mediaSettings.asrModel.trim(), resolvedCredentialId, cancel.signal)
      if (!cancel.signal.aborted) {
        if (!result.text.trim()) setMediaError('没有识别出可用的语音文字。')
        else setDraftInput(current => [current, result.text].filter(Boolean).join('\n').slice(0, 32000))
      }
    } catch (err) {
      if (!cancel.signal.aborted) setMediaError(formatApiErrorMessage(err, '转写失败，请检查音频或模型设置。'))
    } finally {
      if (!cancel.signal.aborted) {
        mediaAbort.current = null
        setTranscribing(false)
      }
    }
  }

  const handleSend = async () => {
    const trimmed = draftInput.trim()
    if (
      (!trimmed && !attachments.length) || readingImages || transcribing ||
      !perms.canExecute ||
      isConnectingSend ||
      !resolvedAgentId ||
      !resolvedModel
    ) {
      return
    }

    setSubmitError(null)
    setNotFoundSessionNotice(null)
    setIsConnectingSend(true)
    const requestId = createClientRequestId()

    if (sessionId && streamSessionIdRef.current === sessionId && streamAbortRef.current) {
      try {
        await sendSessionMessage({ workspaceId, sessionId, body: { content: trimmed, attachments }, requestId })
        setDraftInput((current) => current.trim() === trimmed ? '' : current)
        setAttachments([])
        if (!isStreaming || attachments.length) {
          dispatch({ type: 'APPEND_OPTIMISTIC_USER', id: 'local-user-' + requestId, text: trimmed, images: attachments, createdAt: new Date().toISOString() })
        }
        void queryClient.invalidateQueries({ queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope', 'queue', sessionId) })
      } catch (error) {
        setSubmitError({ message: formatApiErrorMessage(error, '无法发送消息，请重试。'), requestId: extractErrorRequestId(error, requestId) })
      } finally {
        setIsConnectingSend(false)
      }
      return
    }

    let targetSessionId = sessionId
    if (!targetSessionId) {
      try {
        const created = await createSession({
          workspaceId,
          requestId,
          body: {
            agent_id: resolvedAgentId,
            credential_id: resolvedCredentialId || null,
            model: resolvedModel,
            name: trimmed.slice(0, 48) || attachments[0]?.name.slice(0, 48) || '图片对话',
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
      attachments,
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
          images: attachments,
          createdAt: new Date().toISOString(),
        })
        setDraftInput((current) => current.trim() === trimmed ? '' : current)
        setAttachments([])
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

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-6xl flex-col gap-5 overflow-y-auto p-4 md:p-6'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const sessionGroups = groupSessionsByDate(sessions)

  const renderSessionSidebarContent = () => (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex-1 space-y-4 overflow-y-auto px-2.5 pt-3 pb-4'>
        {sessionsQuery.isLoading ? (
          <div className='space-y-2.5 px-1' aria-label='正在加载会话列表'>
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className='flex items-center gap-2.5 px-2 py-2'>
                <Skeleton className='size-8 shrink-0 rounded-full' />
                <div className='min-w-0 flex-1 space-y-1.5'>
                  <Skeleton className='h-3.5 w-3/4' />
                  <Skeleton className='h-3 w-1/2' />
                </div>
              </div>
            ))}
          </div>
        ) : sessionsQuery.isError ? (
          <Alert variant='destructive' role='alert' className='mx-0.5'>
            <AlertTitle className='text-xs'>无法加载会话</AlertTitle>
            <AlertDescription className='space-y-2 text-xs'>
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
                className='h-8 gap-1.5 text-xs'
              >
                <RefreshCw className='size-3' aria-hidden='true' />
                <span>重试</span>
              </Button>
            </AlertDescription>
          </Alert>
        ) : sessions.length === 0 ? (
          <p className='mx-1 px-3 py-6 text-center text-xs text-muted-foreground'>
            暂无会话
          </p>
        ) : (
          sessionGroups.map((group) => (
            <section key={group.key} aria-label={group.label} className='space-y-1'>
              <p className='px-2 pb-1 text-[11px] font-medium text-muted-foreground'>
                {group.label}
              </p>
              <div className='space-y-1'>
                {group.items.map((item) => {
                  const isSelected = item.id === sessionId
                  const matchedAgent = item.agent_id
                    ? agents.find((a) => a.id === item.agent_id)
                    : undefined
                  const agentName =
                    item.agent_name || matchedAgent?.name || '已移除智能体'
                  const resolvedScope = item.agent_scope ?? matchedAgent?.scope
                  const scopeLabel =
                    resolvedScope === 'workspace'
                      ? '空间共享'
                      : resolvedScope === 'personal'
                        ? '个人私有'
                        : '个人会话'
                  return (
                    <div
                      key={item.id}
                      className={`group/session relative flex items-center rounded-xl transition-colors ${
                        isSelected
                          ? 'bg-muted/70'
                          : 'hover:bg-muted/40'
                      }`}
                    >
                      <button
                        type='button'
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => selectSession(item.id)}
                        className={`flex min-h-13 w-full min-w-0 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                          perms.canExecute ? 'pr-9' : ''
                        }`}
                      >
                        <DigitalEmployeeAvatar
                          name={agentName}
                          description={matchedAgent?.description}
                          size='sm'
                          shape='circle'
                          showStatusDot={false}
                          className='size-8 shrink-0'
                        />
                        <div className='min-w-0 flex-1'>
                          <span
                            className={`block truncate text-[13.5px] leading-snug ${
                              isSelected
                                ? 'font-semibold text-foreground'
                                : 'font-medium text-foreground/90'
                            }`}
                          >
                            {item.name}
                          </span>
                          <span className='block truncate text-[11.5px] text-muted-foreground'>
                            {agentName} · {scopeLabel}
                          </span>
                        </div>
                      </button>

                      {perms.canExecute && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type='button'
                              variant='ghost'
                              size='icon'
                              aria-label={`更多操作：${item.name}`}
                              className={`absolute right-1.5 size-7 shrink-0 rounded-lg text-muted-foreground transition-opacity hover:bg-background/80 hover:text-foreground focus-visible:opacity-100 ${
                                isSelected
                                  ? 'opacity-100'
                                  : 'opacity-100 lg:opacity-0 lg:group-hover/session:opacity-100 lg:group-focus-within/session:opacity-100'
                              }`}
                            >
                              <MoreHorizontal
                                className='size-3.5'
                                aria-hidden='true'
                              />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align='end' className='w-36'>
                            <DropdownMenuItem
                              onSelect={() => {
                                setRenameError(null)
                                setRenameTitle(item.name)
                                setRenameTarget(item)
                              }}
                            >
                              <Pencil className='size-3.5' aria-hidden='true' />
                              <span>重命名</span>
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant='destructive'
                              onSelect={() => {
                                setDeleteError(null)
                                setDeleteConflictRunning(false)
                                setDeleteTarget(item)
                              }}
                            >
                              <Trash2 className='size-3.5' aria-hidden='true' />
                              <span>删除</span>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          ))
        )}
      </div>

      <div className='shrink-0 border-t border-border/70 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]'>
        {perms.canExecute ? (
          <Button
            type='button'
            onClick={startNewSessionDraft}
            className='h-10 w-full justify-center gap-1.5 rounded-xl font-medium shadow-xs'
          >
            <Plus className='size-4' aria-hidden='true' />
            <span>新对话</span>
          </Button>
        ) : (
          <div className='flex h-9 items-center gap-2 rounded-lg border bg-background/60 px-3 text-xs font-medium text-muted-foreground'>
            <Lock className='size-3.5 shrink-0' aria-hidden='true' />
            <span>个人会话（只读）</span>
          </div>
        )}
      </div>
    </div>
  )

  const canSend =
    perms.canExecute &&
    !isConnectingSend &&
    !readingImages && !transcribing &&
    Boolean(draftInput.trim() || attachments.length) &&
    Boolean(resolvedAgentId) &&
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
    <div className='flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background'>
      {/* Dedicated discrete screen-reader announcement region (never per-delta) */}
      <div className='sr-only' aria-live='polite' aria-atomic='true'>
        {streamState.a11yAnnouncement}
      </div>

      {perms.chatReadOnlyReason && (
        <div className='shrink-0 border-b px-3 py-2 md:px-4'>
          <WorkspaceReadOnlyBanner reason={perms.chatReadOnlyReason} />
        </div>
      )}

      {notFoundSessionNotice && (
        <div className='shrink-0 border-b px-3 py-2 md:px-4'>
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertTitle>会话不可用</AlertTitle>
            <AlertDescription>{notFoundSessionNotice}</AlertDescription>
          </Alert>
        </div>
      )}

      <div className='flex min-h-0 flex-1 overflow-hidden'>
        {/* Left: Full-height Session Sidebar */}
        <aside className='hidden w-[268px] shrink-0 flex-col border-r border-border/70 bg-muted/20 lg:flex dark:bg-muted/10'>
          {renderSessionSidebarContent()}
        </aside>

        <Sheet open={sidebarDrawerOpen} onOpenChange={setSidebarDrawerOpen}>
          <SheetContent
            id={mobileDrawerId}
            side='left'
            className='flex w-[85vw] max-w-xs flex-col p-0'
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              drawerTriggerRef.current?.focus()
            }}
          >
            <SheetHeader className='sr-only'>
              <SheetTitle>个人会话列表</SheetTitle>
              <SheetDescription>仅当前账号在本工作空间内可见</SheetDescription>
            </SheetHeader>
            <div className='min-h-0 flex-1 pt-8'>
              {renderSessionSidebarContent()}
            </div>
          </SheetContent>
        </Sheet>

        {/* Right: Clean Full-height Chat Main Area */}
        <section className='flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background'>
          {/* Chat Header */}
          <header className='flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-2 md:px-6'>
            <div className='flex min-w-0 items-center gap-2 sm:gap-2.5'>
              <Button
                ref={drawerTriggerRef}
                type='button'
                variant='outline'
                size='sm'
                aria-label='打开会话列表'
                aria-expanded={sidebarDrawerOpen}
                aria-controls={mobileDrawerId}
                onClick={() => setSidebarDrawerOpen(true)}
                className='h-8 shrink-0 gap-1.5 rounded-lg px-2.5 text-xs font-medium lg:hidden'
              >
                <MessagesSquare className='size-3.5 shrink-0' aria-hidden='true' />
                <span>会话</span>
              </Button>

              <h1 className='truncate text-[15px] font-semibold tracking-tight text-foreground'>
                {activeSession?.name || '新对话'}
              </h1>

              <ChatConfigLink
                workspaceId={workspaceId}
                agentId={selectedAgentObj?.id}
                ariaLabel={`当前智能体：${resolvedAssistantName}，状态：${headerStatus.label}，前往配置`}
                className='hidden shrink-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:inline-flex'
              >
                <DigitalEmployeeAvatar
                  name={resolvedAssistantName}
                  description={selectedAgentObj?.description}
                  size='sm'
                  shape='circle'
                  showStatusDot={false}
                  className='size-5'
                />
                <span className='max-w-28 truncate font-medium text-foreground'>
                  {resolvedAssistantName}
                </span>
                <span
                  aria-hidden='true'
                  className={`size-1.5 shrink-0 rounded-full ${headerStatus.dotClass}`}
                />
                <span className={`font-medium ${headerStatus.textClass}`}>
                  {headerStatus.label}
                </span>
              </ChatConfigLink>
            </div>

            <div className='flex shrink-0 items-center gap-1.5'>
              <ChatConfigLink
                workspaceId={workspaceId}
                agentId={selectedAgentObj?.id}
                ariaLabel='前往配置'
                className={`${buttonVariants({ variant: 'outline', size: 'sm' })} h-8 gap-1.5 rounded-lg px-3 text-xs font-medium`}
              >
                <SlidersHorizontal className='size-3.5 shrink-0' aria-hidden='true' />
                <span>配置</span>
              </ChatConfigLink>
            </div>
          </header>

          {/* Messages timeline */}
          <div className='relative min-h-0 flex-1'>
            <div
              ref={scrollContainerRef}
              onScroll={handleTimelineScroll}
              role='log'
              aria-label='对话消息记录'
              className='h-full overflow-x-auto overflow-y-auto px-4 py-6 md:px-8'
            >
              <div className='mx-auto flex min-h-full w-full max-w-[900px] min-w-0 flex-col gap-5'>
                {sessionId && messagesQuery.isLoading && !hasLiveOverlay ? (
                  <div className='space-y-3'>
                    <Skeleton className='ml-auto h-14 w-2/3 rounded-2xl' />
                    <Skeleton className='h-24 w-3/4 rounded-xl' />
                  </div>
                ) : renderedMessages.length === 0 ? (
                  <EmptyMessage />
                ) : (
                  renderedMessages.map((msg) => {
                    const speechText = msg.blocks
                      .flatMap((block) =>
                        block.type === 'text' ? [block.text] : [],
                      )
                      .join('\n')
                    const speechControl =
                      perms.canExecute &&
                      msg.role === 'assistant' &&
                      msg.status === 'completed' &&
                      speechText.trim()
                        ? renderSpeech(
                            msg.id,
                            speechText,
                            mediaSettings,
                            resolvedCredentialId,
                          )
                        : null

                    const bubble = (
                      <ChatMessageBubble
                        message={msg}
                        workspaceId={workspaceId}
                        sessionId={sessionId}
                        readOnlyReason={perms.chatReadOnlyReason}
                        speechControl={speechControl}
                        onResumeStream={
                          sessionId
                            ? () =>
                                void openSseSubscription({
                                  targetSessionId: sessionId,
                                  resumeLastEventId: streamState.lastEventId,
                                })
                            : undefined
                        }
                      />
                    )

                    if (msg.role === 'user') {
                      return <div key={msg.id}>{bubble}</div>
                    }

                    const timestampLabel =
                      msg.status === 'streaming'
                        ? '生成中…'
                        : msg.status === 'interrupted'
                          ? '已停止'
                          : formatMessageTimestamp(msg.createdAt)

                    return (
                      <div key={msg.id} className='flex w-full min-w-0 flex-col gap-1.5'>
                        <div className='flex items-center gap-2.5'>
                          <DigitalEmployeeAvatar
                            name={resolvedAssistantName}
                            description={selectedAgentObj?.description}
                            size='sm'
                            shape='circle'
                            showStatusDot={false}
                            className='size-8'
                          />
                          <span className='truncate text-[13.5px] font-semibold text-foreground'>
                            {resolvedAssistantName}
                          </span>
                          {timestampLabel && (
                            <span className='text-xs text-muted-foreground'>
                              {timestampLabel}
                            </span>
                          )}
                        </div>
                        <div className='min-w-0 sm:pl-10'>{bubble}</div>
                      </div>
                    )
                  })
                )}
                {hasLiveOverlay &&
                  sessionId &&
                  streamState.interactions.map((item) => (
                    <div key={item.id} className='min-w-0 sm:pl-10'>
                      <InteractionCard
                        item={item}
                        workspaceId={workspaceId}
                        sessionId={sessionId}
                        canExecute={perms.canExecute}
                      />
                    </div>
                  ))}
              </div>
            </div>

            {showScrollBottom && (
              <Button
                type='button'
                size='sm'
                variant='secondary'
                onClick={scrollToBottom}
                aria-label='回到底部'
                className='absolute right-4 bottom-3 min-h-9 gap-1 rounded-full shadow-md'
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
              className='shrink-0 border-t bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300'
            >
              连接中断，正在尝试恢复流式连接（第 {streamState.reconnectAttempt}/
              {streamState.maxReconnectAttempts} 次）…
            </div>
          )}

          {/* Composer footer */}
          <div className='shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-8'>
            <div className='mx-auto w-full max-w-[900px] space-y-2'>
              {sessionId && (
                <QueueBar
                  key={sessionId}
                  workspaceId={workspaceId}
                  sessionId={sessionId}
                  queryKey={synapseQueryKey(
                    user?.id,
                    tenantId,
                    workspaceId,
                    'agentscope',
                    'queue',
                    sessionId,
                  )}
                  canExecute={perms.canExecute}
                  replyId={
                    streamState.interactions.length
                      ? null
                      : streamState.activeReplyId
                  }
                  active={isStreaming}
                />
              )}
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

              {perms.canExecute && (!resolvedAgentId || !resolvedModel) && (
                <ChatConfigLink
                  workspaceId={workspaceId}
                  agentId={selectedAgentObj?.id}
                  className='flex w-full items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-left text-xs text-amber-800 transition-colors hover:bg-amber-500/15 dark:text-amber-300'
                >
                  <span>
                    {!resolvedAgentId
                      ? '请先选择智能体后再发送消息。'
                      : '当前智能体尚未完成配置，请先完成配置后再发送消息。'}
                  </span>
                  <span className='shrink-0 font-medium underline underline-offset-2'>
                    前往配置
                  </span>
                </ChatConfigLink>
              )}

              {user && <NoticeInbox workspaceId={workspaceId} userId={user.id} />}
              {sessionId && user && perms.canExecute && selectedAgentObj && 'engine' in selectedAgentObj && selectedAgentObj.engine === 'builtin.harness.structured_decision' && (
                <>
                <SessionCards workspaceId={workspaceId} sessionId={sessionId} userId={user.id} />
                <PlanCard key={`plan-${sessionId}`} workspaceId={workspaceId} userId={user.id} sessionId={sessionId} streaming={isStreaming} />
                </>
              )}
              {!perms.canExecute ? (
                <p className='rounded-xl bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground'>
                  {perms.chatReadOnlyReason ||
                    '当前为只读模式，仅可浏览个人历史对话。'}
                </p>
              ) : (
                <ChatComposer
                  value={draftInput}
                  onChange={setDraftInput}
                  onSend={() => void handleSend()}
                  onInterrupt={() => void handleInterrupt()}
                  canSend={canSend}
                  isStreaming={isStreaming}
                  isInterrupting={streamState.phase === 'interrupting'}
                  attachments={attachments}
                  onAddImages={(files) => void addImages(files)}
                  onRemoveImage={(index) =>
                    setAttachments((items) => items.filter((_, i) => i !== index))
                  }
                  onAddAudio={(file) => void addTranscription(file)}
                  readingImages={readingImages}
                  transcribing={transcribing}
                  mediaBusy={readingImages || isConnectingSend}
                  mediaError={mediaError}
                  mediaSettings={mediaSettings}
                  onMediaSettingsChange={setMediaSettings}
                  placeholder={
                    selectedAgentObj?.name
                      ? `向${selectedAgentObj.name}发送消息…`
                      : '输入消息…'
                  }
                />
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Rename Session Dialog */}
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
                className='min-h-10'
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={renameMutation.isPending || !renameTitle.trim()}
                className='min-h-10'
              >
                {renameMutation.isPending ? '保存中…' : '保存'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Session Confirm Dialog */}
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
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={() => {
                            const targetId = deleteTarget.id
                            setDeleteTarget(null)
                            selectSession(targetId)
                          }}
                          className='min-h-9'
                        >
                          切换到该会话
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
              className='min-h-10'
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (deleteTarget) deleteMutation.mutate(deleteTarget)
              }}
              className='min-h-10 bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              {deleteMutation.isPending ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
