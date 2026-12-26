import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLocale } from '@/lib/i18n'
import type { ContextSession, PromptBreakdown } from '@/modules/gateway/api/gateway'
import { ContextMapCard } from '@/modules/gateway/components/ContextMapCard'

function buildBreakdownWith16Tools(): PromptBreakdown {
  const toolItems = Array.from({ length: 16 }, (_, idx) => ({
    name: `tool_${idx + 1}`,
    tokens: 500 + (16 - idx) * 20,
    n: 1,
    preview: `{"type":"function","name":"tool_${idx + 1}"}`,
  }))
  const toolsTotal = toolItems.reduce((sum, item) => sum + item.tokens, 0)

  return {
    tokens: toolsTotal + 420,
    window: 1_000_000,
    turns: 3,
    parts: [
      {
        kind: 'tools',
        tokens: toolsTotal,
        items: toolItems,
      },
      {
        kind: 'chat',
        tokens: 420,
        items: [
          {
            name: 'user: hello world',
            role: 'user',
            tokens: 420,
            n: 1,
            preview: 'Explain the gateway trace waterfall.',
          },
        ],
      },
    ],
  }
}

function makeSession(overrides: Partial<ContextSession> = {}): ContextSession {
  const breakdown = buildBreakdownWith16Tools()
  return {
    session_id: 'sess-obs-1',
    agent_name: 'SynapseAgent',
    api_key_name: 'dev-key',
    latest_request_id: 'req-3',
    latest_model: 'gpt-4.1',
    latest_provider_slug: 'openai',
    request_count: 3,
    latest_prompt_tokens: 9000,
    peak_prompt_tokens: 9000,
    context_window: 1_000_000,
    fill_ratio: 0.009,
    peak_fill_ratio: 0.009,
    health: 'healthy',
    headroom_turns: 999,
    cache_hit_rate: 0.87,
    total_cache_read: 14000,
    total_prompt_tokens: 24000,
    last_active_at: '2026-12-26T08:00:00Z',
    latest_breakdown: breakdown,
    series: [
      {
        request_id: 'req-1',
        trace_id: 'trace-abc-1',
        created_at: '2026-12-26T07:55:00Z',
        prompt_tokens: 7000,
        completion_tokens: 180,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        context_window: 1_000_000,
        fill_ratio: 0.007,
        health: 'healthy',
        model: 'gpt-4.1',
        provider_slug: 'openai',
        status: 'succeeded',
        latency_ms: 420,
        prompt_breakdown: breakdown,
      },
      {
        request_id: 'req-2',
        trace_id: 'trace-abc-2',
        created_at: '2026-12-26T07:58:00Z',
        prompt_tokens: 8000,
        completion_tokens: 240,
        cache_read_tokens: 6000,
        cache_write_tokens: 0,
        context_window: 1_000_000,
        fill_ratio: 0.008,
        health: 'healthy',
        model: 'gpt-4.1',
        provider_slug: 'openai',
        status: 'succeeded',
        latency_ms: 510,
        prompt_breakdown: breakdown,
      },
      {
        request_id: 'req-3',
        trace_id: 'trace-abc-3',
        created_at: '2026-12-26T08:00:00Z',
        prompt_tokens: 9000,
        completion_tokens: 320,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        context_window: 1_000_000,
        fill_ratio: 0.009,
        health: 'healthy',
        model: 'gpt-4.1',
        provider_slug: 'openai',
        status: 'succeeded',
        latency_ms: 680,
        ttft_ms: 190,
        tps: 45.2,
        redaction_count: 2,
        attempt_count: 2,
        prompt_breakdown: breakdown,
        turn_summary: {
          input_delta: [
            {
              role: 'user',
              name: 'alice',
              preview: 'Please read config.yaml',
              tokens: 18,
            },
            {
              role: 'tool',
              name: 'Read',
              tool_call_id: 'call_123',
              preview: 'port: 8000',
              tokens: 12,
            },
          ],
          output_preview: 'The gateway runs on port 8000.',
          reasoning_preview: 'Checked the read result for port.',
          tool_calls: [
            {
              id: 'call_456',
              name: 'Grep',
              arguments_preview: '{"pattern":"port","path":"config.yaml"}',
            },
          ],
          finish_reason: 'tool_calls',
          message_count: 6,
          tool_definition_count: 16,
        },
      },
    ],
    ...overrides,
  }
}

function extractDotCy(html: string, requestId: string): number {
  const re = new RegExp(`data-testid="sparkline-dot-${requestId}"[^>]*cy="([^"]+)"`)
  const match = html.match(re)
  if (!match) {
    throw new Error(`Could not find sparkline dot for ${requestId}`)
  }
  return Number(match[1])
}

describe('ContextMapCard', () => {
  afterEach(() => {
    setLocale('zh-CN')
  })

  it('scales sparkline Y-axis dynamically for 7k-9k series inside a 1M window and hides ceiling line', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(<ContextMapCard session={makeSession()} />)

    const y1 = extractDotCy(html, 'req-1')
    const y2 = extractDotCy(html, 'req-2')
    const y3 = extractDotCy(html, 'req-3')

    expect(y1).toBeGreaterThan(y2)
    expect(y2).toBeGreaterThan(y3)
    expect(y1 - y3).toBeGreaterThan(25)
    expect(html).not.toContain('data-testid="sparkline-ceiling-line"')
    expect(html).toContain('9.30k')
    expect(html).toContain('6.70k')
  })

  it('centers constant sparkline series at mid-height and shows ceiling line when >= 60% full', () => {
    setLocale('zh-CN')
    const constantSession = makeSession({
      series: makeSession().series.slice(0, 2).map((p) => ({ ...p, prompt_tokens: 8000 })),
    })
    const constantHtml = renderToStaticMarkup(<ContextMapCard session={constantSession} />)
    expect(extractDotCy(constantHtml, 'req-1')).toBeCloseTo(32, 1)
    expect(extractDotCy(constantHtml, 'req-2')).toBeCloseTo(32, 1)

    const highSession = makeSession({
      context_window: 1_000_000,
      series: makeSession().series.slice(0, 2).map((p, idx) => ({
        ...p,
        prompt_tokens: idx === 0 ? 550_000 : 720_000,
        fill_ratio: idx === 0 ? 0.55 : 0.72,
      })),
    })
    const highHtml = renderToStaticMarkup(<ContextMapCard session={highSession} />)
    expect(highHtml).toContain('data-testid="sparkline-ceiling-line"')
  })

  it('does not contradict when turn cache is 0 and session cumulative cache hit rate is 87%', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(<ContextMapCard session={makeSession()} />)

    expect(html).toContain('data-testid="turn-cache-rate">—</span>')
    expect(html).toContain('width:0%')
    expect(html).toContain('本轮请求未返回缓存明细')
    expect(html).toContain('会话累计命中率 87%')
    expect(html).not.toContain('命中缓存')

    setLocale('en')
    const enHtml = renderToStaticMarkup(<ContextMapCard session={makeSession()} />)
    expect(enHtml).toContain('No cache details returned for this request')
    expect(enHtml).toContain('Session avg: 87%')
  })

  it('shows turn cache rate, bar, and cached/fresh caption when turn returns cache tokens', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(
      <ContextMapCard session={makeSession()} selectedRequestId="req-2" />
    )
    expect(html).toContain('data-testid="turn-cache-rate">75%</span>')
    expect(html).toContain('width:75%')
    expect(html).toContain('6.00k 命中缓存 · 2.00k 新增')
    expect(html).toContain('会话累计命中率 87%')
  })

  it('keeps dynamic chat items visible and collapses 16 tool definitions into a group row on all tab', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(<ContextMapCard session={makeSession()} />)

    expect(html).toContain('user: hello world')
    expect(html).toContain('data-testid="tools-group-row"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('工具定义 · 16 项 ·')
    // Individual tool schemas should not render directly in the collapsed contents breakdown
    expect(html).not.toContain('{&quot;type&quot;:&quot;function&quot;,&quot;name&quot;:&quot;tool_1&quot;}')
  })

  it('renders active turn bar, turn_summary input delta, output, reasoning, tool calls, and view trace button', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(
      <ContextMapCard
        session={makeSession()}
        onInspectTrace={vi.fn()}
      />
    )

    expect(html).toContain('查看调用链路')
    expect(html).toContain('data-testid="active-turn-bar"')
    expect(html).toContain('#3 / 3')
    expect(html).toContain('+1.00k')
    expect(html).toContain('680ms')
    expect(html).toContain('TTFT 190ms')
    expect(html).toContain('45.2 tok/s')
    expect(html).toContain('2 次尝试')
    expect(html).toContain('Grep')

    expect(html).toContain('data-testid="turn-summary-section"')
    expect(html).toContain('本轮执行摘要（输入增量 &amp; 模型输出）')
    expect(html).toContain('Please read config.yaml')
    expect(html).toContain('port: 8000')
    expect(html).toContain('call_123')
    expect(html).toContain('The gateway runs on port 8000.')
    expect(html).toContain('Checked the read result for port.')
    expect(html).toContain('&quot;pattern&quot;: &quot;port&quot;')
  })
})
