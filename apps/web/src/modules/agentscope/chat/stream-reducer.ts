import type { ImageAttachment, MessageAttachmentPublic } from '../api/media'
import type { ToolApprovalCallItem } from '../api/generated'

export type BlockStatus = 'streaming' | 'done' | 'failed'

export interface TextContentBlock {
  type: 'text'
  blockId: string
  text: string
  status: BlockStatus
}

export interface ThinkingContentBlock {
  type: 'thinking'
  blockId: string
  thinking: string
  status: BlockStatus
}

export interface HintContentBlock {
  type: 'hint'
  blockId: string
  source?: string | null
  text: string
}

export type ToolResultDisplayState =
  | 'running'
  | 'success'
  | 'error'
  | 'interrupted'
  | 'denied'

export interface ToolCallContentBlock {
  type: 'tool_call'
  blockId: string
  toolCallId: string
  name: string
  argumentsText: string
  resultText: string
  status: 'running' | 'completed' | 'failed'
  resultState?: ToolResultDisplayState
}

export type ToolApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired' | 'conflict'

export interface ToolApprovalContentBlock {
  type: 'tool_approval'
  blockId: string
  approvalId: string
  toolCallId?: string
  toolName: string
  argumentsText: string
  policyReason?: string
  riskLevel?: string
  expiresAt?: string | null
  status: ToolApprovalStatus
  decisionReason?: string
  resolvedAt?: string | null
  submittingDecision?: 'approve' | 'deny' | null
  errorMessage?: string | null
  errorRequestId?: string | null
}

export type ChatMessageBlock =
  | TextContentBlock
  | ThinkingContentBlock
  | HintContentBlock
  | ToolCallContentBlock
  | ToolApprovalContentBlock

const TERMINAL_APPROVAL_STATUSES = new Set<ToolApprovalStatus>([
  'approved',
  'denied',
  'expired',
  'conflict',
])

export function hasPendingToolApproval(
  messages: readonly ChatTimelineMessage[],
): boolean {
  return messages.some((m) =>
    m.blocks.some(
      (b) => b.type === 'tool_approval' && b.status === 'pending',
    ),
  )
}

export type MessageDeliveryStatus =
  | 'completed'
  | 'streaming'
  | 'interrupted'
  | 'error'

export interface ChatTimelineMessage {
  id: string
  role: 'user' | 'assistant' | 'system'
  blocks: ChatMessageBlock[]
  attachments?: MessageAttachmentPublic[]
  pendingImages?: ImageAttachment[]
  createdAt?: string | null
  finishedAt?: string | null
  usage?: {
    inputTokens: number
    outputTokens: number
  }
  status: MessageDeliveryStatus
  errorMessage?: string
  requestId?: string
  references?: { source: string; text: string }[]
}

export function readKnowledgeReferences(value: unknown) {
  const text = typeof value === 'string' ? value : Array.isArray(value)
    ? value.map((part) => typeof part?.text === 'string' ? part.text : '').join('\n') : ''
  const headers = [...text.matchAll(/(?:^|<content>)\[\d+\] \(source: ([^\n]+)\)\n/gm)]
  return headers.map((entry, index) => ({
    source: entry[1],
    text: text.slice(entry.index + entry[0].length, headers[index + 1]?.index).split('</content>')[0].trim(),
  }))
}

function isKnowledgeHint(value: unknown) {
  if (typeof value !== 'string') return false
  try { return JSON.parse(value)?.label === 'KnowledgeBase' } catch { return false }
}

export type StreamConnectionPhase =
  | 'idle'
  | 'streaming'
  | 'reconnecting'
  | 'interrupting'
  | 'error'

export interface ChatStreamState {
  messages: ChatTimelineMessage[]
  phase: StreamConnectionPhase
  reconnectAttempt: number
  maxReconnectAttempts: number
  lastEventId: string | null
  lastError: { message: string; requestId?: string; status?: number } | null
  a11yAnnouncement: string
  processedEventIds: readonly string[]
  activeReplyId: string | null
  interactions: NativeInteraction[]
}

export interface NativeInteraction {
  id: string
  replyId: string
  kind: 'approval' | 'external'
  calls: ToolApprovalCallItem[]
}

export function readNativeInteraction(data: Record<string, unknown>, type: string): NativeInteraction | null {
  if (typeof data.reply_id !== 'string' || !Array.isArray(data.tool_calls)) return null
  const calls: ToolApprovalCallItem[] = []
  for (const call of data.tool_calls) {
    if (!call || typeof call.id !== 'string' || typeof call.name !== 'string' || typeof call.input !== 'string') return null
    calls.push({
      id: call.id,
      name: call.name,
      input: call.input,
      state: typeof call.state === 'string' ? call.state : undefined,
      suggested_rules: Array.isArray(call.suggested_rules) ? call.suggested_rules : null,
    })
  }
  if (!calls.length) return null
  return {
    id: typeof data.id === 'string' ? data.id : data.reply_id + ':' + calls.map((call) => call.id).join(','),
    replyId: data.reply_id,
    kind: type === 'REQUIRE_USER_CONFIRM' ? 'approval' : 'external',
    calls,
  }
}

export interface NativeSseEnvelope {
  id?: string
  event?: string
  data: Record<string, unknown>
}

const MAX_TOOL_TEXT_CHARS = 32768

function appendBounded(current: string, delta: string): string {
  if (!delta) return current
  const combined = current + delta
  if (combined.length <= MAX_TOOL_TEXT_CHARS) return combined
  return `${combined.slice(0, MAX_TOOL_TEXT_CHARS)}\n…（入参或内容过长已截断预览，完整记录请以工具审计为准）`
}

function formatArgsText(rawValue: unknown): string {
  if (rawValue === undefined || rawValue === null) return ''
  const rawStr =
    typeof rawValue === 'string' ? rawValue : JSON.stringify(rawValue, null, 2)
  if (!rawStr) return ''
  return rawStr.length <= MAX_TOOL_TEXT_CHARS
    ? rawStr
    : `${rawStr.slice(0, MAX_TOOL_TEXT_CHARS)}\n…（入参过长已截断预览，完整记录请以工具审计为准）`
}

function normalizeApprovalStatus(
  rawStatus: unknown,
  approvedFlag: unknown,
  expiresAt: string | null | undefined,
): ToolApprovalStatus {
  const lowered = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : ''
  if (lowered === 'approved' || approvedFlag === true) return 'approved'
  if (lowered === 'denied' || lowered === 'rejected' || approvedFlag === false) {
    return 'denied'
  }
  if (lowered === 'expired' || lowered === 'timeout') return 'expired'
  if (expiresAt) {
    const parsed = Date.parse(expiresAt)
    if (!Number.isNaN(parsed) && parsed <= Date.now()) {
      return 'expired'
    }
  }
  return 'pending'
}

function updateApprovalAcrossMessages(
  messages: readonly ChatTimelineMessage[],
  approvalId: string,
  updater: (block: ToolApprovalContentBlock) => ToolApprovalContentBlock,
): { messages: ChatTimelineMessage[]; updatedBlock: ToolApprovalContentBlock | null } {
  let updatedBlock: ToolApprovalContentBlock | null = null
  const nextMessages = messages.map((msg) => {
    let changed = false
    const nextBlocks = msg.blocks.map((block) => {
      if (block.type === 'tool_approval' && block.approvalId === approvalId) {
        changed = true
        const updated = updater(block)
        updatedBlock = updated
        return updated
      }
      return block
    })
    return changed ? { ...msg, blocks: nextBlocks } : msg
  })
  return { messages: nextMessages, updatedBlock }
}

export function createInitialChatStreamState(): ChatStreamState {
  return {
    messages: [],
    phase: 'idle',
    reconnectAttempt: 0,
    maxReconnectAttempts: 5,
    lastEventId: null,
    lastError: null,
    a11yAnnouncement: '',
    processedEventIds: [],
    activeReplyId: null,
    interactions: [],
  }
}

export interface HistoryMessageInput {
  id: string
  role: string
  content: Array<Record<string, unknown>>
  attachments?: MessageAttachmentPublic[]
  created_at?: string | null
  finished_at?: string | null
  metadata?: Record<string, unknown>
}

function readHintText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

function normalizeToolResultState(
  rawState: unknown,
  isFailed: boolean,
): ToolResultDisplayState {
  const lowered = typeof rawState === 'string' ? rawState.trim().toLowerCase() : ''
  if (lowered === 'interrupted') return 'interrupted'
  if (lowered === 'denied') return 'denied'
  if (lowered === 'error' || lowered === 'failed' || isFailed) return 'error'
  if (lowered === 'running') return 'running'
  return 'success'
}

function normalizeHistoryBlocks(
  messageId: string,
  content: Array<Record<string, unknown>>,
): ChatMessageBlock[] {
  const blocks: ChatMessageBlock[] = []
  content.forEach((raw, idx) => {
    const blockType = typeof raw.type === 'string' ? raw.type : 'text'
    if (blockType === 'text') {
      const text = typeof raw.text === 'string' ? raw.text : ''
      blocks.push({
        type: 'text',
        blockId: `${messageId}-text-${idx}`,
        text,
        status: 'done',
      })
    } else if (blockType === 'thinking') {
      const thinking =
        typeof raw.thinking === 'string'
          ? raw.thinking
          : typeof raw.text === 'string'
            ? raw.text
            : ''
      if (thinking) {
        blocks.push({
          type: 'thinking',
          blockId: typeof raw.id === 'string' ? raw.id : `${messageId}-thinking-${idx}`,
          thinking,
          status: 'done',
        })
      }
    } else if (blockType === 'hint' && !isKnowledgeHint(raw.source)) {
      const text = readHintText(raw.hint)
      if (text) {
        blocks.push({
          type: 'hint',
          blockId: typeof raw.id === 'string' ? raw.id : `${messageId}-hint-${idx}`,
          source: typeof raw.source === 'string' ? raw.source : null,
          text,
        })
      }
    } else if (
      blockType === 'tool_use' ||
      blockType === 'tool_call' ||
      blockType === 'tool_result'
    ) {
      const toolId =
        typeof raw.id === 'string'
          ? raw.id
          : typeof raw.tool_call_id === 'string'
            ? raw.tool_call_id
            : `${messageId}-tool-${idx}`
      const name = typeof raw.name === 'string' ? raw.name : 'tool'
      const rawInput =
        raw.input !== undefined
          ? typeof raw.input === 'string'
            ? raw.input
            : JSON.stringify(raw.input, null, 2)
          : ''
      const output = raw.output ?? raw.content
      const rawOutput = typeof output === 'string' ? output : Array.isArray(output)
        ? output.map((part) => typeof part?.text === 'string' ? part.text : '').filter(Boolean).join('\n')
        : output ? JSON.stringify(output, null, 2) : ''
      const isFailed =
        blockType === 'tool_result' &&
        Boolean(raw.is_error || raw.state === 'error' || raw.state === 'denied')
      const block: ToolCallContentBlock = {
        type: 'tool_call',
        blockId: toolId,
        toolCallId: toolId,
        name,
        argumentsText: rawInput,
        resultText: rawOutput,
        status: isFailed ? 'failed' : 'completed',
        resultState: normalizeToolResultState(raw.state, isFailed),
      }
      const previousIndex = blocks.findIndex((entry) => entry.type === 'tool_call' && entry.toolCallId === toolId)
      const previous = blocks[previousIndex]
      if (previous?.type === 'tool_call') {
        blocks[previousIndex] = { ...block, argumentsText: rawInput || previous.argumentsText, resultText: rawOutput || previous.resultText }
      } else {
        blocks.push(block)
      }
    } else if (
      blockType === 'tool_approval' ||
      blockType === 'confirmation' ||
      blockType === 'permission_request'
    ) {
      const approvalId = String(
        raw.approval_id || raw.id || `${messageId}-approval-${idx}`,
      )
      const expiresAt =
        typeof raw.expires_at === 'string' ? raw.expires_at : null
      const status = normalizeApprovalStatus(
        raw.status ?? raw.decision,
        raw.approved,
        expiresAt,
      )
      blocks.push({
        type: 'tool_approval',
        blockId: `approval-${approvalId}`,
        approvalId,
        toolCallId:
          typeof raw.tool_call_id === 'string' ? raw.tool_call_id : undefined,
        toolName: String(raw.tool_name || raw.name || 'tool'),
        argumentsText: formatArgsText(raw.arguments ?? raw.input),
        policyReason:
          typeof raw.reason === 'string'
            ? raw.reason
            : typeof raw.policy_reason === 'string'
              ? raw.policy_reason
              : undefined,
        riskLevel:
          typeof raw.risk_level === 'string' ? raw.risk_level : undefined,
        expiresAt,
        status,
        decisionReason:
          typeof raw.decision_reason === 'string'
            ? raw.decision_reason
            : undefined,
        resolvedAt:
          typeof raw.resolved_at === 'string' ? raw.resolved_at : null,
        submittingDecision: null,
      })
    }
  })
  return blocks
}

export type ChatStreamAction =
  | { type: 'RESET' }
  | { type: 'LOAD_HISTORY'; messages: HistoryMessageInput[] }
  | { type: 'APPEND_OPTIMISTIC_USER'; id: string; text: string; createdAt: string; images?: ImageAttachment[] }
  | { type: 'SSE_EVENT'; envelope: NativeSseEnvelope; requestId?: string }
  | { type: 'RECONNECTING'; attempt: number; maxAttempts: number }
  | { type: 'RECONNECT_EXHAUSTED'; message: string; requestId?: string }
  | { type: 'INTERRUPT_REQUESTED' }
  | { type: 'INTERRUPT_COMPLETED' }
  | { type: 'INTERRUPT_FAILED' }
  | {
      type: 'STREAM_HTTP_ERROR'
      message: string
      status?: number
      requestId?: string
    }
  | {
      type: 'APPROVAL_SUBMIT_START'
      approvalId: string
      decision: 'approve' | 'deny'
    }
  | {
      type: 'APPROVAL_SUBMIT_SUCCESS'
      approvalId: string
      approved: boolean
      reason?: string
    }
  | {
      type: 'APPROVAL_SUBMIT_EXPIRED'
      approvalId: string
      message?: string
      requestId?: string
    }
  | {
      type: 'APPROVAL_SUBMIT_ERROR'
      approvalId: string
      message: string
      requestId?: string
    }
  | {
      type: 'APPROVAL_SUBMIT_CONFLICT'
      approvalId: string
      message?: string
      requestId?: string | null
    }

function ensureStreamingAssistant(
  messages: ChatTimelineMessage[],
  replyId: string,
): { list: ChatTimelineMessage[]; index: number } {
  const existingIdx = messages.findIndex((m) => m.id === replyId)
  if (existingIdx !== -1) {
    return { list: [...messages], index: existingIdx }
  }
  const activeIdx = [...messages]
    .reverse()
    .findIndex((m) => m.role === 'assistant' && m.status === 'streaming')
  if (activeIdx !== -1) {
    return { list: [...messages], index: messages.length - 1 - activeIdx }
  }
  const next = [
    ...messages,
    {
      id: replyId,
      role: 'assistant' as const,
      blocks: [],
      status: 'streaming' as const,
    },
  ]
  return { list: next, index: next.length - 1 }
}

function finalizeStreamingBlocks(
  blocks: ChatMessageBlock[],
  targetStatus: 'done' | 'failed',
): ChatMessageBlock[] {
  return blocks.map((block) => {
    if (block.type === 'text' && block.status === 'streaming') {
      return { ...block, status: targetStatus }
    }
    if (block.type === 'thinking' && block.status === 'streaming') {
      return { ...block, status: targetStatus }
    }
    if (block.type === 'tool_call' && block.status === 'running') {
      return {
        ...block,
        status: targetStatus === 'done' ? 'completed' : 'failed',
        resultState: targetStatus === 'done' ? 'success' : 'error',
      }
    }
    if (block.type === 'tool_approval' && block.status === 'pending') {
      return {
        ...block,
        status: 'expired' as const,
        submittingDecision: null,
      }
    }
    return block
  })
}

export function chatStreamReducer(
  state: ChatStreamState,
  action: ChatStreamAction,
): ChatStreamState {
  switch (action.type) {
    case 'RESET':
      return createInitialChatStreamState()

    case 'LOAD_HISTORY': {
      const mapped: ChatTimelineMessage[] = action.messages.map((msg) => {
        const metaUsage = msg.metadata?.usage as
          | { input_tokens?: number; output_tokens?: number }
          | undefined
        const usage =
          metaUsage &&
          ((metaUsage.input_tokens ?? 0) > 0 || (metaUsage.output_tokens ?? 0) > 0)
            ? {
                inputTokens: Number(metaUsage.input_tokens ?? 0),
                outputTokens: Number(metaUsage.output_tokens ?? 0),
              }
            : undefined
        const finishedAt =
          typeof msg.finished_at === 'string'
            ? msg.finished_at
            : typeof msg.metadata?.finished_at === 'string'
              ? msg.metadata.finished_at
              : null
        return {
          id: msg.id,
          role:
            msg.role === 'user'
              ? 'user'
              : msg.role === 'system'
                ? 'system'
                : 'assistant',
          blocks: normalizeHistoryBlocks(msg.id, msg.content),
          attachments: msg.attachments,
          references: msg.content.flatMap((block) =>
            block.type === 'hint' && isKnowledgeHint(block.source) ? readKnowledgeReferences(block.hint) : []),
          createdAt: msg.created_at ?? null,
          finishedAt,
          ...(usage ? { usage } : {}),
          status: 'completed',
        }
      })
      return {
        ...state,
        messages: mapped,
        lastError: null,
      }
    }

    case 'APPEND_OPTIMISTIC_USER': {
      const userMsg: ChatTimelineMessage = {
        id: action.id,
        role: 'user',
        pendingImages: action.images,
        blocks: [
          {
            type: 'text',
            blockId: `${action.id}-text-0`,
            text: action.text,
            status: 'done',
          },
        ],
        createdAt: action.createdAt,
        status: 'completed',
      }
      return {
        ...state,
        messages: [...state.messages, userMsg],
        phase: 'streaming',
        reconnectAttempt: 0,
        lastError: null,
      }
    }

    case 'RECONNECTING':
      return {
        ...state,
        phase: 'reconnecting',
        reconnectAttempt: action.attempt,
        maxReconnectAttempts: action.maxAttempts,
        a11yAnnouncement: `流连接中断，正在尝试第 ${action.attempt} 次重连`,
      }

    case 'RECONNECT_EXHAUSTED': {
      const nextMessages = state.messages.map((m) =>
        m.status === 'streaming'
          ? {
              ...m,
              blocks: finalizeStreamingBlocks(m.blocks, 'failed'),
              status: 'error' as const,
              errorMessage: action.message,
              requestId: action.requestId,
            }
          : m,
      )
      return {
        ...state,
        messages: nextMessages,
        phase: 'error',
        lastError: { message: action.message, requestId: action.requestId },
        a11yAnnouncement: '流连接重连失败',
      }
    }

    case 'INTERRUPT_REQUESTED':
      return {
        ...state,
        phase: 'interrupting',
      }

    case 'INTERRUPT_COMPLETED': {
      const nextMessages = state.messages.map((m) =>
        m.status === 'streaming'
          ? {
              ...m,
              blocks: finalizeStreamingBlocks(m.blocks, 'done'),
              status: 'interrupted' as const,
            }
          : m,
      )
      return {
        ...state,
        messages: nextMessages,
        phase: 'idle',
        reconnectAttempt: 0,
        a11yAnnouncement: '已停止生成回复',
      }
    }

    case 'INTERRUPT_FAILED':
      return {
        ...state,
        phase: 'streaming',
      }

    case 'STREAM_HTTP_ERROR': {
      const nextMessages = state.messages.map((m) =>
        m.status === 'streaming'
          ? {
              ...m,
              blocks: finalizeStreamingBlocks(m.blocks, 'failed'),
              status: 'error' as const,
              errorMessage: action.message,
              requestId: action.requestId,
            }
          : m,
      )
      return {
        ...state,
        messages: nextMessages,
        phase: 'error',
        reconnectAttempt: 0,
        lastError: {
          message: action.message,
          status: action.status,
          requestId: action.requestId,
        },
        a11yAnnouncement: `请求失败：${action.message}`,
      }
    }

    case 'APPROVAL_SUBMIT_START': {
      const { messages } = updateApprovalAcrossMessages(
        state.messages,
        action.approvalId,
        (block) =>
          TERMINAL_APPROVAL_STATUSES.has(block.status)
            ? block
            : {
                ...block,
                submittingDecision: action.decision,
                errorMessage: null,
                errorRequestId: null,
              },
      )
      return { ...state, messages }
    }

    case 'APPROVAL_SUBMIT_SUCCESS': {
      const nextStatus: ToolApprovalStatus = action.approved
        ? 'approved'
        : 'denied'
      const { messages, updatedBlock } = updateApprovalAcrossMessages(
        state.messages,
        action.approvalId,
        (block) => ({
          ...block,
          status:
            block.status === 'expired' ? 'expired' : nextStatus,
          decisionReason: action.reason?.trim() || block.decisionReason,
          submittingDecision: null,
          errorMessage: null,
          errorRequestId: null,
        }),
      )
      const toolLabel = updatedBlock?.toolName ?? 'tool'
      return {
        ...state,
        messages,
        a11yAnnouncement: action.approved
          ? `已允许工具 ${toolLabel} 本次执行`
          : `已拒绝工具 ${toolLabel} 执行`,
      }
    }

    case 'APPROVAL_SUBMIT_EXPIRED': {
      const { messages, updatedBlock } = updateApprovalAcrossMessages(
        state.messages,
        action.approvalId,
        (block) => ({
          ...block,
          status: TERMINAL_APPROVAL_STATUSES.has(block.status)
            ? block.status
            : 'expired',
          submittingDecision: null,
          errorMessage:
            action.message ??
            '该工具审批已超时失效，系统已自动取消本次执行；您可以重新发送请求。',
          errorRequestId: action.requestId ?? null,
        }),
      )
      const toolLabel = updatedBlock?.toolName ?? 'tool'
      return {
        ...state,
        messages,
        a11yAnnouncement: `工具 ${toolLabel} 的审批已过期或已被处理`,
      }
    }

    case 'APPROVAL_SUBMIT_CONFLICT': {
      const { messages, updatedBlock } = updateApprovalAcrossMessages(
        state.messages,
        action.approvalId,
        (block) => ({
          ...block,
          status: TERMINAL_APPROVAL_STATUSES.has(block.status)
            ? block.status
            : 'conflict',
          submittingDecision: null,
          errorMessage:
            action.message ??
            '该审批已由其他操作完成或工作空间状态已变更，正在同步最新状态。',
          errorRequestId: action.requestId ?? null,
        }),
      )
      const toolLabel = updatedBlock?.toolName ?? 'tool'
      return {
        ...state,
        messages,
        a11yAnnouncement: `工具 ${toolLabel} 的审批状态已发生变更`,
      }
    }

    case 'APPROVAL_SUBMIT_ERROR': {
      const { messages } = updateApprovalAcrossMessages(
        state.messages,
        action.approvalId,
        (block) => ({
          ...block,
          submittingDecision: null,
          errorMessage: action.message,
          errorRequestId: action.requestId ?? null,
        }),
      )
      return { ...state, messages }
    }

    case 'SSE_EVENT': {
      const { envelope, requestId } = action
      const eventId = envelope.id?.trim() || null
      if (eventId && state.processedEventIds.includes(eventId)) {
        return state
      }
      const nextProcessed = eventId
        ? [...state.processedEventIds.slice(-499), eventId]
        : state.processedEventIds
      const nextLastEventId = eventId ?? state.lastEventId

      const data = envelope.data
      const eventType = String(
        envelope.event || data.type || data.event || '',
      ).toUpperCase()
      const replyId = String(
        data.reply_id || data.message_id || 'assistant-active',
      )

      if (eventType === 'REQUIRE_USER_CONFIRM' || eventType === 'REQUIRE_EXTERNAL_EXECUTION') {
        const interaction = readNativeInteraction(data, eventType)
        return {
          ...state,
          ...(interaction && {
            activeReplyId: interaction.replyId,
            phase: 'streaming' as const,
            interactions: [
              ...state.interactions.filter((item) => item.kind !== interaction.kind || item.replyId !== interaction.replyId ||
                !item.calls.every((call) => interaction.calls.some((next) => next.id === call.id))),
              interaction,
            ],
            a11yAnnouncement: interaction.kind === 'approval' ? '回复等待工具审批' : '回复等待您的回答',
          }),
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'REPLY_START') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        ensured.list[ensured.index] = {
          ...ensured.list[ensured.index],
          createdAt:
            ensured.list[ensured.index].createdAt ??
            (typeof data.created_at === 'string'
              ? data.created_at
              : new Date().toISOString()),
          status: 'streaming',
        }
        return {
          ...state,
          messages: ensured.list,
          phase: 'streaming',
          reconnectAttempt: 0,
          activeReplyId: replyId,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
          lastError: null,
          a11yAnnouncement: '智能体正在生成回复',
        }
      }

      if (eventType === 'MODEL_CALL_END') {
        const inputTokens =
          typeof data.input_tokens === 'number' ? data.input_tokens : 0
        const outputTokens =
          typeof data.output_tokens === 'number' ? data.output_tokens : 0
        if (inputTokens > 0 || outputTokens > 0) {
          const ensured = ensureStreamingAssistant(state.messages, replyId)
          const msg = ensured.list[ensured.index]
          const prevUsage = msg.usage ?? { inputTokens: 0, outputTokens: 0 }
          ensured.list[ensured.index] = {
            ...msg,
            usage: {
              inputTokens: prevUsage.inputTokens + inputTokens,
              outputTokens: prevUsage.outputTokens + outputTokens,
            },
          }
          return {
            ...state,
            messages: ensured.list,
            lastEventId: nextLastEventId,
            processedEventIds: nextProcessed,
          }
        }
        return {
          ...state,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'HINT_BLOCK') {
        if (isKnowledgeHint(data.source)) {
          const references = readKnowledgeReferences(data.hint)
          if (references.length) {
            const ensured = ensureStreamingAssistant(state.messages, replyId)
            ensured.list[ensured.index] = { ...ensured.list[ensured.index], references }
            return { ...state, messages: ensured.list, lastEventId: nextLastEventId, processedEventIds: nextProcessed }
          }
        } else {
          const text = readHintText(data.hint)
          if (text) {
            const ensured = ensureStreamingAssistant(state.messages, replyId)
            const msg = ensured.list[ensured.index]
            const blockId = String(
              data.block_id || data.id || `hint-${msg.blocks.length}`,
            )
            if (!msg.blocks.some((b) => b.type === 'hint' && b.blockId === blockId)) {
              ensured.list[ensured.index] = {
                ...msg,
                blocks: [
                  ...msg.blocks,
                  {
                    type: 'hint',
                    blockId,
                    source: typeof data.source === 'string' ? data.source : null,
                    text,
                  },
                ],
              }
            }
            return {
              ...state,
              messages: ensured.list,
              lastEventId: nextLastEventId,
              processedEventIds: nextProcessed,
            }
          }
        }
      }

      if (eventType === 'THINKING_BLOCK_START') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const blockId = String(
          data.block_id || data.id || `thinking-${msg.blocks.length}`,
        )
        const already = msg.blocks.some(
          (b) => b.type === 'thinking' && b.blockId === blockId,
        )
        if (!already) {
          ensured.list[ensured.index] = {
            ...msg,
            blocks: [
              ...msg.blocks,
              {
                type: 'thinking',
                blockId,
                thinking:
                  typeof data.thinking === 'string'
                    ? data.thinking
                    : typeof data.text === 'string'
                      ? data.text
                      : '',
                status: 'streaming',
              },
            ],
          }
        }
        return {
          ...state,
          messages: ensured.list,
          phase: 'streaming',
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'THINKING_BLOCK_DELTA') {
        const delta =
          typeof data.delta === 'string'
            ? data.delta
            : typeof data.thinking === 'string'
              ? data.thinking
              : ''
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const blockId = data.block_id ? String(data.block_id) : null
        const targetIndex = blockId
          ? msg.blocks.findIndex(
              (b) => b.type === 'thinking' && b.blockId === blockId,
            )
          : [...msg.blocks]
              .reverse()
              .findIndex((b) => b.type === 'thinking' && b.status === 'streaming')
        const resolvedIndex =
          blockId || targetIndex === -1
            ? targetIndex
            : msg.blocks.length - 1 - targetIndex

        const nextBlocks = [...msg.blocks]
        if (
          resolvedIndex !== -1 &&
          nextBlocks[resolvedIndex]?.type === 'thinking'
        ) {
          const existing = nextBlocks[resolvedIndex] as ThinkingContentBlock
          nextBlocks[resolvedIndex] = {
            ...existing,
            thinking: existing.thinking + delta,
          }
        } else {
          nextBlocks.push({
            type: 'thinking',
            blockId: blockId ?? `thinking-${nextBlocks.length}`,
            thinking: delta,
            status: 'streaming',
          })
        }
        ensured.list[ensured.index] = { ...msg, blocks: nextBlocks }
        return {
          ...state,
          messages: ensured.list,
          phase: 'streaming',
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'THINKING_BLOCK_END') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const blockId = data.block_id ? String(data.block_id) : null
        const nextBlocks = msg.blocks.map((block) => {
          if (
            block.type === 'thinking' &&
            (blockId ? block.blockId === blockId : block.status === 'streaming')
          ) {
            return { ...block, status: 'done' as const }
          }
          return block
        })
        ensured.list[ensured.index] = { ...msg, blocks: nextBlocks }
        return {
          ...state,
          messages: ensured.list,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'TEXT_BLOCK_START') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const blockId = String(
          data.block_id || data.id || `text-${msg.blocks.length}`,
        )
        const already = msg.blocks.some(
          (b) => b.type === 'text' && b.blockId === blockId,
        )
        if (!already) {
          ensured.list[ensured.index] = {
            ...msg,
            blocks: [
              ...msg.blocks,
              {
                type: 'text',
                blockId,
                text: typeof data.text === 'string' ? data.text : '',
                status: 'streaming',
              },
            ],
          }
        }
        return {
          ...state,
          messages: ensured.list,
          phase: 'streaming',
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'TEXT_BLOCK_DELTA') {
        const delta =
          typeof data.delta === 'string'
            ? data.delta
            : typeof data.text === 'string'
              ? data.text
              : ''
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const blockId = data.block_id ? String(data.block_id) : null
        const targetIndex = blockId
          ? msg.blocks.findIndex(
              (b) => b.type === 'text' && b.blockId === blockId,
            )
          : [...msg.blocks]
              .reverse()
              .findIndex((b) => b.type === 'text' && b.status === 'streaming')
        const resolvedIndex =
          blockId || targetIndex === -1
            ? targetIndex
            : msg.blocks.length - 1 - targetIndex

        const nextBlocks = [...msg.blocks]
        if (resolvedIndex !== -1 && nextBlocks[resolvedIndex]?.type === 'text') {
          const existing = nextBlocks[resolvedIndex] as TextContentBlock
          nextBlocks[resolvedIndex] = {
            ...existing,
            text: existing.text + delta,
          }
        } else {
          nextBlocks.push({
            type: 'text',
            blockId: blockId ?? `text-${nextBlocks.length}`,
            text: delta,
            status: 'streaming',
          })
        }
        ensured.list[ensured.index] = { ...msg, blocks: nextBlocks }
        return {
          ...state,
          messages: ensured.list,
          phase: 'streaming',
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'TEXT_BLOCK_END') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const blockId = data.block_id ? String(data.block_id) : null
        const nextBlocks = msg.blocks.map((block) => {
          if (
            block.type === 'text' &&
            (blockId ? block.blockId === blockId : block.status === 'streaming')
          ) {
            return { ...block, status: 'done' as const }
          }
          return block
        })
        ensured.list[ensured.index] = { ...msg, blocks: nextBlocks }
        return {
          ...state,
          messages: ensured.list,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'TOOL_CALL_START' || eventType === 'TOOL_RESULT_START') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const toolCallId = String(
          data.tool_call_id ||
            data.block_id ||
            data.id ||
            `tool-${msg.blocks.length}`,
        )
        const toolName = String(data.tool_call_name || data.name || data.tool_name || 'tool')
        const exists = msg.blocks.some(
          (b) => b.type === 'tool_call' && b.toolCallId === toolCallId,
        )
        if (exists && eventType === 'TOOL_RESULT_START') {
          ensured.list[ensured.index] = { ...msg, blocks: msg.blocks.map((block) =>
            block.type === 'tool_call' && block.toolCallId === toolCallId ? { ...block, status: 'running', resultState: 'running' } : block) }
        } else if (!exists) {
          const initArgs =
            typeof data.arguments === 'string'
              ? data.arguments
              : data.input !== undefined
                ? JSON.stringify(data.input, null, 2)
                : ''
          ensured.list[ensured.index] = {
            ...msg,
            blocks: [
              ...msg.blocks,
              {
                type: 'tool_call',
                blockId: toolCallId,
                toolCallId,
                name: toolName,
                argumentsText: initArgs,
                resultText: '',
                status: 'running',
                resultState: 'running',
              },
            ],
          }
        }
        return {
          ...state,
          messages: ensured.list,
          phase: 'streaming',
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
          a11yAnnouncement: `正在调用工具：${toolName}`,
        }
      }

      if (eventType === 'TOOL_CALL_DELTA' || eventType === 'TOOL_RESULT_TEXT_DELTA') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const toolCallId = String(data.tool_call_id || data.block_id || '')
        const argsDelta =
          typeof data.arguments_delta === 'string'
            ? data.arguments_delta
            : eventType === 'TOOL_CALL_DELTA' && typeof data.delta === 'string'
              ? data.delta
              : ''
        const outputDelta =
          typeof data.output_delta === 'string'
            ? data.output_delta
            : eventType === 'TOOL_RESULT_TEXT_DELTA' && typeof data.delta === 'string'
              ? data.delta
              : typeof data.result_delta === 'string'
              ? data.result_delta
              : ''
        const nextBlocks = msg.blocks.map((block) => {
          if (
            block.type === 'tool_call' &&
            (toolCallId ? block.toolCallId === toolCallId : block.status === 'running')
          ) {
            return {
              ...block,
              argumentsText: appendBounded(block.argumentsText, argsDelta),
              resultText: appendBounded(block.resultText, outputDelta),
            }
          }
          return block
        })
        ensured.list[ensured.index] = { ...msg, blocks: nextBlocks }
        return {
          ...state,
          messages: ensured.list,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
        }
      }

      if (eventType === 'TOOL_CALL_END' || eventType === 'TOOL_RESULT_END') {
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const toolCallId = String(data.tool_call_id || data.block_id || '')
        let completedName = 'tool'
        const isFailed = Boolean(data.error || data.is_error || data.status === 'failed' || data.state === 'error' || data.state === 'denied')
        const resultState = normalizeToolResultState(data.state, isFailed)
        const resultStr =
          typeof data.output === 'string'
            ? data.output
            : data.result !== undefined
              ? typeof data.result === 'string'
                ? data.result
                : JSON.stringify(data.result, null, 2)
              : typeof data.error === 'string'
                ? data.error
                : ''
        const nextBlocks = msg.blocks.map((block) => {
          if (
            block.type === 'tool_call' &&
            (toolCallId ? block.toolCallId === toolCallId : block.status === 'running')
          ) {
            completedName = block.name
            return {
              ...block,
              resultText: resultStr || block.resultText,
              status: (isFailed ? 'failed' : 'completed') as 'failed' | 'completed',
              resultState,
            }
          }
          return block
        })
        ensured.list[ensured.index] = { ...msg, blocks: nextBlocks }
        return {
          ...state,
          messages: ensured.list,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
          a11yAnnouncement: isFailed
            ? `工具 ${completedName} 执行失败`
            : `工具 ${completedName} 执行完成`,
        }
      }

      if (
        eventType === 'TOOL_APPROVAL_REQUIRED' ||
        eventType === 'CONFIRMATION_REQUIRED' ||
        eventType === 'PERMISSION_REQUEST'
      ) {
        const approvalId = String(
          data.approval_id || data.id || data.request_id || '',
        ).trim()
        if (!approvalId) {
          return {
            ...state,
            lastEventId: nextLastEventId,
            processedEventIds: nextProcessed,
          }
        }
        const toolName = String(data.tool_name || data.name || 'tool')
        const existingApproval = state.messages
          .flatMap((m) => m.blocks)
          .find(
            (b): b is ToolApprovalContentBlock =>
              b.type === 'tool_approval' && b.approvalId === approvalId,
          )
        if (existingApproval) {
          return {
            ...state,
            lastEventId: nextLastEventId,
            processedEventIds: nextProcessed,
          }
        }
        const ensured = ensureStreamingAssistant(state.messages, replyId)
        const msg = ensured.list[ensured.index]
        const expiresAt =
          typeof data.expires_at === 'string' ? data.expires_at : null
        const block: ToolApprovalContentBlock = {
          type: 'tool_approval',
          blockId: `approval-${approvalId}`,
          approvalId,
          toolCallId:
            typeof data.tool_call_id === 'string'
              ? data.tool_call_id
              : undefined,
          toolName,
          argumentsText: formatArgsText(data.arguments ?? data.input),
          policyReason:
            typeof data.reason === 'string'
              ? data.reason
              : typeof data.policy_reason === 'string'
                ? data.policy_reason
                : undefined,
          riskLevel:
            typeof data.risk_level === 'string' ? data.risk_level : undefined,
          expiresAt,
          status: normalizeApprovalStatus(undefined, undefined, expiresAt),
          submittingDecision: null,
        }
        ensured.list[ensured.index] = {
          ...msg,
          blocks: [...msg.blocks, block],
        }
        return {
          ...state,
          messages: ensured.list,
          phase: 'streaming',
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
          a11yAnnouncement: `工具 ${toolName} 需要人工审批，请查看参数并决定允许或拒绝`,
        }
      }

      if (eventType === 'TOOL_APPROVAL_RESOLVED') {
        const approvalId = String(data.approval_id || data.id || '').trim()
        if (!approvalId) {
          return {
            ...state,
            lastEventId: nextLastEventId,
            processedEventIds: nextProcessed,
          }
        }
        const resolvedStatus = normalizeApprovalStatus(
          data.decision ?? data.status,
          data.approved,
          null,
        )
        const resolvedReason =
          typeof data.reason === 'string' ? data.reason : undefined
        const resolvedAt =
          typeof data.resolved_at === 'string' ? data.resolved_at : null
        const { messages: nextMessages, updatedBlock } =
          updateApprovalAcrossMessages(state.messages, approvalId, (block) => {
            if (TERMINAL_APPROVAL_STATUSES.has(block.status)) {
              return { ...block, submittingDecision: null }
            }
            return {
              ...block,
              status:
                resolvedStatus === 'pending' ? 'denied' : resolvedStatus,
              decisionReason: resolvedReason || block.decisionReason,
              resolvedAt: resolvedAt ?? block.resolvedAt,
              submittingDecision: null,
              errorMessage: null,
              errorRequestId: null,
            }
          })
        const toolLabel =
          updatedBlock?.toolName ??
          String(data.tool_name || data.name || 'tool')
        const announcement =
          resolvedStatus === 'approved'
            ? `已允许工具 ${toolLabel} 本次执行`
            : resolvedStatus === 'expired'
              ? `工具 ${toolLabel} 的审批已过期或已被处理`
              : `已拒绝工具 ${toolLabel} 执行`
        return {
          ...state,
          messages: nextMessages,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
          a11yAnnouncement: announcement,
        }
      }

      if (eventType === 'REPLY_END') {
        const interrupted = Boolean(data.interrupted || data.finished_reason === 'interrupted' || state.phase === 'interrupting')
        const failure = data.finished_reason === 'error'
        const errorData = data.error as { message?: unknown } | null | undefined
        const errorMessage = typeof errorData?.message === 'string' ? errorData.message : '智能体执行失败。'
        const finishedAt =
          typeof data.created_at === 'string'
            ? data.created_at
            : new Date().toISOString()
        const nextMessages = state.messages.map((m) =>
          m.status === 'streaming'
            ? {
                ...m,
                blocks: finalizeStreamingBlocks(m.blocks, failure ? 'failed' : 'done'),
                finishedAt,
                status: (failure ? 'error' : interrupted ? 'interrupted' : 'completed') as MessageDeliveryStatus,
                ...(failure && { errorMessage, requestId }),
              }
            : m,
        )
        return {
          ...state,
          messages: nextMessages,
          phase: failure ? 'error' : 'idle',
          lastError: failure ? { message: errorMessage, requestId } : null,
          reconnectAttempt: 0,
          activeReplyId: null,
          interactions: state.interactions.filter((item) => item.replyId !== replyId),
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
          a11yAnnouncement: failure ? '回复失败' : interrupted ? '已停止生成回复' : '回复已完成',
        }
      }

      if (eventType === 'ERROR') {
        const errorMessage = String(
          data.message || data.detail || '智能体执行返回错误',
        )
        const nextMessages = state.messages.map((m) =>
          m.status === 'streaming'
            ? {
                ...m,
                blocks: finalizeStreamingBlocks(m.blocks, 'failed'),
                status: 'error' as const,
                errorMessage,
                requestId,
              }
            : m,
        )
        return {
          ...state,
          messages: nextMessages,
          phase: 'error',
          reconnectAttempt: 0,
          lastEventId: nextLastEventId,
          processedEventIds: nextProcessed,
          lastError: { message: errorMessage, requestId },
          a11yAnnouncement: `生成出错：${errorMessage}`,
        }
      }

      return {
        ...state,
        lastEventId: nextLastEventId,
        processedEventIds: nextProcessed,
      }
    }
  }
}
