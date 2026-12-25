import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspacePublic } from '@/api/generated'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AgentListResponse, AgentPublic } from '../api/agents'
import type {
  SessionListResponse,
  SessionMessagesResponse,
  SessionPublic,
} from '../api/sessions'
import { ChatComposer } from '../chat/chat-composer'
import { ChatPage } from '../chat/chat-page'
import { EmptyMessage } from '../chat/empty-message'
import {
  formatMessageTimestamp,
  formatNumber,
  formatTime,
  groupSessionsByDate,
  parseIsoTimestampMs,
} from '../chat/format-utils'
import { DEFAULT_MEDIA_SETTINGS } from '../chat/media'
import { ChatMessageBubble } from '../chat/message-bubble'
import {
  chatStreamReducer,
  createInitialChatStreamState,
  type ChatTimelineMessage,
} from '../chat/stream-reducer'
import { groupChatBlocks, renderToolGroup } from '../chat/tool-renderers'

const mockChatState = vi.hoisted(() => ({
  workspace: {
    id: 'ws-1',
    tenant_id: 'tenant-1',
    slug: 'demo',
    name: '默认空间',
    status: 'active',
    is_default: true,
    my_role: 'owner',
  } as WorkspacePublic,
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    search: _search,
    children,
    ...rest
  }: {
    to: string
    params?: Record<string, string>
    search?: unknown
    children?: ReactNode
    [key: string]: unknown
  }) => {
    void _search
    const href = Object.entries(params ?? {}).reduce(
      (acc, [key, value]) => acc.replace(`$${key}`, value),
      to,
    )
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    )
  },
  useNavigate: () => vi.fn(),
  useBlocker: () => undefined,
}))

vi.mock('@/modules/platform/workspaces/workspace-guard', () => ({
  useActiveWorkspace: () => mockChatState.workspace,
}))

vi.mock('@/stores/auth-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/auth-store')>()
  const useAuthStore = Object.assign(
    <T,>(
      selector?: (
        state: ReturnType<typeof actual.useAuthStore.getState>,
      ) => T,
    ) => {
      const state = actual.useAuthStore.getState()
      return selector ? selector(state) : state
    },
    actual.useAuthStore,
  )
  return { ...actual, useAuthStore }
})

vi.mock('@/stores/context-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/context-store')>()
  const useContextStore = Object.assign(
    <T,>(
      selector?: (
        state: ReturnType<typeof actual.useContextStore.getState>,
      ) => T,
    ) => {
      const state = actual.useContextStore.getState()
      return selector ? selector(state) : state
    },
    actual.useContextStore,
  )
  return { ...actual, useContextStore }
})

describe('AgentScope Demo adapted chat stream & components', () => {
  it('handles thinking blocks, token usage, non-knowledge hints, and reply timestamps across SSE and history', () => {
    let state = createInitialChatStreamState()
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't1',
        event: 'REPLY_START',
        data: { reply_id: 'r-think', created_at: '2026-12-22T00:00:00Z' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't2',
        event: 'THINKING_BLOCK_START',
        data: { reply_id: 'r-think', block_id: 'th-1' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't3',
        event: 'THINKING_BLOCK_DELTA',
        data: { reply_id: 'r-think', block_id: 'th-1', delta: '先检查配置，' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't4',
        event: 'THINKING_BLOCK_DELTA',
        data: { reply_id: 'r-think', block_id: 'th-1', delta: '再输出结论。' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't5',
        event: 'THINKING_BLOCK_END',
        data: { reply_id: 'r-think', block_id: 'th-1' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't6',
        event: 'HINT_BLOCK',
        data: {
          reply_id: 'r-think',
          block_id: 'h-1',
          source: JSON.stringify({ label: 'schedule', sublabel: 'daily' }),
          hint: '由定时任务触发',
        },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't7',
        event: 'TEXT_BLOCK_DELTA',
        data: { reply_id: 'r-think', block_id: 'txt-1', delta: '## 结果\n\n- 正常' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't8',
        event: 'MODEL_CALL_END',
        data: { reply_id: 'r-think', input_tokens: 1200, output_tokens: 340 },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't9',
        event: 'REPLY_END',
        data: { reply_id: 'r-think', created_at: '2026-12-22T00:00:05Z' },
      },
    })

    const msg = state.messages[0]
    expect(msg.status).toBe('completed')
    expect(msg.usage).toEqual({ inputTokens: 1200, outputTokens: 340 })
    expect(msg.finishedAt).toBe('2026-12-22T00:00:05Z')
    expect(msg.blocks).toEqual([
      {
        type: 'thinking',
        blockId: 'th-1',
        thinking: '先检查配置，再输出结论。',
        status: 'done',
      },
      {
        type: 'hint',
        blockId: 'h-1',
        source: JSON.stringify({ label: 'schedule', sublabel: 'daily' }),
        text: '由定时任务触发',
      },
      {
        type: 'text',
        blockId: 'txt-1',
        text: '## 结果\n\n- 正常',
        status: 'done',
      },
    ])

    const history = chatStreamReducer(createInitialChatStreamState(), {
      type: 'LOAD_HISTORY',
      messages: [
        {
          id: 'h-msg',
          role: 'assistant',
          created_at: '2026-12-22T00:00:00Z',
          content: [
            { type: 'thinking', id: 'th-1', thinking: '历史思考内容' },
            { type: 'text', text: '历史回复' },
          ],
          metadata: {
            finished_at: '2026-12-22T00:00:04Z',
            usage: { input_tokens: 500, output_tokens: 120 },
          },
        },
      ],
    })
    expect(history.messages[0].blocks[0]).toMatchObject({
      type: 'thinking',
      thinking: '历史思考内容',
      status: 'done',
    })
    expect(history.messages[0].usage).toEqual({
      inputTokens: 500,
      outputTokens: 120,
    })
  })

  it('groups consecutive same-name tool calls and renders specialized renderers', () => {
    const grouped = groupChatBlocks([
      {
        type: 'tool_call',
        blockId: 'r1',
        toolCallId: 'r1',
        name: 'Read',
        argumentsText: '{"file_path":"src/a.ts"}',
        resultText: 'line1\nline2',
        status: 'completed',
        resultState: 'success',
      },
      {
        type: 'tool_call',
        blockId: 'r2',
        toolCallId: 'r2',
        name: 'Read',
        argumentsText: '{"file_path":"src/b.ts"}',
        resultText: 'line1',
        status: 'completed',
        resultState: 'success',
      },
      {
        type: 'tool_call',
        blockId: 'b1',
        toolCallId: 'b1',
        name: 'Bash',
        argumentsText: '{"command":"ls -la"}',
        resultText: 'total 4',
        status: 'completed',
        resultState: 'success',
      },
    ])

    expect(grouped).toHaveLength(2)
    expect(grouped[0].type).toBe('tool_call_group')
    if (grouped[0].type === 'tool_call_group') {
      expect(grouped[0].calls).toHaveLength(2)
      const readHtml = renderToStaticMarkup(
        <>{renderToolGroup(grouped[0].toolName, grouped[0].calls)}</>,
      )
      expect(readHtml).toContain('读取')
      expect(readHtml).toContain('2 个文件')
    }
    if (grouped[1].type === 'tool_call_group') {
      const bashHtml = renderToStaticMarkup(
        <>{renderToolGroup(grouped[1].toolName, grouped[1].calls)}</>,
      )
      expect(bashHtml).toContain('Bash')
      expect(bashHtml).toContain('ls -la')
    }
  })

  it('renders ChatMessageBubble with markdown, thinking, usage badge, EmptyMessage, and ChatComposer', () => {
    expect(formatNumber(1250)).toBe('1.25k')
    expect(formatTime(125)).toBe('2m5s')
    expect(parseIsoTimestampMs('2026-12-22T02:27:19')).toBe(
      Date.parse('2026-12-22T02:27:19Z'),
    )

    const message: ChatTimelineMessage = {
      id: 'm1',
      role: 'assistant',
      createdAt: '2026-12-22T00:00:00Z',
      finishedAt: '2026-12-22T00:00:08Z',
      usage: { inputTokens: 1200, outputTokens: 340 },
      status: 'completed',
      blocks: [
        {
          type: 'thinking',
          blockId: 'th-1',
          thinking: '分步分析',
          status: 'done',
        },
        {
          type: 'text',
          blockId: 'txt-1',
          text: '**粗体回答**\n\n```ts\nconst x = 1\n```',
          status: 'done',
        },
      ],
    }

    const bubbleHtml = renderToStaticMarkup(
      <ChatMessageBubble
        message={message}
        workspaceId='ws-1'
        sessionId='s-1'
        readOnlyReason={null}
      />,
    )
    expect(bubbleHtml).toContain('思考过程')
    expect(bubbleHtml).toContain('<strong>粗体回答</strong>')
    expect(bubbleHtml).toContain('复制代码')
    expect(bubbleHtml).toContain('8s')
    expect(bubbleHtml).toContain('1.20k')

    const emptyHtml = renderToStaticMarkup(<EmptyMessage />)
    expect(emptyHtml).toContain('暂无消息')

    const composerHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ChatComposer
          value='hello'
          onChange={() => undefined}
          onSend={() => undefined}
          onInterrupt={() => undefined}
          canSend={true}
          isStreaming={false}
          isInterrupting={false}
          attachments={[
            {
              name: 'diagram.png',
              media_type: 'image/png',
              data: 'AA==',
            },
          ]}
          onAddImages={() => undefined}
          onRemoveImage={() => undefined}
          onAddAudio={() => undefined}
          readingImages={false}
          transcribing={false}
          mediaBusy={false}
          mediaError=''
          mediaSettings={DEFAULT_MEDIA_SETTINGS}
          onMediaSettingsChange={() => undefined}
        />
      </TooltipProvider>,
    )
    expect(composerHtml).toContain('diagram.png')
    expect(composerHtml).toContain('aria-label="上传图片/附件"')
    expect(composerHtml).toContain('aria-label="语音转文字 (ASR)"')
    expect(composerHtml).toContain('aria-label="音频模型设置"')
    expect(composerHtml).toContain('aria-label="发送"')
  })
})

function makeAgent(overrides: Partial<AgentPublic> = {}): AgentPublic {
  return {
    id: 'agent-1',
    tenant_id: 'tenant-1',
    workspace_id: 'ws-1',
    owner_user_id: 'user-1',
    owner_display_name: 'Raykie',
    scope: 'workspace',
    name: '架构助手',
    description: '解析复杂系统架构',
    system_prompt: '',
    default_credential_id: null,
    default_credential_available: true,
    default_model: 'claude-3-5-sonnet',
    status: 'active',
    version: 1,
    can_edit: true,
    can_delete: true,
    created_at: '2026-12-23T00:00:00Z',
    updated_at: '2026-12-23T00:00:00Z',
    ...overrides,
  }
}

function makeSession(overrides: Partial<SessionPublic> = {}): SessionPublic {
  return {
    id: 'sess-1',
    tenant_id: 'tenant-1',
    workspace_id: 'ws-1',
    owner_user_id: 'user-1',
    scope: 'personal',
    name: 'Q4 网关延迟根因排查',
    agent_id: 'agent-1',
    agent_name: '架构助手',
    agent_scope: 'workspace',
    agent_available: true,
    credential_id: null,
    credential_available: true,
    model: 'claude-3-5-sonnet',
    status: 'active',
    runtime_status: 'idle',
    version: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  }
}

function buildChatPageTree(params: {
  permissions: string[]
  sessionId?: string
  agents?: AgentPublic[]
  sessions?: SessionPublic[]
  messages?: SessionMessagesResponse['items']
}): ReactNode {
  useAuthStore.setState({
    accessToken: 'mock-token',
    tenantId: 'tenant-1',
    user: {
      id: 'user-1',
      email: 'raykie@example.com',
      full_name: 'Raykie',
      is_active: true,
      is_superuser: false,
    },
  })
  useContextStore.setState({
    workspaceId: 'ws-1',
    permissions: params.permissions,
  })

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
      },
    },
  })

  const sessionList = params.sessions ?? [makeSession()]
  queryClient.setQueryData<AgentListResponse>(
    synapseQueryKey('user-1', 'tenant-1', 'ws-1', 'agentscope', 'agents'),
    { items: params.agents ?? [makeAgent()] },
  )
  queryClient.setQueryData(
    synapseQueryKey('user-1', 'tenant-1', 'ws-1', 'agentscope', 'credentials'),
    { items: [] },
  )
  queryClient.setQueryData<SessionListResponse>(
    synapseQueryKey('user-1', 'tenant-1', 'ws-1', 'agentscope', 'sessions', {
      page: 1,
      pageSize: 50,
    }),
    { items: sessionList, total: sessionList.length, page: 1, page_size: 50 },
  )

  if (params.sessionId) {
    const active = sessionList.find((s) => s.id === params.sessionId)
    if (active) {
      queryClient.setQueryData<SessionPublic>(
        synapseQueryKey(
          'user-1',
          'tenant-1',
          'ws-1',
          'agentscope',
          'session',
          params.sessionId,
        ),
        active,
      )
    }
    queryClient.setQueryData<SessionMessagesResponse>(
      synapseQueryKey(
        'user-1',
        'tenant-1',
        'ws-1',
        'agentscope',
        'session-messages',
        params.sessionId,
      ),
      { session_id: params.sessionId, items: params.messages ?? [] },
    )
    queryClient.setQueryData(
      synapseQueryKey(
        'user-1',
        'tenant-1',
        'ws-1',
        'agentscope',
        'queue',
        params.sessionId,
      ),
      { items: [] },
    )
  }

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ChatPage workspaceId='ws-1' sessionId={params.sessionId} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

function renderChatPage(params: {
  permissions: string[]
  sessionId?: string
  agents?: AgentPublic[]
  sessions?: SessionPublic[]
  messages?: SessionMessagesResponse['items']
}): string {
  return renderToStaticMarkup(buildChatPageTree(params))
}

describe('ChatPage layout helpers and SSR shell', () => {
  afterEach(() => {
    useAuthStore.setState({ accessToken: null, tenantId: null, user: null })
    useContextStore.setState({ workspaceId: null, permissions: [] })
  })

  it('groups sessions into today, last 7 days, last 30 days, and earlier', () => {
    const now = new Date(2026, 11, 24, 15, 0, 0).getTime()
    const groups = groupSessionsByDate(
      [
        { id: 's-today', updated_at: new Date(2026, 11, 24, 9, 0, 0).toISOString() },
        { id: 's-7d', updated_at: new Date(2026, 11, 21, 9, 0, 0).toISOString() },
        { id: 's-30d', updated_at: new Date(2026, 11, 5, 9, 0, 0).toISOString() },
        { id: 's-old', updated_at: new Date(2026, 9, 1, 9, 0, 0).toISOString() },
      ],
      now,
    )
    expect(groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)])).toEqual([
      ['today', '今天', ['s-today']],
      ['last7Days', '近 7 天', ['s-7d']],
      ['last30Days', '近 30 天', ['s-30d']],
      ['earlier', '更早', ['s-old']],
    ])

    expect(formatMessageTimestamp(null, now)).toBeNull()
    expect(formatMessageTimestamp(new Date(now - 20_000).toISOString(), now)).toBe('刚刚')
    expect(formatMessageTimestamp(new Date(now - 10 * 60_000).toISOString(), now)).toBe('10 分钟前')
    expect(formatMessageTimestamp(new Date(2026, 11, 24, 9, 5, 0).toISOString(), now)).toBe('09:05')
  })

  it('renders grouped sidebar, header chips, assistant avatar, and dynamic composer placeholder', () => {
    const nowIso = new Date().toISOString()
    const weekAgoIso = new Date(Date.now() - 3 * 24 * 3600_000).toISOString()
    const html = renderChatPage({
      permissions: ['agent:read', 'agent:execute', 'agent:configure'],
      sessionId: 'sess-1',
      sessions: [
        makeSession({ id: 'sess-1', name: 'Q4 网关延迟根因排查', updated_at: nowIso }),
        makeSession({ id: 'sess-2', name: 'API 鉴权故障排查', updated_at: weekAgoIso }),
      ],
      messages: [
        {
          id: 'u-1',
          role: 'user',
          created_at: nowIso,
          content: [{ type: 'text', text: '请分析网关延迟突增原因' }],
        },
        {
          id: 'a-1',
          role: 'assistant',
          created_at: nowIso,
          content: [{ type: 'text', text: '排查结论：Redis 连接池耗尽。' }],
        },
      ],
    })

    expect(html).toContain('新对话')
    expect(html).toContain('今天')
    expect(html).toContain('近 7 天')
    expect(html).toContain('Q4 网关延迟根因排查')
    expect(html).toContain('架构助手 · 空间共享')
    expect(html).not.toContain('网关路由')
    expect(html).not.toContain('claude-3-5-sonnet')
    expect(html).not.toContain('模型路由')
    expect(html).toContain('就绪')
    expect(html).toContain('配置')
    expect(html).toContain('placeholder="向架构助手发送消息…"')
    expect(html).toContain('alt="架构助手头像"')
    expect(html).toContain('排查结论：Redis 连接池耗尽。')
  })

  it('routes the header 配置 button and agent chip to the agent configuration page', () => {
    const html = renderChatPage({
      permissions: ['agent:read', 'agent:execute', 'agent:configure'],
      sessionId: 'sess-1',
    })
    const header = /<header\b[^>]*>([\s\S]*?)<\/header>/.exec(html)![1]

    const configLink = /<a href="([^"]+)"[^>]*aria-label="前往配置"[^>]*>([\s\S]*?)<\/a>/.exec(
      header,
    )
    expect(configLink).not.toBeNull()
    expect(configLink![1]).toBe('/w/ws-1/agent-library/agent-1')
    expect(configLink![2]).toContain('配置')

    const chipLink =
      /<a href="([^"]+)"[^>]*aria-label="当前智能体：架构助手，状态：就绪，前往配置"/.exec(
        header,
      )
    expect(chipLink).not.toBeNull()
    expect(chipLink![1]).toBe('/w/ws-1/agent-library/agent-1')

    expect(header).not.toContain('点击打开配置')
    expect(header).not.toContain('<button type="button" aria-label="当前智能体')
  })

  it('keeps config links available with read-only permission and does not render a config drawer', () => {
    const html = renderChatPage({
      permissions: ['agent:read'],
      sessionId: 'sess-1',
    })
    const header = /<header\b[^>]*>([\s\S]*?)<\/header>/.exec(html)![1]
    expect(header).toContain('href="/w/ws-1/agent-library/agent-1"')
    expect(html).not.toContain('对话配置')
    expect(html).not.toContain('配置当前对话的智能体')
    expect(html).not.toContain('模型与路由')
    expect(html).not.toContain('知识库检索')
    expect(html).not.toContain('会话工具与观测')
    expect(html).not.toContain('打开配置')
  })

  it('falls back to the agent list when no agent can be resolved', () => {
    const html = renderChatPage({
      permissions: ['agent:read', 'agent:execute', 'agent:configure'],
      agents: [],
    })
    const header = /<header\b[^>]*>([\s\S]*?)<\/header>/.exec(html)![1]
    const configLink = /<a href="([^"]+)"[^>]*aria-label="前往配置"/.exec(header)
    expect(configLink).not.toBeNull()
    expect(configLink![1]).toBe('/w/ws-1/agent-library')

    expect(html).toContain('请先选择智能体后再发送消息。')
    expect(html).toContain('前往配置')
    expect(html).not.toContain('打开配置')
    const banner = /<a href="([^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*前往配置<\/span><\/a>/.exec(
      html.slice(html.indexOf('</header>')),
    )
    expect(banner).not.toBeNull()
    expect(banner![1]).toBe('/w/ws-1/agent-library')
  })

  it('links the missing-model hint to the current agent configuration and never prints model text', () => {
    const html = renderChatPage({
      permissions: ['agent:read', 'agent:execute', 'agent:configure'],
      agents: [makeAgent({ default_model: null })],
    })
    const body = html.slice(html.indexOf('</header>'))
    const banner = /<a href="([^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*前往配置<\/span><\/a>/.exec(body)
    expect(banner).not.toBeNull()
    expect(banner![1]).toBe('/w/ws-1/agent-library/agent-1')
    expect(html).not.toContain('未选模型')
    expect(html).not.toContain('请先选择模型路由或凭据')
  })

  it('keeps the left session drawer wiring without any right-side config drawer', () => {
    const html = renderChatPage({
      permissions: ['agent:read', 'agent:execute', 'agent:configure'],
      sessionId: 'sess-1',
    })
    expect(html).toContain('aria-label="打开会话列表"')
    expect(html).toContain('lg:hidden')
    const drawerButton = /<button\b[^>]*aria-label="打开会话列表"[^>]*>/.exec(html)
    expect(drawerButton?.[0]).toContain('aria-controls=')
    expect(html).not.toContain('对话配置')
  })

  it('shows read-only banner without execute permission and blocks without agent:read', () => {
    const readOnlyHtml = renderChatPage({
      permissions: ['agent:read'],
      sessionId: 'sess-1',
    })
    expect(readOnlyHtml).toContain('个人会话（只读）')
    expect(readOnlyHtml).not.toContain('placeholder="向架构助手发送消息…"')

    const noPermHtml = renderChatPage({ permissions: [] })
    expect(noPermHtml).toContain('agent:read')
    expect(noPermHtml).not.toContain('新对话')
  })

  it('renders a labeled narrow-screen session drawer button distinct from PanelLeft', () => {
    const html = renderChatPage({
      permissions: ['agent:read', 'agent:execute', 'agent:configure'],
      sessionId: 'sess-1',
    })

    const buttonMatch = html.match(
      /<button\b[^>]*aria-label="打开会话列表"[^>]*>[\s\S]*?<\/button>/,
    )
    expect(buttonMatch).not.toBeNull()
    const triggerHtml = buttonMatch![0]

    expect(triggerHtml).toContain('type="button"')
    expect(triggerHtml).toContain('aria-label="打开会话列表"')
    expect(triggerHtml).toContain('aria-expanded="false"')
    const controlsMatch = triggerHtml.match(/aria-controls="([^"]+)"/)
    expect(controlsMatch?.[1]).toBeTruthy()
    expect(triggerHtml).toContain('<span>会话</span>')
    expect(triggerHtml).toContain('lg:hidden')
    expect(triggerHtml).toContain('h-8')
    expect(triggerHtml).toContain('shrink-0')
    expect(triggerHtml).toContain('border')
    expect(triggerHtml).toContain('lucide-messages-square')
    expect(triggerHtml).not.toContain('lucide-panel-left')
    expect(html).not.toContain('lucide-panel-left')

    const asideFullMatch = html.match(/<aside\b[^>]*>[\s\S]*?<\/aside>/)
    expect(asideFullMatch).not.toBeNull()
    const asideHtml = asideFullMatch![0]
    expect(asideHtml).toContain('hidden')
    expect(asideHtml).toContain('lg:flex')
    expect(asideHtml).toContain('border-t')
    expect(asideHtml.indexOf('Q4 网关延迟根因排查')).toBeGreaterThan(-1)
    expect(asideHtml.indexOf('新对话')).toBeGreaterThan(
      asideHtml.indexOf('Q4 网关延迟根因排查'),
    )
  })
})

const isBrowser =
  typeof window !== 'undefined' && typeof document !== 'undefined'

describe.runIf(isBrowser)('ChatPage session drawer browser interaction', () => {
  afterEach(async () => {
    useAuthStore.setState({ accessToken: null, tenantId: null, user: null })
    useContextStore.setState({ workspaceId: null, permissions: [] })
    const { cleanup } = await import('vitest-browser-react')
    await cleanup()
  })

  it('opens and closes the session drawer via the labeled 会话 button', async () => {
    const { render } = await import('vitest-browser-react')
    const screen = await render(
      buildChatPageTree({
        permissions: ['agent:read', 'agent:execute', 'agent:configure'],
        sessionId: 'sess-1',
      }),
    )

    expect(document.body.textContent).not.toContain('对话配置')
    expect(screen.getByRole('link', { name: '前往配置', exact: true }).element().getAttribute('href')).toBe(
      '/w/ws-1/agent-library/agent-1',
    )

    const trigger = screen.getByRole('button', { name: '打开会话列表' })
    await expect.element(trigger).toHaveTextContent('会话')
    await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')

    const triggerEl = trigger.element()
    const controlsId = triggerEl.getAttribute('aria-controls')
    expect(controlsId).toBeTruthy()
    expect(triggerEl.querySelector('.lucide-messages-square')).not.toBeNull()
    expect(triggerEl.querySelector('.lucide-panel-left')).toBeNull()

    await trigger.click()
    await expect
      .poll(() => document.getElementById(controlsId!)?.getAttribute('data-state'))
      .toBe('open')
    // Radix Dialog marks the background tree aria-hidden while modal Sheet is open
    expect(triggerEl.getAttribute('aria-expanded')).toBe('true')

    const drawerEl = document.getElementById(controlsId!)
    expect(drawerEl).not.toBeNull()
    expect(drawerEl?.getAttribute('role')).toBe('dialog')
    expect(drawerEl?.textContent).toContain('个人会话列表')
    expect(drawerEl?.textContent).toContain('新对话')
    expect(drawerEl?.textContent).toContain('Q4 网关延迟根因排查')

    const drawerButtons = [...drawerEl!.querySelectorAll('button')]
    const sessionItemBtn = drawerButtons.find((btn) =>
      btn.textContent?.includes('Q4 网关延迟根因排查'),
    )
    const newChatBtn = drawerButtons.find(
      (btn) => btn.textContent?.trim() === '新对话',
    )
    expect(sessionItemBtn).toBeTruthy()
    expect(newChatBtn).toBeTruthy()
    expect(newChatBtn!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      sessionItemBtn!.getBoundingClientRect().bottom,
    )

    const closeBtn = screen.getByRole('button', { name: 'Close' })
    await closeBtn.click()
    await expect
      .poll(() => document.getElementById(controlsId!))
      .toBeNull()
    await expect.element(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(document.body.textContent).not.toContain('对话配置')

    await screen.unmount()
  })
})
