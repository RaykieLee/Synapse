import { transcribeAudio, type ImageAttachment } from '../api/media'
import { DEFAULT_MEDIA_SETTINGS, MAX_AUDIO_BYTES, MAX_IMAGES, readImage, useSpeechPlayback } from './media'
import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  ArrowDown,
  Lock,
  PanelLeft,
  PanelRight,
  Plus,
  Settings2,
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
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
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
  sendSessionMessage,
  updateSession,
  type SessionPublic,
} from '../api/sessions'
import { streamSessionEvents } from '../api/stream'
import { ChatComposer } from './chat-composer'
import { EmptyMessage } from './empty-message'
import { InteractionCard } from './interaction-card'
import { ChatMessageBubble } from './message-bubble'
import { AgentFeaturePanels, featureKey } from './agent-feature-panels'
import { BackgroundTasks, QueueBar } from './queue-and-tasks'
import { ModelSelector } from '../model-selector'
import { ChatRagSettings } from '../rag-binding'
import { WorkspaceFileExplorer } from './workspace-file-explorer'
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
    setAttachments([])
    setMediaError('')
    setReadingImages(false)
    setTranscribing(false)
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
  const [mobileConfigOpen, setMobileConfigOpen] = useState(false)
  const [desktopConfigOpen, setDesktopConfigOpen] = useState(true)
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

  const agentSelectId = useId()
  const mobileDrawerId = useId()
  const configDrawerId = useId()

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

  const handleAgentSelection = (nextAgentId: string) => {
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

    if (sessionId && !activeSession) return

    if (sessionId && activeSession?.agent_id !== nextAgentId) {
      abortActiveStream()
      dispatch({ type: 'RESET' })
      setLiveOwnerKey(null)
      setNotFoundSessionNotice(null)
      setSubmitError(null)
      setSelectedAgentOverride(nextAgentId)
      setSelectedCredOverride(nextCred)
      setSelectedModelOverride(nextModel)
      setSidebarDrawerOpen(false)
      void navigate({
        to: '/w/$workspaceId/chat',
        params: { workspaceId },
        search: { agentId: nextAgentId },
      })
      toast.info('已切换到新会话草稿，原会话仍保留在列表中')
      return
    }

    setSelectedAgentOverride(nextAgentId)
    setSelectedCredOverride(nextCred)
    setSelectedModelOverride(nextModel)
  }

  const persistSessionModel = async (
    nextCredentialId: string,
    nextModel: string,
  ) => {
    if (!sessionId || !perms.canExecute || isStreaming) return
    if (nextCredentialId && !nextModel) return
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
      <div className='mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 md:p-6'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const renderSessionSidebarContent = () => (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex items-center justify-between gap-2 border-b px-3 py-2.5'>
        <span className='text-sm font-semibold'>会话</span>
        {perms.canExecute && (
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={startNewSessionDraft}
            className='h-8 gap-1 px-2.5 text-xs'
          >
            <Plus className='size-3.5' aria-hidden='true' />
            <span>新会话</span>
          </Button>
        )}
      </div>

      <div className='flex-1 space-y-1 overflow-y-auto p-2'>
        {sessionsQuery.isLoading ? (
          <div className='space-y-2 p-1'>
            <Skeleton className='h-11 w-full' />
            <Skeleton className='h-11 w-full' />
            <Skeleton className='h-11 w-full' />
          </div>
        ) : sessions.length === 0 ? (
          <p className='rounded-md border border-dashed p-3 text-center text-xs text-muted-foreground'>
            暂无会话
          </p>
        ) : (
          sessions.map((item) => {
            const isSelected = item.id === sessionId
            return (
              <button
                key={item.id}
                type='button'
                onClick={() => selectSession(item.id)}
                className={`flex min-h-10 w-full flex-col items-start gap-0.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors ${
                  isSelected
                    ? 'bg-primary/10 font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
              >
                <span className='w-full truncate text-[13px]'>{item.name}</span>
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

  const renderConfigSidebarContent = () => (
    <div className='flex h-full min-h-0 flex-col'>
      <div className='flex items-center justify-between gap-2 border-b px-3.5 py-2.5'>
        <span className='text-sm font-semibold'>对话配置</span>
        <Badge variant='outline' className='gap-1 text-[11px] font-normal'>
          <Lock className='size-3' aria-hidden='true' />
          <span>个人私有</span>
        </Badge>
      </div>

      <div className='flex-1 divide-y divide-border/70 overflow-y-auto'>
        {/* Agent selection */}
        <div className='space-y-2.5 p-3.5'>
          <div className='flex items-center justify-between gap-2'>
            <Label htmlFor={agentSelectId} className='text-xs font-semibold'>
              智能体
            </Label>
            {selectedAgentObj && perms.canConfigure && (
              <Link
                to='/w/$workspaceId/agent-library/$agentId'
                params={{ workspaceId, agentId: selectedAgentObj.id }}
                className='text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline'
              >
                编辑配置
              </Link>
            )}
          </div>
          {agents.length === 0 ? (
            <div className='flex min-h-10 items-center justify-between gap-2 rounded-md border px-3 text-xs text-muted-foreground'>
              <span>暂无可用智能体</span>
              {perms.canConfigure && (
                <Link
                  to='/w/$workspaceId/agent-library/new'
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
              onChange={(e) => handleAgentSelection(e.target.value)}
              className='border-input bg-background flex min-h-10 w-full min-w-0 rounded-md border px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60'
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}（{agent.scope === 'workspace' ? '空间共享' : '个人私有'}）
                </option>
              ))}
            </select>
          )}
          {selectedAgentObj && (
            <div className='space-y-1.5'>
              <ScopeBadge scope={selectedAgentObj.scope} />
              {selectedAgentObj.description && (
                <p className='line-clamp-3 text-xs leading-relaxed text-muted-foreground'>
                  {selectedAgentObj.description}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Model & Gateway routing */}
        <div className='space-y-2.5 p-3.5'>
          <p className='text-xs font-semibold'>模型与路由</p>
          <ModelSelector
            workspaceId={workspaceId}
            credentials={credentials}
            credentialId={resolvedCredentialId}
            model={resolvedModel}
            canConfigureCredentials={perms.canConfigure}
            disabled={isStreaming || !perms.canExecute}
            stacked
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

        {/* Knowledge base override */}
        <div className='space-y-2.5 p-3.5'>
          <p className='text-xs font-semibold'>知识库检索</p>
          {sessionId && activeSession ? (
            <ChatRagSettings
              key={sessionId}
              workspaceId={workspaceId}
              sessionId={sessionId}
              defaultBinding={selectedAgentObj?.rag_binding}
              disabled={!perms.canExecute || streamState.phase !== 'idle'}
            />
          ) : (
            <p className='text-xs text-muted-foreground'>
              创建会话后可单独覆盖知识库绑定。
            </p>
          )}
        </div>

        {/* Session tools & runtime observability */}
        <div className='space-y-2.5 p-3.5'>
          <p className='text-xs font-semibold'>会话工具与观测</p>
          <div className='flex flex-wrap items-center gap-2'>
            {sessionId && activeSession && (
              <WorkspaceFileExplorer
                key={'files-' + sessionId}
                workspaceId={workspaceId}
                sessionId={sessionId}
                canConfigure={perms.canConfigure}
              />
            )}
            {perms.canRead && (
              <BackgroundTasks
                key={workspaceId + ':' + (sessionId ?? '')}
                workspaceId={workspaceId}
                sessionId={sessionId}
                canExecute={perms.canExecute}
                scopeKey={synapseQueryKey(
                  user?.id,
                  tenantId,
                  workspaceId,
                  'agentscope',
                  'background-tasks',
                  sessionId ?? 'workspace',
                )}
              />
            )}
          </div>
          {perms.canRead && (
            <AgentFeaturePanels
              key={JSON.stringify([user?.id, tenantId, workspaceId, sessionId])}
              workspaceId={workspaceId}
              sessionId={activeSession?.id}
              queryKey={featureKey(user?.id, tenantId, workspaceId)}
            />
          )}
        </div>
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
    <div className='mx-auto flex h-[calc(100dvh-4.25rem)] min-h-[34rem] w-full max-w-[1600px] flex-col gap-3 p-3 md:p-4'>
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

      <div className='flex min-h-0 flex-1 gap-3'>
        {/* Left: Simple Session List */}
        <aside className='hidden w-64 shrink-0 overflow-hidden rounded-lg border bg-card lg:flex lg:flex-col'>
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

        {/* Center: Clean Chat Area */}
        <section className='flex min-w-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card'>
          {/* Minimal Chat Header */}
          <div className='flex items-center justify-between gap-2 border-b px-3 py-2.5 md:px-4'>
            <div className='flex min-w-0 items-center gap-2'>
              <Button
                ref={drawerTriggerRef}
                type='button'
                variant='outline'
                size='icon'
                aria-label='打开会话列表'
                aria-expanded={sidebarDrawerOpen}
                aria-controls={mobileDrawerId}
                onClick={() => setSidebarDrawerOpen(true)}
                className='size-9 shrink-0 lg:hidden'
              >
                <PanelLeft className='size-4' aria-hidden='true' />
              </Button>
              <div className='min-w-0'>
                <h1 className='truncate text-sm font-semibold md:text-base'>
                  {activeSession?.name || '新对话'}
                </h1>
                <p className='truncate text-xs text-muted-foreground'>
                  {selectedAgentObj?.name || '未选择智能体'}
                  {resolvedModel ? ` · ${resolvedModel}` : ' · 未选模型'}
                </p>
              </div>
            </div>

            <div className='flex shrink-0 items-center gap-1.5'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                aria-expanded={mobileConfigOpen}
                aria-controls={configDrawerId}
                onClick={() => setMobileConfigOpen(true)}
                className='h-9 gap-1.5 xl:hidden'
              >
                <Settings2 className='size-4 shrink-0' aria-hidden='true' />
                <span>配置</span>
              </Button>
              <Button
                type='button'
                variant={desktopConfigOpen ? 'secondary' : 'outline'}
                size='sm'
                aria-expanded={desktopConfigOpen}
                onClick={() => setDesktopConfigOpen((prev) => !prev)}
                className='hidden h-9 gap-1.5 xl:inline-flex'
              >
                <PanelRight className='size-4 shrink-0' aria-hidden='true' />
                <span>{desktopConfigOpen ? '收起配置' : '展开配置'}</span>
              </Button>
            </div>
          </div>

          {/* Messages timeline */}
          <div className='relative min-h-0 flex-1'>
            <div
              ref={scrollContainerRef}
              onScroll={handleTimelineScroll}
              role='log'
              aria-label='对话消息记录'
              className='h-full overflow-y-auto px-3 py-4 md:px-6'
            >
              <div className='mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4'>
                {sessionId && messagesQuery.isLoading && !hasLiveOverlay ? (
                  <div className='space-y-3'>
                    <Skeleton className='h-16 w-3/4' />
                    <Skeleton className='ml-auto h-14 w-2/3' />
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

                    return (
                      <ChatMessageBubble
                        key={msg.id}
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
                  })
                )}
                {hasLiveOverlay &&
                  sessionId &&
                  streamState.interactions.map((item) => (
                    <InteractionCard
                      key={item.id}
                      item={item}
                      workspaceId={workspaceId}
                      sessionId={sessionId}
                      canExecute={perms.canExecute}
                    />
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
                className='absolute right-4 bottom-3 min-h-10 gap-1 shadow-md'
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
          <div className='border-t px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:px-6'>
            <div className='mx-auto w-full max-w-3xl space-y-2'>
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

              {!perms.canExecute ? (
                <p className='rounded-md bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground'>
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
                />
              )}
            </div>
          </div>
        </section>

        {/* Right: Independent Configuration Sidebar */}
        {desktopConfigOpen && (
          <aside className='hidden w-80 shrink-0 overflow-hidden rounded-lg border bg-card xl:flex xl:flex-col'>
            {renderConfigSidebarContent()}
          </aside>
        )}

        <Sheet open={mobileConfigOpen} onOpenChange={setMobileConfigOpen}>
          <SheetContent
            id={configDrawerId}
            side='right'
            className='flex w-[90vw] max-w-sm flex-col p-0'
          >
            <SheetHeader className='sr-only'>
              <SheetTitle>对话配置</SheetTitle>
              <SheetDescription>配置当前对话的智能体、模型、知识库与工具</SheetDescription>
            </SheetHeader>
            <div className='min-h-0 flex-1 pt-8'>
              {renderConfigSidebarContent()}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </div>
  )
}
