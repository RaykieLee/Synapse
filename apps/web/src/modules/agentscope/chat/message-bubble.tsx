/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/MessageBubble.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Modified for Synapse: integrates ReactMarkdown + remark-gfm, collapsible thinking & hint blocks,
 * grouped tool renderers, elapsed/usage footer badge, and preserves Synapse image attachments,
 * knowledge references, TTS playback, tool approvals, and SSE error recovery.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bot,
  CalendarClock,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  MessageSquareQuote,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Wrench,
} from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RequestIdCopyLine } from '../shared-badges'
import {
  copyToClipboard,
  formatNumber,
  formatTime,
  parseIsoTimestampMs,
} from './format-utils'
import { HistoryImage, imageDataUrl } from './media'
import type {
  ChatTimelineMessage,
  HintContentBlock,
  ThinkingContentBlock,
  ToolApprovalContentBlock,
} from './stream-reducer'
import { groupChatBlocks, renderToolGroup } from './tool-renderers'
import { KnowledgeReferences } from './tool-renderers/knowledge-renderer'

function CodeBlock({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  const [copied, setCopied] = useState(false)
  const isInline = !String(className ?? '').startsWith('language-')
  if (isInline) {
    return (
      <code
        className={`rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] break-all ${className ?? ''}`}
      >
        {children}
      </code>
    )
  }

  const rawText = String(children).replace(/\n$/, '')
  return (
    <div className='group relative my-2 w-full rounded-lg border bg-muted/60'>
      <Button
        type='button'
        size='icon'
        variant='ghost'
        aria-label={copied ? '已复制代码' : '复制代码'}
        className='absolute top-1.5 right-1.5 z-10 size-7 opacity-80 transition-opacity hover:opacity-100'
        onClick={async (e) => {
          e.preventDefault()
          e.stopPropagation()
          const ok = await copyToClipboard(rawText)
          if (ok) {
            setCopied(true)
            setTimeout(() => setCopied(false), 1600)
          }
        }}
      >
        {copied ? (
          <Check className='size-3.5 text-emerald-600' aria-hidden='true' />
        ) : (
          <Copy className='size-3.5' aria-hidden='true' />
        )}
      </Button>
      <div className='w-full max-w-full overflow-x-auto p-3 pr-10'>
        <code className={`font-mono text-xs leading-relaxed ${className ?? ''}`}>
          {children}
        </code>
      </div>
    </div>
  )
}

function MarkdownTextBlock({
  text,
  streaming,
  isUser,
}: {
  text: string
  streaming: boolean
  isUser: boolean
}) {
  if (isUser) {
    return (
      <div className='leading-relaxed break-words whitespace-pre-wrap'>
        {text}
      </div>
    )
  }

  return (
    <div className='chat-prose w-full min-w-0 text-sm leading-relaxed break-words'>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code: ({ className, children }) => (
            <CodeBlock className={className}>{children}</CodeBlock>
          ),
          pre: ({ children }) => <>{children}</>,
          a: ({ href, children }) => (
            <a
              href={href}
              target='_blank'
              rel='noopener noreferrer'
              className='text-primary underline underline-offset-4 hover:opacity-80'
            >
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
      {streaming && (
        <span
          className='ml-1 inline-block h-4 w-1.5 animate-pulse bg-current align-text-bottom'
          aria-hidden='true'
        />
      )}
    </div>
  )
}

function ThinkingBlockView({ block }: { block: ThinkingContentBlock }) {
  const isStreaming = block.status === 'streaming'
  return (
    <details
      open={isStreaming || undefined}
      className='rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground'
    >
      <summary className='flex cursor-pointer items-center gap-1.5 font-medium select-none'>
        {isStreaming && (
          <Loader2 className='size-3 animate-spin' aria-hidden='true' />
        )}
        <span>{isStreaming ? '思考中…' : '思考过程'}</span>
      </summary>
      <p className='mt-2 border-l-2 border-border pl-2.5 leading-relaxed break-words whitespace-pre-wrap'>
        {block.thinking}
      </p>
    </details>
  )
}

function HintBlockView({ block }: { block: HintContentBlock }) {
  const [open, setOpen] = useState(false)
  let label = '系统提示'
  let sublabel: string | null = null
  let HintIcon = MessageSquareQuote

  if (block.source) {
    try {
      const parsed = JSON.parse(block.source) as {
        label?: string
        sublabel?: string
      }
      if (parsed.label === 'team_message') {
        label = '团队消息'
        HintIcon = Bot
      } else if (parsed.label === 'schedule') {
        label = '定时任务'
        HintIcon = CalendarClock
      } else if (parsed.label === 'tool_output') {
        label = '工具输出'
        HintIcon = Wrench
      } else if (parsed.label) {
        label = parsed.label
      } else {
        label = block.source
      }
      sublabel = parsed.sublabel ?? null
    } catch {
      label = block.source
    }
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className='max-w-full rounded-lg border bg-background/70 text-xs'
    >
      <CollapsibleTrigger asChild>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='h-8 w-full max-w-full justify-start gap-1.5 px-2.5 text-xs font-medium'
        >
          <HintIcon className='size-3.5 shrink-0' aria-hidden='true' />
          <span className='tracking-tight'>{label}</span>
          {sublabel && (
            <span className='max-w-[200px] truncate font-normal text-muted-foreground'>
              {sublabel}
            </span>
          )}
          <ChevronDown
            className={`ml-auto size-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden='true'
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className='border-t px-3 py-2 break-words whitespace-pre-wrap text-muted-foreground'>
        {block.text}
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
      className='min-w-0 space-y-2.5 rounded-lg border border-amber-500/40 bg-background p-3 text-xs'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div
          id={headingId}
          className='flex min-w-0 items-center gap-2 font-medium'
        >
          <StatusIcon
            className='size-4 shrink-0 text-amber-600 dark:text-amber-400'
            aria-hidden='true'
          />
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
          <pre className='max-h-56 max-w-full overflow-x-auto overflow-y-auto rounded bg-muted p-2 font-mono text-[11px] break-all whitespace-pre-wrap'>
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
                className='h-auto min-h-9 gap-1 px-2 py-1 text-xs'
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
              <pre className='mt-1 max-h-48 max-w-full overflow-x-auto overflow-y-auto rounded bg-muted p-2 font-mono text-[11px] break-all whitespace-pre-wrap'>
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
              placeholder='可选：说明允许或拒绝原因'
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
              className='min-h-10 gap-1.5'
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
              className='min-h-10 gap-1.5'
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
          当前处于只读状态（{readOnlyReason || '无执行权限'}），无法提交审批。
        </p>
      )}
    </section>
  )
}

export interface ChatMessageBubbleProps {
  message: ChatTimelineMessage
  workspaceId: string
  sessionId?: string
  readOnlyReason: string | null
  speechControl?: ReactNode
  onResumeStream?: () => void
}

export function ChatMessageBubble({
  message,
  workspaceId,
  sessionId,
  readOnlyReason,
  speechControl,
  onResumeStream,
}: ChatMessageBubbleProps) {
  const isUser = message.role === 'user'
  const isRunning = message.status === 'streaming'
  const [liveTick, setLiveTick] = useState<{ id: string; elapsed: number } | null>(
    null,
  )

  useEffect(() => {
    if (!isRunning) return
    const startedAt = Date.now()
    const timer = setInterval(() => {
      setLiveTick({
        id: message.id,
        elapsed: Math.max(0, (Date.now() - startedAt) / 1000),
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [isRunning, message.id])

  const liveElapsedSec =
    isRunning && liveTick?.id === message.id ? liveTick.elapsed : 0

  const groupedBlocks = groupChatBlocks(message.blocks)
  const hasImages = Boolean(
    message.attachments?.length || message.pendingImages?.length,
  )
  const hasBody =
    groupedBlocks.length > 0 ||
    hasImages ||
    Boolean(message.references?.length) ||
    message.status === 'error'

  const startMs = parseIsoTimestampMs(message.createdAt)
  const endMs = parseIsoTimestampMs(message.finishedAt)
  const elapsedText = isRunning
    ? formatTime(liveElapsedSec)
    : !Number.isNaN(startMs) && !Number.isNaN(endMs)
      ? formatTime(Math.max(0, (endMs - startMs) / 1000))
      : null

  const hasUsage =
    Boolean(message.usage) &&
    ((message.usage?.inputTokens ?? 0) > 0 ||
      (message.usage?.outputTokens ?? 0) > 0)

  const showFooter =
    !isUser &&
    (isRunning ||
      message.status === 'interrupted' ||
      Boolean(elapsedText) ||
      hasUsage ||
      Boolean(speechControl))

  return (
    <div
      className={`flex w-full max-w-full flex-col gap-1.5 ${
        isUser ? 'items-end' : 'items-start'
      }`}
    >
      {hasBody && (
        <div
          className={`max-w-full space-y-2.5 text-sm ${
            isUser
              ? 'w-fit max-w-[88%] rounded-2xl bg-secondary px-4 py-2.5 text-secondary-foreground sm:max-w-[78%]'
              : 'w-full min-w-0 px-1 py-1 text-foreground'
          }`}
        >
          {hasImages && (
            <div className='flex flex-wrap gap-2'>
              {sessionId &&
                message.attachments?.map((attachment) => (
                  <HistoryImage
                    key={attachment.index}
                    workspaceId={workspaceId}
                    sessionId={sessionId}
                    messageId={message.id}
                    attachment={attachment}
                  />
                ))}
              {message.pendingImages?.map((image, index) => (
                <img
                  key={index}
                  src={imageDataUrl(image)}
                  alt={image.name}
                  className='size-24 rounded-lg object-cover'
                />
              ))}
            </div>
          )}

          {groupedBlocks.map((block) => {
            if (block.type === 'text') {
              return (
                <MarkdownTextBlock
                  key={block.blockId}
                  text={block.text}
                  streaming={block.status === 'streaming'}
                  isUser={isUser}
                />
              )
            }
            if (block.type === 'thinking') {
              return <ThinkingBlockView key={block.blockId} block={block} />
            }
            if (block.type === 'hint') {
              return <HintBlockView key={block.blockId} block={block} />
            }
            if (block.type === 'tool_call_group') {
              return (
                <div
                  key={block.id}
                  className='flex flex-col gap-y-2 text-muted-foreground'
                >
                  {renderToolGroup(block.toolName, block.calls)}
                </div>
              )
            }
            return (
              <ToolApprovalCard
                key={block.blockId}
                block={block}
                canExecute={false}
                readOnlyReason={readOnlyReason}
                onSubmitDecision={() => undefined}
              />
            )
          })}

          {Boolean(message.references?.length) && (
            <details className='rounded-lg border bg-background/80 text-xs'>
              <summary className='cursor-pointer p-2 font-medium'>
                参考来源（{message.references?.length}）
              </summary>
              <KnowledgeReferences references={message.references ?? []} />
            </details>
          )}

          {message.status === 'error' && message.errorMessage && (
            <Alert variant='destructive' role='alert' className='mt-2'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription className='space-y-2'>
                <p>{message.errorMessage}</p>
                <RequestIdCopyLine requestId={message.requestId} />
                <div className='flex flex-wrap gap-2'>
                  {sessionId && onResumeStream && (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={onResumeStream}
                      className='min-h-9 gap-1.5'
                    >
                      <RefreshCw className='size-3.5' aria-hidden='true' />
                      <span>恢复连接</span>
                    </Button>
                  )}
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    asChild
                    className='min-h-9'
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
      )}

      {showFooter && (
        <div className='flex w-full flex-wrap items-center gap-2 px-1 text-muted-foreground'>
          {(isRunning ||
            message.status === 'interrupted' ||
            Boolean(elapsedText) ||
            hasUsage) && (
            <Badge
              variant='secondary'
              className='gap-1.5 px-2 py-0.5 text-[11px] font-normal'
              aria-label={isRunning ? '生成中' : undefined}
            >
              {isRunning ? (
                <Loader2 className='size-3 animate-spin' aria-hidden='true' />
              ) : message.status === 'error' ? (
                <AlertCircle className='size-3 text-destructive' aria-hidden='true' />
              ) : (
                <CheckCircle className='size-3 text-emerald-600 dark:text-emerald-400' aria-hidden='true' />
              )}
              {isRunning && !elapsedText && <span>生成中…</span>}
              {message.status === 'interrupted' && <span>已停止</span>}
              {elapsedText && (
                <span className='tracking-tight tabular-nums'>{elapsedText}</span>
              )}
              {hasUsage && (
                <>
                  <ArrowUp className='ml-0.5 size-3' aria-hidden='true' />
                  <span className='tabular-nums'>
                    {formatNumber(message.usage?.inputTokens ?? 0)}
                  </span>
                  <ArrowDown className='ml-0.5 size-3' aria-hidden='true' />
                  <span className='tabular-nums'>
                    {formatNumber(message.usage?.outputTokens ?? 0)}
                  </span>
                </>
              )}
            </Badge>
          )}
          {speechControl}
        </div>
      )}
    </div>
  )
}
