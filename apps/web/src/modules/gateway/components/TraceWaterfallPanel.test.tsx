import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocale } from '@/lib/i18n'
import type { TraceSpanItem, UsageTraceSummary, UsageTracesResponse } from '@/modules/gateway/api/gateway'
import {
  SpanInspector,
  TraceWaterfallPanel,
  buildSpanTree,
} from '@/modules/gateway/components/TraceWaterfallPanel'

const SAMPLE_SPANS: TraceSpanItem[] = [
  {
    span_id: 'span-tool-1',
    parent_span_id: 'span-chat-1',
    operation: 'execute_tool',
    name: 'Read',
    status: 'ok',
    start_time_ms: 1000 + 300,
    end_time_ms: 1000 + 550,
    duration_ms: 250,
    gateway_request_id: null,
    model: null,
    provider_slug: null,
    prompt_tokens: 0,
    completion_tokens: 0,
    cache_read_tokens: 0,
    ttft_ms: null,
    tps: null,
    redaction_count: 0,
    attributes: {
      tool_name: 'Read',
      tool_call_id: 'call_read_1',
      arguments_preview: '{"path":"README.md","lines":20}',
      result_preview: '# Synapse Gateway',
    },
    turn_summary: null,
  },
  {
    span_id: 'span-orphan',
    parent_span_id: 'missing-parent',
    operation: 'attempt',
    name: 'backup-provider',
    status: 'error',
    start_time_ms: 1000 + 800,
    end_time_ms: 1000 + 950,
    duration_ms: 150,
    gateway_request_id: 'req-chat-1',
    model: 'gpt-4o-mini',
    provider_slug: 'openai',
    prompt_tokens: 0,
    completion_tokens: 0,
    cache_read_tokens: 0,
    ttft_ms: null,
    tps: null,
    redaction_count: 0,
    attributes: {
      http_status: 429,
      error_type: 'rate_limit',
      error_message: 'Rate limit exceeded',
    },
    turn_summary: null,
  },
  {
    span_id: 'span-chat-1',
    parent_span_id: 'span-root',
    operation: 'chat',
    name: 'gpt-4.1',
    status: 'ok',
    start_time_ms: 1000 + 50,
    end_time_ms: 1000 + 750,
    duration_ms: 700,
    gateway_request_id: 'req-chat-1',
    model: 'gpt-4.1',
    provider_slug: 'openai',
    prompt_tokens: 4200,
    completion_tokens: 210,
    cache_read_tokens: 3000,
    ttft_ms: 140,
    tps: 62.5,
    redaction_count: 1,
    attributes: {},
    turn_summary: {
      input_delta: [
        { role: 'user', preview: 'Read README.md', tokens: 12 },
      ],
      output_preview: 'README describes Synapse Gateway.',
      reasoning_preview: 'Calling Read tool first.',
      tool_calls: [
        {
          id: 'call_read_1',
          name: 'Read',
          arguments_preview: '{"path":"README.md"}',
        },
      ],
      finish_reason: 'tool_calls',
      message_count: 4,
      tool_definition_count: 8,
    },
  },
  {
    span_id: 'span-root',
    parent_span_id: null,
    operation: 'invoke_agent',
    name: 'SynapseAgent',
    status: 'ok',
    start_time_ms: 1000,
    end_time_ms: 2000,
    duration_ms: 1000,
    gateway_request_id: null,
    model: null,
    provider_slug: null,
    prompt_tokens: 4200,
    completion_tokens: 210,
    cache_read_tokens: 3000,
    ttft_ms: null,
    tps: null,
    redaction_count: 1,
    attributes: {},
    turn_summary: null,
  },
]

const SAMPLE_TRACE: UsageTraceSummary = {
  trace_id: 'trace-001',
  synthetic: false,
  session_id: 'sess-trace-1',
  agent_name: 'SynapseAgent',
  reply_id: 'reply-99',
  started_at: '2026-12-26T08:00:00Z',
  duration_ms: 1000,
  status: 'error',
  span_count: SAMPLE_SPANS.length,
  llm_calls: 1,
  tool_calls: 1,
  total_tokens: 4410,
  prompt_tokens: 4200,
  completion_tokens: 210,
  cache_read_tokens: 3000,
  models: ['gpt-4.1'],
  tool_names: ['Read'],
  user_preview: 'Read README.md',
  output_preview: 'README describes Synapse Gateway.',
  latest_request_id: 'req-chat-1',
  spans: SAMPLE_SPANS,
}

const SAMPLE_RESPONSE: UsageTracesResponse = {
  period: '7d',
  total_traces: 1,
  total_spans: SAMPLE_SPANS.length,
  total_llm_calls: 1,
  total_tool_calls: 1,
  error_traces: 1,
  avg_duration_ms: 1000,
  traces: [SAMPLE_TRACE],
}

function findButtonByText(node: unknown, text: string): ReactElement<{ onClick?: () => void }> | null {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByText(child, text)
      if (found) return found
    }
    return null
  }
  const el = node as ReactElement<{ children?: unknown; onClick?: () => void }>
  if (typeof el.props?.onClick === 'function') {
    const raw = JSON.stringify(el.props.children)
    if (raw && raw.includes(text)) {
      return el
    }
  }
  if (el.props?.children) {
    return findButtonByText(el.props.children, text)
  }
  return null
}

describe('TraceWaterfallPanel', () => {
  afterEach(() => {
    setLocale('zh-CN')
  })

  it('builds hierarchical span tree placing invoke_agent -> chat -> execute_tool and orphans at root', () => {
    const tree = buildSpanTree(SAMPLE_SPANS)
    expect(tree.map((n) => [n.span.span_id, n.depth])).toEqual([
      ['span-root', 0],
      ['span-chat-1', 1],
      ['span-tool-1', 2],
      ['span-orphan', 0],
    ])

    setLocale('zh-CN')
    const html = renderToStaticMarkup(
      <TraceWaterfallPanel
        data={SAMPLE_RESPONSE}
        search=""
        onSearchChange={vi.fn()}
        statusFilter="all"
        onStatusFilterChange={vi.fn()}
      />
    )

    const rootPos = html.indexOf('data-span-id="span-root" data-depth="0"')
    const chatPos = html.indexOf('data-span-id="span-chat-1" data-depth="1"')
    const toolPos = html.indexOf('data-span-id="span-tool-1" data-depth="2"')
    const orphanPos = html.indexOf('data-span-id="span-orphan" data-depth="0"')

    expect(rootPos).toBeGreaterThan(-1)
    expect(chatPos).toBeGreaterThan(rootPos)
    expect(toolPos).toBeGreaterThan(chatPos)
    expect(orphanPos).toBeGreaterThan(toolPos)

    // KPI strip rendered
    expect(html).toContain('总链路数')
    expect(html).toContain('总 Span 数')
    expect(html).toContain('LLM 调用次')
    expect(html).toContain('工具调用次')
    expect(html).toContain('异常链路')
    expect(html).toContain('平均耗时')
    // Default selected span is root invoke_agent
    expect(html).toContain('reply-99')
  })

  it('shows tool arguments and result preview when execute_tool span is selected', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(
      <TraceWaterfallPanel
        data={SAMPLE_RESPONSE}
        search=""
        onSearchChange={vi.fn()}
        statusFilter="all"
        onStatusFilterChange={vi.fn()}
        selectedSpanId="span-tool-1"
      />
    )

    expect(html).toContain('data-testid="span-inspector"')
    expect(html).toContain('call_read_1')
    expect(html).toContain('&quot;path&quot;: &quot;README.md&quot;')
    expect(html).toContain('&quot;lines&quot;: 20')
    expect(html).toContain('# Synapse Gateway')
  })

  it('shows chat output preview and triggers onInspectInContext callback when button is clicked', () => {
    setLocale('zh-CN')
    const onInspectInContext = vi.fn()
    const html = renderToStaticMarkup(
      <TraceWaterfallPanel
        data={SAMPLE_RESPONSE}
        search=""
        onSearchChange={vi.fn()}
        statusFilter="all"
        onStatusFilterChange={vi.fn()}
        selectedSpanId="span-chat-1"
        onInspectInContext={onInspectInContext}
      />
    )

    expect(html).toContain('README describes Synapse Gateway.')
    expect(html).toContain('Read README.md')
    expect(html).toContain('Calling Read tool first.')
    expect(html).toContain('在上下文中查看')
    expect(html).toContain('TTFT 140ms')
    expect(html).toContain('62.5 tok/s')

    const chatSpan = SAMPLE_SPANS.find((s) => s.span_id === 'span-chat-1')!
    const inspectorTree = SpanInspector({
      span: chatSpan,
      trace: SAMPLE_TRACE,
      locale: 'zh',
      onInspectInContext,
    })
    const btn = findButtonByText(inspectorTree, '在上下文中查看')
    expect(btn).not.toBeNull()
    btn!.props.onClick?.()
    expect(onInspectInContext).toHaveBeenCalledWith('sess-trace-1', 'SynapseAgent', 'req-chat-1')
  })

  it('shows attempt error details when attempt span is selected', () => {
    setLocale('en')
    const html = renderToStaticMarkup(
      <TraceWaterfallPanel
        data={SAMPLE_RESPONSE}
        search=""
        onSearchChange={vi.fn()}
        statusFilter="all"
        onStatusFilterChange={vi.fn()}
        selectedSpanId="span-orphan"
      />
    )

    expect(html).toContain('HTTP 429')
    expect(html).toContain('rate_limit')
    expect(html).toContain('Rate limit exceeded')
  })
})
