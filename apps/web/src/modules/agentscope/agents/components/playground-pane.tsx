import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import {
  ArrowUp,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mic,
  Paperclip,
  SlidersHorizontal,
  Square,
  Target,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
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
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { executeGoalPipeline, type GoalRunResponse } from '../../api/extensions'
import { transcribeAudio, type ImageAttachment } from '../../api/media'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../../api/request-meta'
import {
  createSession,
  interruptSession,
  sendSessionMessage,
} from '../../api/sessions'
import { streamSessionEvents } from '../../api/stream'
import { InteractionCard } from '../../chat/interaction-card'
import {
  DEFAULT_MEDIA_SETTINGS,
  IMAGE_ACCEPT,
  MAX_AUDIO_BYTES,
  MAX_IMAGES,
  imageDataUrl,
  readImage,
  type MediaSettings,
} from '../../chat/media'
import { ChatMessageBubble } from '../../chat/message-bubble'
import {
  chatStreamReducer,
  createInitialChatStreamState,
} from '../../chat/stream-reducer'
import { RequestIdCopyLine } from '../../shared-badges'
import type { AgentDraftState } from '../schema'
import {
  DigitalEmployeeAvatar,
  inferEmployeeRole,
} from './digital-employee-avatar'

const AUDIO_ACCEPT = '.wav,.mp3,.m4a,.webm,.ogg'

const STARTER_PROMPTS = [
  '请介绍一下你的核心能力与擅长场景',
  '帮我总结一下接下来讨论的步骤框架',
  '给出一个你典型输出格式的示例',
]

export interface PlaygroundPaneProps {
  workspaceId: string
  agentId?: string
  draft: AgentDraftState
  isDirty: boolean
  canExecute: boolean
  readOnly: boolean
  isSaving: boolean
  onSave?: () => void
}

export function PlaygroundPane({
  workspaceId,
  agentId,
  draft,
  isDirty,
  canExecute,
  readOnly,
  isSaving,
  onSave,
}: PlaygroundPaneProps) {
  const inputId = useId()
  const imageInputRef = useRef<HTMLInputElement>(null)
  const audioInputRef = useRef<HTMLInputElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const streamAbortRef = useRef<AbortController | null>(null)
  const mediaAbortRef = useRef<AbortController | null>(null)
  const debugSessionIdRef = useRef<string | null>(null)

  const [input, setInput] = useState('')
  const [fallbackMessages, setFallbackMessages] = useState<
    { role: 'user' | 'assistant'; text: string }[]
  >([])
  const [streamState, dispatch] = useReducer(
    chatStreamReducer,
    undefined,
    createInitialChatStreamState,
  )
  const [debugSessionId, setDebugSessionId] = useState<string | null>(null)
  const [isSending, setIsSending] = useState(false)
  const [submitError, setSubmitError] = useState<{
    message: string
    requestId?: string
  } | null>(null)

  // Media state (images + ASR audio transcription)
  const [attachments, setAttachments] = useState<ImageAttachment[]>([])
  const [mediaSettings, setMediaSettings] = useState<MediaSettings>(
    DEFAULT_MEDIA_SETTINGS,
  )
  const [readingImages, setReadingImages] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [mediaError, setMediaError] = useState('')

  // Goal Pipeline dialog state
  const [goalOpen, setGoalOpen] = useState(false)
  const [goalPrompt, setGoalPrompt] = useState('')
  const [goalRunning, setGoalRunning] = useState(false)
  const [goalResult, setGoalResult] = useState<GoalRunResponse | null>(null)
  const [goalError, setGoalError] = useState<string | null>(null)

  const canLiveDebug = Boolean(
    agentId && canExecute && draft.defaultModel.trim(),
  )
  const isStreaming =
    streamState.phase === 'streaming' ||
    streamState.phase === 'reconnecting' ||
    streamState.phase === 'interrupting'
  const mediaBusy = readingImages || transcribing || isSending

  const abortActiveStream = useCallback(() => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort()
      streamAbortRef.current = null
    }
  }, [])

  // Cleanup active streams/uploads on unmount or scope change
  useEffect(() => {
    return () => {
      abortActiveStream()
      mediaAbortRef.current?.abort()
      mediaAbortRef.current = null
    }
  }, [abortActiveStream, workspaceId, agentId])

  useEffect(() => {
    debugSessionIdRef.current = debugSessionId
  }, [debugSessionId])

  // Auto-scroll preview timeline
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [
    fallbackMessages.length,
    streamState.messages,
    streamState.interactions.length,
  ])

  const kbCount = draft.ragBinding.knowledge_base_ids?.length ?? 0
  const capabilityBadges = [
    kbCount > 0 ? `知识库 ${kbCount}` : null,
    draft.behavior.plan_tools_enabled ? '任务规划' : null,
    draft.behavior.reme?.enabled
      ? `记忆·${
          draft.behavior.reme.engine === 'agentic'
            ? 'Agentic'
            : draft.behavior.reme.engine === 'mem0'
              ? 'Mem0'
              : 'ReMe'
        }`
      : null,
    (draft.behavior.tool_groups?.length ?? 0) > 0
      ? `工具组 ${draft.behavior.tool_groups?.length}`
      : null,
    draft.behavior.goal_pipeline?.enabled ? '验收闭环' : null,
    draft.behavior.a2a_config?.enabled ? 'A2A' : null,
    draft.behavior.injection_config?.enabled ? '环境感知' : null,
    draft.behavior.offload_enabled ? '上下文卸载' : null,
  ].filter(Boolean) as string[]

  const statusMeta = canLiveDebug
    ? isDirty
      ? {
          label: '草稿未保存',
          dotClass: 'bg-amber-500',
          pillClass:
            'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        }
      : {
          label: '沙盒就绪',
          dotClass: 'bg-emerald-500',
          pillClass:
            'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
        }
    : !agentId
      ? {
          label: '创建前预览',
          dotClass: 'bg-muted-foreground/60',
          pillClass: 'border-border bg-muted/60 text-muted-foreground',
        }
      : !canExecute
        ? {
            label: '只读预览',
            dotClass: 'bg-muted-foreground/60',
            pillClass: 'border-border bg-muted/60 text-muted-foreground',
          }
        : {
            label: '待绑模型',
            dotClass: 'bg-amber-500',
            pillClass:
              'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
          }

  const openDebugStream = useCallback(
    async (params: {
      targetSessionId: string
      initialContent?: string
      images?: ImageAttachment[]
      resumeLastEventId?: string | null
      onOpenOptimistic?: () => void
    }) => {
      abortActiveStream()
      const controller = new AbortController()
      streamAbortRef.current = controller
      let opened = false

      try {
        await streamSessionEvents({
          workspaceId,
          sessionId: params.targetSessionId,
          signal: controller.signal,
          initialContent: params.initialContent,
          attachments: params.images,
          keepOpen: false,
          lastEventId: params.resumeLastEventId,
          onOpen: () => {
            if (controller.signal.aborted) return
            opened = true
            params.onOpenOptimistic?.()
          },
          onEvent: (envelope, requestId) => {
            if (controller.signal.aborted) return
            dispatch({ type: 'SSE_EVENT', envelope, requestId })
          },
          onReconnecting: (attempt, maxAttempts) => {
            if (controller.signal.aborted) return
            dispatch({ type: 'RECONNECTING', attempt, maxAttempts })
          },
          onError: (err) => {
            if (controller.signal.aborted) return
            setIsSending(false)
            if (
              !opened &&
              (params.initialContent || params.images?.length)
            ) {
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
          onComplete: () => {
            if (controller.signal.aborted) return
            setIsSending(false)
          },
        })
      } finally {
        if (streamAbortRef.current === controller) {
          streamAbortRef.current = null
        }
      }
    },
    [abortActiveStream, workspaceId],
  )

  const handleClear = () => {
    abortActiveStream()
    setIsSending(false)
    setSubmitError(null)
    setMediaError('')
    setAttachments([])
    setFallbackMessages([])
    setDebugSessionId(null)
    debugSessionIdRef.current = null
    dispatch({ type: 'RESET' })
  }

  const handleAddImages = async (files: File[]) => {
    if (!canLiveDebug || readingImages || isSending) return
    setMediaError('')
    if (files.length + attachments.length > MAX_IMAGES) {
      setMediaError(`每条消息最多添加 ${MAX_IMAGES} 张图片。`)
      return
    }
    setReadingImages(true)
    try {
      const nextImages = await Promise.all(files.map(readImage))
      setAttachments((prev) => [...prev, ...nextImages])
    } catch (err) {
      setMediaError(formatApiErrorMessage(err, '无法读取图片。'))
    } finally {
      setReadingImages(false)
    }
  }

  const handleAddAudio = async (file: File) => {
    if (!canLiveDebug || mediaAbortRef.current) return
    setMediaError('')
    if (
      !file.size ||
      file.size > MAX_AUDIO_BYTES ||
      !/\.(wav|mp3|m4a|webm|ogg)$/i.test(file.name)
    ) {
      setMediaError('请选择不超过 10 MiB 的 WAV、MP3、M4A、WebM 或 OGG 音频。')
      return
    }
    const controller = new AbortController()
    mediaAbortRef.current = controller
    setTranscribing(true)
    try {
      const result = await transcribeAudio(
        workspaceId,
        file,
        mediaSettings.asrModel.trim(),
        draft.defaultCredentialId,
        controller.signal,
      )
      if (!controller.signal.aborted) {
        if (!result.text.trim()) {
          setMediaError('没有识别出可用的语音文字。')
        } else {
          setInput((current) =>
            [current, result.text].filter(Boolean).join('\n').slice(0, 32000),
          )
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setMediaError(
          formatApiErrorMessage(err, '转写失败，请检查音频或模型设置。'),
        )
      }
    } finally {
      if (!controller.signal.aborted) {
        mediaAbortRef.current = null
        setTranscribing(false)
      }
    }
  }

  const sendMessage = async (rawText: string) => {
    const trimmed = rawText.trim()
    if (!canLiveDebug) {
      if (!trimmed) return
      const replyText = !agentId
        ? '请先保存智能体，保存后即可直接连接真实模型网关进行实时流式调试。'
        : !canExecute
          ? '当前账号缺少 agent:execute 权限或工作空间处于只读状态，仅支持查看开场预览。'
          : '请先在左侧选择模型路由，或点击「在对话中调试」动态选择模型。'
      setFallbackMessages((prev) => [
        ...prev,
        { role: 'user', text: trimmed },
        { role: 'assistant', text: replyText },
      ])
      setInput('')
      return
    }

    if ((!trimmed && !attachments.length) || mediaBusy) return
    setSubmitError(null)
    setIsSending(true)
    const requestId = createClientRequestId()
    const currentImages = attachments

    // Existing open stream: enqueue follow-up message
    if (debugSessionIdRef.current && streamAbortRef.current) {
      const sid = debugSessionIdRef.current
      try {
        await sendSessionMessage({
          workspaceId,
          sessionId: sid,
          body: { content: trimmed, attachments: currentImages },
          requestId,
        })
        setInput((curr) => (curr.trim() === trimmed ? '' : curr))
        setAttachments([])
        if (!isStreaming || currentImages.length) {
          dispatch({
            type: 'APPEND_OPTIMISTIC_USER',
            id: `local-user-${requestId}`,
            text: trimmed,
            images: currentImages,
            createdAt: new Date().toISOString(),
          })
        }
      } catch (err) {
        setSubmitError({
          message: formatApiErrorMessage(err, '无法发送调试消息，请重试。'),
          requestId: extractErrorRequestId(err, requestId),
        })
      } finally {
        setIsSending(false)
      }
      return
    }

    // Create a session if none yet
    let targetSessionId = debugSessionIdRef.current
    if (!targetSessionId) {
      try {
        const created = await createSession({
          workspaceId,
          requestId,
          body: {
            agent_id: agentId!,
            credential_id: draft.defaultCredentialId || null,
            model: draft.defaultModel.trim(),
            name: `调试 · ${(draft.name.trim() || '智能体').slice(0, 32)}`,
          },
        })
        targetSessionId = created.id
        setDebugSessionId(created.id)
        debugSessionIdRef.current = created.id
      } catch (err) {
        setIsSending(false)
        setSubmitError({
          message: formatApiErrorMessage(err, '创建实时调试会话失败，请重试。'),
          requestId: extractErrorRequestId(err, requestId),
        })
        return
      }
    }

    await openDebugStream({
      targetSessionId,
      initialContent: trimmed,
      images: currentImages,
      onOpenOptimistic: () => {
        setIsSending(false)
        dispatch({
          type: 'APPEND_OPTIMISTIC_USER',
          id: `local-user-${requestId}`,
          text: trimmed,
          images: currentImages,
          createdAt: new Date().toISOString(),
        })
        setInput((curr) => (curr.trim() === trimmed ? '' : curr))
        setAttachments([])
      },
    })
  }

  const handleInterrupt = async () => {
    const sid = debugSessionIdRef.current
    if (!sid || streamState.phase === 'interrupting') return
    dispatch({ type: 'INTERRUPT_REQUESTED' })
    try {
      await interruptSession({
        workspaceId,
        sessionId: sid,
        requestId: createClientRequestId(),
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

  const runGoal = async () => {
    if (!agentId || !goalPrompt.trim()) return
    setGoalRunning(true)
    setGoalError(null)
    setGoalResult(null)
    try {
      const res = await executeGoalPipeline({
        workspaceId,
        agentId,
        prompt: goalPrompt.trim(),
        credential_id: draft.defaultCredentialId || null,
        model: draft.defaultModel || null,
      })
      setGoalResult(res)
    } catch (err) {
      setGoalError(err instanceof Error ? err.message : '执行验收闭环失败')
    } finally {
      setGoalRunning(false)
    }
  }

  const hasAnyMessages = canLiveDebug
    ? streamState.messages.length > 0 || streamState.interactions.length > 0
    : fallbackMessages.length > 0
  const canClear = hasAnyMessages || Boolean(debugSessionId) || isStreaming
  const roleLabel = inferEmployeeRole(draft.name, draft.description).label
  const agentDisplayName = draft.name.trim() || '智能体'
  const canSubmit = canLiveDebug
    ? Boolean((input.trim() || attachments.length > 0) && !mediaBusy)
    : Boolean(input.trim())
  const displayedError =
    submitError ??
    (streamState.lastError &&
    !streamState.messages.some((message) => message.status === 'error')
      ? {
          message: streamState.lastError.message,
          requestId: streamState.lastError.requestId,
        }
      : null)

  return (
    <div className='flex h-full min-h-[30rem] flex-col bg-transparent'>
      {/* Right Pane Header */}
      <div className='flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-card/60 px-4 py-3 sm:px-5'>
        <div className='flex min-w-0 items-center gap-2'>
          <h2 className='truncate text-sm font-semibold text-foreground'>
            实时调试预览
          </h2>
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusMeta.pillClass}`}
          >
            <span
              aria-hidden='true'
              className={`size-1.5 rounded-full ${statusMeta.dotClass}`}
            />
            <span>{statusMeta.label}</span>
          </span>
        </div>

        <div className='flex shrink-0 items-center gap-1.5'>
          {agentId && canExecute && draft.behavior.goal_pipeline?.enabled && (
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='h-8 gap-1 rounded-lg text-xs'
              onClick={() => setGoalOpen(true)}
            >
              <Target className='size-3.5' aria-hidden='true' />
              <span>运行闭环</span>
            </Button>
          )}
          {agentId && canExecute && (
            <Button
              variant='outline'
              size='sm'
              asChild
              className='h-8 gap-1 rounded-lg text-xs'
            >
              <Link
                to='/w/$workspaceId/chat'
                params={{ workspaceId }}
                search={
                  debugSessionId
                    ? { agentId, sessionId: debugSessionId }
                    : { agentId }
                }
              >
                <span>在对话中调试</span>
                <ExternalLink className='size-3' aria-hidden='true' />
              </Link>
            </Button>
          )}
          <Button
            type='button'
            variant='outline'
            size='sm'
            disabled={!canClear}
            onClick={handleClear}
            className='h-8 gap-1 rounded-lg px-2.5 text-xs'
          >
            <Trash2 className='size-3.5' aria-hidden='true' />
            <span>清空</span>
          </Button>
        </div>
      </div>

      {/* Dirty Draft Notice Strip */}
      {agentId && canExecute && isDirty && (
        <div
          role='status'
          className='flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300 sm:px-5'
        >
          <span>当前有未保存修改，实时调试将按上次保存版本运行</span>
          {!readOnly && onSave && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={isSaving}
              onClick={onSave}
              className='h-7 rounded-md border-amber-500/40 bg-background/80 px-2.5 text-[11px] text-amber-900 hover:bg-background dark:text-amber-200'
            >
              {isSaving ? '保存中…' : '立即保存'}
            </Button>
          )}
        </div>
      )}

      {/* Reconnect Notice */}
      {streamState.phase === 'reconnecting' && (
        <div
          role='status'
          className='flex items-center gap-2 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-300 sm:px-5'
        >
          <Loader2 className='size-3.5 shrink-0 animate-spin' aria-hidden='true' />
          <span>
            连接中断，正在尝试恢复流式连接（第 {streamState.reconnectAttempt}/
            {streamState.maxReconnectAttempts} 次）…
          </span>
        </div>
      )}

      {/* Timeline Body */}
      <div
        ref={scrollContainerRef}
        className='flex-1 overflow-y-auto px-4 py-5 sm:px-5'
      >
        {!hasAnyMessages ? (
          <div className='flex h-full flex-col items-center justify-center gap-4 py-6 text-center'>
            <DigitalEmployeeAvatar
              name={draft.name}
              description={draft.description}
              size='xl'
              shape='circle'
              showStatusDot={false}
            />
            <div className='max-w-sm space-y-1.5'>
              <p className='text-[11px] font-medium text-muted-foreground'>
                {roleLabel}
                {draft.defaultModel ? ` · ${draft.defaultModel}` : ''}
              </p>
              <h3 className='text-base font-semibold text-foreground'>
                {draft.name.trim()
                  ? `你好，我是「${draft.name.trim()}」`
                  : '未命名数字员工'}
              </h3>
              <p className='text-xs leading-relaxed text-muted-foreground'>
                {draft.description.trim() ||
                  '在左侧调整人设、系统提示词、模型路由与能力后，可随时在此发起真实流式调试或预览开场体验。'}
              </p>
            </div>
            {capabilityBadges.length > 0 && (
              <div className='flex flex-wrap justify-center gap-1.5'>
                {capabilityBadges.map((label) => (
                  <Badge
                    key={label}
                    variant='secondary'
                    className='rounded-md text-[10px] font-normal'
                  >
                    {label}
                  </Badge>
                ))}
              </div>
            )}
            <div className='flex flex-wrap justify-center gap-2 pt-1'>
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type='button'
                  onClick={() => void sendMessage(prompt)}
                  className='rounded-full border border-border/80 bg-background px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-muted/50 hover:text-foreground'
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : canLiveDebug ? (
          <div className='space-y-5'>
            {streamState.messages.map((msg) => {
              if (msg.role === 'user') {
                const userText = msg.blocks
                  .filter((b) => b.type === 'text')
                  .map((b) => b.text)
                  .join('\n')
                return (
                  <div key={msg.id} className='flex justify-end'>
                    <div className='max-w-[85%] space-y-2 rounded-2xl bg-muted/80 px-4 py-3 text-sm leading-relaxed text-foreground dark:bg-muted'>
                      {Boolean(msg.pendingImages?.length) && (
                        <div className='flex flex-wrap gap-2'>
                          {msg.pendingImages?.map((img, idx) => (
                            <img
                              key={idx}
                              src={imageDataUrl(img)}
                              alt={img.name}
                              className='size-20 rounded-lg object-cover'
                            />
                          ))}
                        </div>
                      )}
                      {userText && (
                        <p className='break-words whitespace-pre-wrap'>
                          {userText}
                        </p>
                      )}
                    </div>
                  </div>
                )
              }

              return (
                <div key={msg.id} className='space-y-2'>
                  <div className='flex items-center gap-2'>
                    <DigitalEmployeeAvatar
                      name={draft.name}
                      description={draft.description}
                      size='sm'
                      shape='circle'
                      showStatusDot={false}
                      className='size-7'
                    />
                    <span className='truncate text-xs font-semibold text-foreground'>
                      {agentDisplayName}
                    </span>
                    <span className='text-[11px] text-muted-foreground'>
                      {msg.status === 'streaming'
                        ? '生成中…'
                        : msg.status === 'interrupted'
                          ? '已停止'
                          : '刚刚'}
                    </span>
                  </div>
                  <div className='pl-9'>
                    <ChatMessageBubble
                      message={msg}
                      workspaceId={workspaceId}
                      sessionId={debugSessionId ?? undefined}
                      readOnlyReason={canExecute ? null : '只读权限'}
                      onResumeStream={
                        debugSessionId
                          ? () => {
                              void openDebugStream({
                                targetSessionId: debugSessionId,
                                resumeLastEventId: streamState.lastEventId,
                              })
                            }
                          : undefined
                      }
                    />
                  </div>
                </div>
              )
            })}

            {debugSessionId &&
              streamState.interactions.map((item) => (
                <div key={item.id} className='pl-9'>
                  <InteractionCard
                    item={item}
                    workspaceId={workspaceId}
                    sessionId={debugSessionId}
                    canExecute={canExecute}
                  />
                </div>
              ))}
          </div>
        ) : (
          <div className='space-y-4'>
            {fallbackMessages.map((msg, idx) =>
              msg.role === 'user' ? (
                <div key={idx} className='flex justify-end'>
                  <div className='max-w-[85%] rounded-2xl bg-muted/80 px-4 py-3 text-sm leading-relaxed text-foreground dark:bg-muted'>
                    {msg.text}
                  </div>
                </div>
              ) : (
                <div key={idx} className='space-y-2'>
                  <div className='flex items-center gap-2'>
                    <DigitalEmployeeAvatar
                      name={draft.name}
                      description={draft.description}
                      size='sm'
                      shape='circle'
                      showStatusDot={false}
                      className='size-7'
                    />
                    <span className='truncate text-xs font-semibold text-foreground'>
                      {agentDisplayName}
                    </span>
                    <span className='text-[11px] text-muted-foreground'>
                      预览提示
                    </span>
                  </div>
                  <div className='pl-9'>
                    <div className='rounded-xl border border-border/80 bg-background px-3.5 py-2.5 text-sm leading-relaxed text-foreground'>
                      {msg.text}
                    </div>
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </div>

      {/* Bottom Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void sendMessage(input)
        }}
        className='space-y-2 border-t border-border/80 bg-card/50 p-3.5 sm:px-5 sm:py-4'
      >
        {displayedError && (
          <Alert variant='destructive' role='alert' className='rounded-xl'>
            <AlertDescription className='text-xs'>
              <p>{displayedError.message}</p>
              <RequestIdCopyLine requestId={displayedError.requestId} />
            </AlertDescription>
          </Alert>
        )}

        <div className='rounded-2xl border border-border/80 bg-background p-2.5 shadow-2xs transition-shadow focus-within:border-foreground/30 focus-within:ring-2 focus-within:ring-ring/15'>
          {(attachments.length > 0 || readingImages) && (
            <ul className='mb-2 flex flex-wrap gap-2 px-1'>
              {attachments.map((image, index) => (
                <li
                  key={`${image.name}-${index}`}
                  className='flex max-w-full items-center gap-1.5 rounded-lg bg-muted px-2 py-1 text-xs'
                >
                  <img
                    src={imageDataUrl(image)}
                    alt={image.name}
                    className='size-6 shrink-0 rounded object-cover'
                  />
                  <span className='max-w-[140px] truncate'>{image.name}</span>
                  <button
                    type='button'
                    disabled={mediaBusy}
                    aria-label={`移除图片 ${image.name}`}
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.filter((_, i) => i !== index),
                      )
                    }
                    className='rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-50'
                  >
                    <X className='size-3' aria-hidden='true' />
                  </button>
                </li>
              ))}
              {readingImages && (
                <li className='flex items-center gap-1.5 rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground'>
                  <Loader2 className='size-3 animate-spin' aria-hidden='true' />
                  <span>处理图片中…</span>
                </li>
              )}
            </ul>
          )}

          <Label htmlFor={inputId} className='sr-only'>
            实时调试消息
          </Label>
          <Textarea
            id={inputId}
            value={input}
            rows={2}
            maxLength={32000}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (canSubmit) void sendMessage(input)
              }
            }}
            placeholder='输入测试问题，实时验证配置…'
            className='min-h-[48px] w-full resize-none border-0 bg-transparent px-1.5 py-1 text-sm leading-relaxed shadow-none focus-visible:ring-0'
          />

          <div className='mt-1.5 flex items-center justify-between gap-2 px-0.5'>
            <div className='flex items-center gap-1'>
              <input
                hidden
                ref={imageInputRef}
                type='file'
                multiple
                accept={IMAGE_ACCEPT}
                aria-label='选择调试图片文件'
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? [])
                  event.target.value = ''
                  if (files.length) void handleAddImages(files)
                }}
              />
              <input
                hidden
                ref={audioInputRef}
                type='file'
                accept={AUDIO_ACCEPT}
                aria-label='选择调试语音文件'
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void handleAddAudio(file)
                }}
              />

              <Button
                type='button'
                variant='ghost'
                size='icon'
                disabled={
                  !canLiveDebug || mediaBusy || attachments.length >= MAX_IMAGES
                }
                aria-label='上传图片/附件'
                title={
                  canLiveDebug
                    ? `添加图片（最多 ${MAX_IMAGES} 张，单张 ≤ 2 MiB）`
                    : '保存智能体并绑定模型后可上传图片调试'
                }
                onClick={() => imageInputRef.current?.click()}
                className='size-8 rounded-lg text-muted-foreground hover:text-foreground'
              >
                <Paperclip className='size-4' aria-hidden='true' />
              </Button>

              <Button
                type='button'
                variant='ghost'
                size='icon'
                disabled={!canLiveDebug || mediaBusy}
                aria-label='语音转文字 (ASR)'
                title={
                  canLiveDebug
                    ? '上传音频并转写为文本（WAV / MP3 / M4A / WebM / OGG，≤ 10 MiB）'
                    : '保存智能体并绑定模型后可使用语音转写'
                }
                onClick={() => audioInputRef.current?.click()}
                className='size-8 rounded-lg text-muted-foreground hover:text-foreground'
              >
                {transcribing ? (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                ) : (
                  <Mic className='size-4' aria-hidden='true' />
                )}
              </Button>

              {canLiveDebug && (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      aria-label='音频模型设置'
                      title='音频模型设置'
                      className='size-8 rounded-lg text-muted-foreground hover:text-foreground'
                    >
                      <SlidersHorizontal className='size-4' aria-hidden='true' />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align='start' className='w-64 space-y-2.5 p-3'>
                    <p className='text-xs font-semibold'>音频模型与声音设置</p>
                    {(
                      [
                        ['asrModel', '转写模型 (ASR)'],
                        ['ttsModel', '朗读模型 (TTS)'],
                        ['voice', '朗读声音'],
                      ] as const
                    ).map(([key, label]) => (
                      <Label key={key} className='grid gap-1 text-xs'>
                        <span className='text-muted-foreground'>{label}</span>
                        <Input
                          value={mediaSettings[key]}
                          maxLength={120}
                          className='h-8 text-xs'
                          onChange={(e) =>
                            setMediaSettings((prev) => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                        />
                      </Label>
                    ))}
                  </PopoverContent>
                </Popover>
              )}

              {transcribing && (
                <span
                  aria-live='polite'
                  className='ml-1 text-xs text-muted-foreground'
                >
                  转写中…
                </span>
              )}
            </div>

            <div className='flex items-center gap-1.5'>
              {canLiveDebug && isStreaming && (
                <Button
                  type='button'
                  variant='destructive'
                  size='sm'
                  disabled={streamState.phase === 'interrupting'}
                  onClick={() => void handleInterrupt()}
                  className='h-8 gap-1 rounded-lg px-2.5 text-xs'
                >
                  <Square className='size-3' aria-hidden='true' />
                  <span>
                    {streamState.phase === 'interrupting' ? '停止中…' : '停止'}
                  </span>
                </Button>
              )}
              <Button
                type='submit'
                size='icon'
                disabled={!canSubmit}
                aria-label='发送'
                title={canLiveDebug && isStreaming ? '加入队列' : '发送'}
                className='size-8 shrink-0 rounded-lg'
              >
                {isSending ? (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                ) : (
                  <ArrowUp className='size-4' aria-hidden='true' />
                )}
              </Button>
            </div>
          </div>
        </div>

        {mediaError && (
          <p className='px-1 text-xs text-destructive' aria-live='polite'>
            {mediaError}
          </p>
        )}
      </form>

      {/* Goal Pipeline Execution Dialog */}
      <Dialog open={goalOpen} onOpenChange={setGoalOpen}>
        <DialogContent className='max-w-2xl'>
          <DialogHeader>
            <DialogTitle>运行目标验收闭环（Goal Pipeline）</DialogTitle>
            <DialogDescription>
              将调用真实模型执行「执行智能体 → 验收智能体」循环，未通过时自动带着反馈返工。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-3'>
            <Textarea
              rows={3}
              value={goalPrompt}
              onChange={(e) => setGoalPrompt(e.target.value)}
              placeholder='输入需要通过验收闭环完成的任务目标…'
            />
            {goalError && (
              <p className='text-xs text-destructive'>{goalError}</p>
            )}
            {goalResult && (
              <div className='max-h-80 space-y-2.5 overflow-y-auto rounded-lg border bg-muted/20 p-3'>
                <div className='flex items-center gap-2 text-sm font-medium'>
                  {goalResult.status === 'completed' ? (
                    <CheckCircle2
                      className='size-4 text-emerald-600'
                      aria-hidden='true'
                    />
                  ) : (
                    <XCircle
                      className='size-4 text-amber-600'
                      aria-hidden='true'
                    />
                  )}
                  <span>
                    状态：
                    {goalResult.status === 'completed'
                      ? '验收通过'
                      : goalResult.status === 'max_iters_reached'
                        ? '已达最大轮数'
                        : `失败：${goalResult.error ?? ''}`}
                  </span>
                </div>
                {goalResult.rounds.map((r) => (
                  <div
                    key={r.round}
                    className='space-y-1.5 rounded-md border bg-background p-2.5 text-xs'
                  >
                    <div className='flex items-center justify-between'>
                      <span className='font-semibold'>第 {r.round} 轮</span>
                      <Badge variant={r.approved ? 'secondary' : 'outline'}>
                        {r.approved ? 'PASS 通过' : 'REJECT 退回'}
                      </Badge>
                    </div>
                    <p className='line-clamp-4 whitespace-pre-wrap text-foreground'>
                      {r.executor_output}
                    </p>
                    <p className='border-t pt-1 whitespace-pre-wrap text-muted-foreground'>
                      验收意见：{r.verifier_output}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              onClick={() => setGoalOpen(false)}
            >
              关闭
            </Button>
            <Button
              type='button'
              disabled={goalRunning || !goalPrompt.trim()}
              onClick={() => void runGoal()}
              className='gap-1.5'
            >
              {goalRunning && (
                <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              )}
              <span>开始执行</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
