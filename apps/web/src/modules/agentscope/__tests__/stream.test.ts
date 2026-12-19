import { describe, expect, it, vi } from 'vitest'
import { registerUnauthorizedHandler, resetAuthExpirationGuard } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import {
  MAX_RECONNECT_ATTEMPTS,
  parseSseFrame,
  streamSessionEvents,
} from '../api/stream'
import {
  chatStreamReducer,
  createInitialChatStreamState,
  hasPendingToolApproval,
} from '../chat/stream-reducer'

function createReadableChunkStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  let index = 0
  return new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(chunks[index]))
      index += 1
    },
  })
}

describe('agentscope native SSE parser and reducer', () => {
  it('shows all native automatic references in SSE and rehydrated history', () => {
    const source = JSON.stringify({ label: 'KnowledgeBase' })
    const hint = '<content>[1] (source: manual.md · Library · score 1.0000)\nFirst fact\n\n[2] (source: guide.pdf · Library · score 0.7500, page: 1)\nSecond fact</content></system-reminder>'
    const initial = createInitialChatStreamState()
    const live = chatStreamReducer(initial, { type: 'SSE_EVENT', envelope: { id: 'hint', event: 'HINT_BLOCK', data: { reply_id: 'reply', source, hint } } })
    const history = chatStreamReducer(initial, { type: 'LOAD_HISTORY', messages: [{ id: 'reply', role: 'assistant', content: [{ type: 'hint', source, hint }] }] })
    expect(live.messages[0].references).toEqual([{ source: 'manual.md · Library · score 1.0000', text: 'First fact' }, { source: 'guide.pdf · Library · score 0.7500, page: 1', text: 'Second fact' }])
    expect(history.messages[0].references).toEqual(live.messages[0].references)
  })

  it('keeps native retrieval arguments and output on the same tool card', () => {
    const data = { reply_id: 'reply', tool_call_id: 'call' }
    const events = [
      { event: 'TOOL_CALL_START', data: { ...data, tool_call_name: 'search_knowledge' } },
      { event: 'TOOL_CALL_DELTA', data: { ...data, delta: '{"query":"granite"}' } },
      { event: 'TOOL_CALL_END', data },
      { event: 'TOOL_RESULT_START', data: { ...data, tool_call_name: 'search_knowledge' } },
      { event: 'TOOL_RESULT_TEXT_DELTA', data: { ...data, delta: 'seven copper gates' } },
      { event: 'TOOL_RESULT_END', data: { ...data, state: 'success' } },
    ]
    const result = events.reduce((state, envelope) => chatStreamReducer(state, { type: 'SSE_EVENT', envelope }), createInitialChatStreamState())
    expect(result.messages[0].blocks).toMatchObject([{ name: 'search_knowledge', argumentsText: '{"query":"granite"}', resultText: 'seven copper gates', status: 'completed' }])
    const fromHistory = chatStreamReducer(createInitialChatStreamState(), { type: 'LOAD_HISTORY', messages: [{
      id: 'reply', role: 'assistant', content: [
        { type: 'tool_call', id: 'call', name: 'search_knowledge', input: '{"query":"granite"}' },
        { type: 'tool_result', id: 'call', name: 'search_knowledge', output: [{ type: 'text', text: 'seven copper gates' }], state: 'success' },
      ],
    }] })
    expect(fromHistory.messages[0].blocks).toEqual(result.messages[0].blocks)
  })

  it('preserves native pending tool calls, suggested rules, and AskUser input until the reply ends', () => {
    const base = createInitialChatStreamState()
    const call = {
      id: 'call-1', name: 'Echo', input: '{"text":"hello"}', state: 'asking',
      suggested_rules: [{ tool_name: 'Echo', behavior: 'allow', rule_content: 'hello', source: 'suggested' }],
    }
    const approval = chatStreamReducer(base, { type: 'SSE_EVENT', envelope: { id: 'a', data: {
      type: 'REQUIRE_USER_CONFIRM', id: 'approval-1', reply_id: 'reply-1', tool_calls: [call],
    } } })
    expect(approval.interactions).toEqual([{ id: 'approval-1', replyId: 'reply-1', kind: 'approval', calls: [call] }])
    expect(approval.activeReplyId).toBe('reply-1')
    const external = chatStreamReducer(approval, { type: 'SSE_EVENT', envelope: { id: 'b', data: {
      type: 'REQUIRE_EXTERNAL_EXECUTION', reply_id: 'reply-1', tool_calls: [{ ...call, name: 'AskUser' }],
    } } })
    expect(external.interactions[1]?.kind).toBe('external')
    const done = chatStreamReducer(external, { type: 'SSE_EVENT', envelope: { id: 'c', data: {
      type: 'REPLY_END', reply_id: 'reply-1', finished_reason: 'completed',
    } } })
    expect(done.interactions).toEqual([])
    expect(done.activeReplyId).toBeNull()
  })

  it('parses chunked SSE frames and preserves interleaved text + tool blocks', () => {
    const parsed = parseSseFrame(
      'id: evt-1\nevent: TEXT_BLOCK_DELTA\ndata: {"block_id":"b1","delta":"你好"}',
    )
    expect(parsed).toEqual({
      id: 'evt-1',
      event: 'TEXT_BLOCK_DELTA',
      data: { block_id: 'b1', delta: '你好' },
    })

    let state = createInitialChatStreamState()
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: { id: 'e1', event: 'REPLY_START', data: { reply_id: 'r1' } },
    })
    expect(state.a11yAnnouncement).toBe('智能体正在生成回复')

    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e2',
        event: 'TEXT_BLOCK_START',
        data: { reply_id: 'r1', block_id: 'tb1' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e3',
        event: 'TEXT_BLOCK_DELTA',
        data: { reply_id: 'r1', block_id: 'tb1', delta: '你好，' },
      },
    })
    // A11y announcement must NOT fire per delta token
    expect(state.a11yAnnouncement).toBe('智能体正在生成回复')

    // Duplicate event id ignored cleanly
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e3',
        event: 'TEXT_BLOCK_DELTA',
        data: { reply_id: 'r1', block_id: 'tb1', delta: '你好，' },
      },
    })

    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e4',
        event: 'TEXT_BLOCK_END',
        data: { reply_id: 'r1', block_id: 'tb1' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e5',
        event: 'TOOL_CALL_START',
        data: { reply_id: 'r1', tool_call_id: 'tc1', name: 'search_docs' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e6',
        event: 'TOOL_CALL_DELTA',
        data: { reply_id: 'r1', tool_call_id: 'tc1', arguments_delta: '{"q":"rls"}' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e7',
        event: 'TOOL_CALL_END',
        data: { reply_id: 'r1', tool_call_id: 'tc1', output: 'matched 2 docs' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: { id: 'e8', event: 'REPLY_END', data: { reply_id: 'r1' } },
    })

    expect(state.phase).toBe('idle')
    expect(state.a11yAnnouncement).toBe('回复已完成')
    expect(state.messages).toHaveLength(1)
    expect(state.messages[0].blocks).toHaveLength(2)
    expect(state.messages[0].blocks[0]).toEqual({
      type: 'text',
      blockId: 'tb1',
      text: '你好，',
      status: 'done',
    })
    expect(state.messages[0].blocks[1]).toMatchObject({
      type: 'tool_call',
      name: 'search_docs',
      argumentsText: '{"q":"rls"}',
      resultText: 'matched 2 docs',
      status: 'completed',
    })
  })

  it('preserves partial output when ERROR or interrupt occurs', () => {
    let state = createInitialChatStreamState()
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: { id: 'e1', event: 'REPLY_START', data: { reply_id: 'r1' } },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e2',
        event: 'TEXT_BLOCK_DELTA',
        data: { reply_id: 'r1', block_id: 'tb1', delta: '部分答案已生成' },
      },
    })

    const errorState = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      requestId: 'req-err-1',
      envelope: {
        id: 'e3',
        event: 'ERROR',
        data: { message: '模型网关限流' },
      },
    })
    expect(errorState.phase).toBe('error')
    expect(errorState.messages[0].blocks[0]).toMatchObject({
      type: 'text',
      text: '部分答案已生成',
      status: 'failed',
    })
    expect(errorState.messages[0].requestId).toBe('req-err-1')

    const interruptedState = chatStreamReducer(state, {
      type: 'INTERRUPT_COMPLETED',
    })
    expect(interruptedState.phase).toBe('idle')
    expect(interruptedState.messages[0].status).toBe('interrupted')
    expect(interruptedState.messages[0].blocks[0]).toMatchObject({
      type: 'text',
      text: '部分答案已生成',
      status: 'done',
    })
  })
})

describe('streamSessionEvents lifecycle, Last-Event-ID, and terminal codes', () => {
  it('reconnects with Last-Event-ID across dropped streams and completes cleanly', async () => {
    useAuthStore.setState({ accessToken: 'tok-123' })
    const calls: Array<{ url: string; headers: Headers; method: string }> = []
    let attempt = 0

    const mockFetch = vi.fn<typeof fetch>(async (url, init) => {
      attempt += 1
      const headers = new Headers(init?.headers)
      calls.push({ url: String(url), headers, method: init?.method ?? 'GET' })
      if (attempt === 1) {
        return new Response(
          createReadableChunkStream([
            'id: evt-1\nevent: REPLY_START\ndata: {"reply_id":"r1"}\n\n',
            'id: evt-2\nevent: TEXT_BLOCK_DEL',
            'TA\ndata: {"reply_id":"r1","delta":"first"}\n\n',
          ]),
          {
            status: 200,
            headers: {
              'Content-Type': 'text/event-stream',
              'X-Request-ID': 'srv-req-1',
            },
          },
        )
      }
      return new Response(
        createReadableChunkStream([
          'id: evt-3\nevent: REPLY_END\ndata: {"reply_id":"r1"}\n\n',
        ]),
        {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'X-Request-ID': 'srv-req-2',
          },
        },
      )
    })

    const received: string[] = []
    const reconnects: number[] = []
    const onComplete = vi.fn()
    const onError = vi.fn()
    const controller = new AbortController()

    await streamSessionEvents({
      workspaceId: 'ws-1',
      sessionId: 'sess-1',
      signal: controller.signal,
      initialContent: 'hello',
      fetchImpl: mockFetch,
      sleepImpl: async (ms) => {
        reconnects.push(ms)
      },
      onEvent: (env) => {
        received.push(`${env.id}:${env.event}`)
      },
      onError,
      onComplete,
    })

    expect(calls).toHaveLength(2)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].headers.get('X-Workspace-ID')).toBe('ws-1')
    expect(calls[0].headers.get('Authorization')).toBe('Bearer tok-123')
    expect(calls[1].method).toBe('GET')
    expect(calls[1].headers.get('Last-Event-ID')).toBe('evt-2')
    expect(reconnects).toEqual([1000])
    expect(received).toEqual([
      'evt-1:REPLY_START',
      'evt-2:TEXT_BLOCK_DELTA',
      'evt-3:REPLY_END',
    ])
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([401, 403, 404])(
    'stops immediately with zero retries when HTTP %i is returned',
    async (statusCode) => {
      resetAuthExpirationGuard()
      const unauthorizedSpy = vi.fn()
      registerUnauthorizedHandler(unauthorizedSpy)

      const mockFetch = vi.fn<typeof fetch>(async () => {
        return new Response(
          JSON.stringify({ code: `ERR_${statusCode}`, message: 'rejected' }),
          {
            status: statusCode,
            headers: {
              'Content-Type': 'application/json',
              'X-Request-ID': 'req-terminal',
            },
          },
        )
      })
      const onError = vi.fn()
      const onReconnecting = vi.fn()

      await streamSessionEvents({
        workspaceId: 'ws-1',
        sessionId: 'sess-1',
        signal: new AbortController().signal,
        fetchImpl: mockFetch,
        sleepImpl: async () => undefined,
        onEvent: () => undefined,
        onReconnecting,
        onError,
        onComplete: () => undefined,
      })

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(onReconnecting).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledWith({
        status: statusCode,
        code: `ERR_${statusCode}`,
        message: 'rejected',
        requestId: 'req-terminal',
      })
      if (statusCode === 401) {
        expect(unauthorizedSpy).toHaveBeenCalledTimes(1)
      }
      registerUnauthorizedHandler(null)
    },
  )

  it('aborts cleanly without calling onError when AbortController cancels mid-stream', async () => {
    const controller = new AbortController()
    const mockFetch = vi.fn<typeof fetch>(async (_url, init) => {
      controller.abort()
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }
      return new Response('', { status: 200 })
    })
    const onError = vi.fn()

    await streamSessionEvents({
      workspaceId: 'ws-1',
      sessionId: 'sess-1',
      signal: controller.signal,
      fetchImpl: mockFetch,
      sleepImpl: async () => undefined,
      onEvent: () => undefined,
      onError,
      onComplete: () => undefined,
    })

    expect(onError).not.toHaveBeenCalled()
    expect(MAX_RECONNECT_ATTEMPTS).toBe(5)
  })

  it('recovers phase from interrupting to streaming on INTERRUPT_FAILED and only fires onOpen after 200', async () => {
    let state = createInitialChatStreamState()
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: { id: 'e1', event: 'REPLY_START', data: { reply_id: 'r1' } },
    })
    state = chatStreamReducer(state, { type: 'INTERRUPT_REQUESTED' })
    expect(state.phase).toBe('interrupting')
    state = chatStreamReducer(state, { type: 'INTERRUPT_FAILED' })
    expect(state.phase).toBe('streaming')

    const onOpen = vi.fn()
    const onError = vi.fn()
    const mockFetch403 = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({ code: 'AGENTSCOPE_FORBIDDEN', message: 'forbidden' }),
        {
          status: 403,
          headers: { 'Content-Type': 'application/json', 'X-Request-ID': 'req-403' },
        },
      )
    })

    await streamSessionEvents({
      workspaceId: 'ws-1',
      sessionId: 'sess-1',
      signal: new AbortController().signal,
      initialContent: 'preserve me',
      fetchImpl: mockFetch403,
      sleepImpl: async () => undefined,
      onOpen,
      onEvent: () => undefined,
      onError,
      onComplete: () => undefined,
    })

    expect(onOpen).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith({
      status: 403,
      code: 'AGENTSCOPE_FORBIDDEN',
      message: 'forbidden',
      requestId: 'req-403',
    })
  })
})

describe('M2 HITL tool approval SSE normalization and idempotent state machine', () => {
  it('handles TOOL_APPROVAL_REQUIRED, CONFIRMATION_REQUIRED, and prevents regression once resolved', () => {
    let state = createInitialChatStreamState()
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e1',
        event: 'TOOL_APPROVAL_REQUIRED',
        data: {
          reply_id: 'r1',
          approval_id: 'apr-1',
          tool_name: 'bash',
          arguments: { command: 'ls -la' },
          reason: 'Built-in high-risk command execution',
        },
      },
    })
    expect(hasPendingToolApproval(state.messages)).toBe(true)
    expect(state.a11yAnnouncement).toContain('bash')
    expect(state.a11yAnnouncement).toContain('人工审批')

    // Submitting & succeeding converges to approved and updates announcement
    state = chatStreamReducer(state, {
      type: 'APPROVAL_SUBMIT_START',
      approvalId: 'apr-1',
      decision: 'approve',
    })
    state = chatStreamReducer(state, {
      type: 'APPROVAL_SUBMIT_SUCCESS',
      approvalId: 'apr-1',
      approved: true,
      reason: 'verified safe dir listing',
    })
    expect(hasPendingToolApproval(state.messages)).toBe(false)
    expect(state.a11yAnnouncement).toBe('已允许工具 bash 本次执行')

    // Replayed PERMISSION_REQUEST / TOOL_APPROVAL_REQUIRED with new event id must NOT regress terminal state
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e2-replay',
        event: 'PERMISSION_REQUEST',
        data: {
          reply_id: 'r1',
          approval_id: 'apr-1',
          tool_name: 'bash',
          arguments: { command: 'ls -la' },
        },
      },
    })
    const block = state.messages[0].blocks[0]
    expect(block.type).toBe('tool_approval')
    if (block.type === 'tool_approval') {
      expect(block.status).toBe('approved')
      expect(block.decisionReason).toBe('verified safe dir listing')
    }

    // Second approval via CONFIRMATION_REQUIRED + 410 expiration
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e3',
        event: 'CONFIRMATION_REQUIRED',
        data: {
          reply_id: 'r1',
          approval_id: 'apr-2',
          tool_name: 'mcp:shell',
          input: { script: 'echo 1' },
        },
      },
    })
    expect(hasPendingToolApproval(state.messages)).toBe(true)

    state = chatStreamReducer(state, {
      type: 'APPROVAL_SUBMIT_EXPIRED',
      approvalId: 'apr-2',
      requestId: 'req-410',
    })
    expect(hasPendingToolApproval(state.messages)).toBe(false)
    const block2 = state.messages[0].blocks[1]
    expect(block2.type).toBe('tool_approval')
    if (block2.type === 'tool_approval') {
      expect(block2.status).toBe('expired')
      expect(block2.errorRequestId).toBe('req-410')
    }
  })

  it('converges pending approvals from TOOL_APPROVAL_RESOLVED and preserves pending/expired in LOAD_HISTORY', () => {
    let state = createInitialChatStreamState()
    state = chatStreamReducer(state, {
      type: 'LOAD_HISTORY',
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          content: [
            {
              type: 'tool_approval',
              approval_id: 'apr-hist-pending',
              tool_name: 'write_file',
              arguments: { path: 'a.txt' },
              status: 'pending',
              expires_at: '2099-01-01T00:00:00Z',
            },
            {
              type: 'tool_approval',
              approval_id: 'apr-hist-old',
              tool_name: 'bash',
              arguments: { cmd: 'pwd' },
              status: 'pending',
              expires_at: '2020-01-01T00:00:00Z',
            },
          ],
        },
      ],
    })
    expect(hasPendingToolApproval(state.messages)).toBe(true)
    const blocks = state.messages[0].blocks
    expect(blocks[0].type === 'tool_approval' && blocks[0].status).toBe('pending')
    expect(blocks[1].type === 'tool_approval' && blocks[1].status).toBe('expired')

    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e-res',
        event: 'TOOL_APPROVAL_RESOLVED',
        data: {
          approval_id: 'apr-hist-pending',
          approved: false,
          reason: 'Rejected by operator',
        },
      },
    })
    expect(hasPendingToolApproval(state.messages)).toBe(false)
    expect(
      state.messages[0].blocks[0].type === 'tool_approval' &&
        state.messages[0].blocks[0].status,
    ).toBe('denied')

    // Conflict (409) transitions pending approval into terminal conflict state & clears submittingDecision
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 'e-conf',
        event: 'CONFIRMATION_REQUIRED',
        data: {
          reply_id: 'r2',
          approval_id: 'apr-conflict',
          tool_name: 'bash',
          arguments: { cmd: 'rm -rf /tmp/x' },
        },
      },
    })
    state = chatStreamReducer(state, {
      type: 'APPROVAL_SUBMIT_START',
      approvalId: 'apr-conflict',
      decision: 'approve',
    })
    expect(hasPendingToolApproval(state.messages)).toBe(true)

    state = chatStreamReducer(state, {
      type: 'APPROVAL_SUBMIT_CONFLICT',
      approvalId: 'apr-conflict',
      requestId: 'req-409',
    })
    expect(hasPendingToolApproval(state.messages)).toBe(false)
    const conflictMsg = state.messages.find((m) => m.id === 'r2')
    const conflictBlock = conflictMsg?.blocks[0]
    expect(conflictBlock?.type).toBe('tool_approval')
    if (conflictBlock?.type === 'tool_approval') {
      expect(conflictBlock.status).toBe('conflict')
      expect(conflictBlock.submittingDecision).toBeNull()
      expect(conflictBlock.errorRequestId).toBe('req-409')
    }
  })
})
