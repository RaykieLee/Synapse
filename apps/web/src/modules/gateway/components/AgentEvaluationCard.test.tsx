import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { setLocale } from '@/lib/i18n'
import type { AgentEvaluation } from '@/modules/gateway/api/gateway'
import { AgentEvaluationCard } from '@/modules/gateway/components/AgentEvaluationCard'

const SAMPLE_EVAL: AgentEvaluation = {
  agent: 'Orca',
  requests: 4672,
  sessions: 34,
  calls: 4800,
  errors: 128,
  median_prompt: 160_000,
  p90_prompt: 247_000,
  baseline: 23_100,
  growth: 581,
  window: 1_050_000,
  cache_hit_rate: 0.9723,
  peak_fill: 0.91,
  compacts: 6,
  mcp_tokens: 1200,
  shares: {
    system: 0.05,
    tools: 0.17,
    skills: 0.05,
    results: 0.42,
    chat: 0.3,
  },
  score: 97,
  grade: 'excellent',
  scores: [
    { key: 'cache', points: 35, most: 35 },
    { key: 'lean', points: 25, most: 25 },
    { key: 'pace', points: 20, most: 20 },
    { key: 'reliable', points: 17, most: 20 },
  ],
  tags: [
    { key: 'cache-friendly', tone: 'good', value: 0.9723 },
    { key: 'lean', tone: 'good', value: 23_100 },
    { key: 'tool-heavy', tone: 'info', value: 0.42 },
    { key: 'near-full', tone: 'warn', value: 0.91 },
    { key: 'compacts', tone: 'info', value: 6 },
  ],
  models: ['glm-5.3-flash', 'deepseek-v4.1-flash', 'gpt-6-luna'],
  latest_request_id: 'req-latest-1',
  latest_session_id: 'sess-latest-1',
  latest_time: '2026-12-16T12:00:00Z',
}

describe('AgentEvaluationCard', () => {
  afterEach(() => {
    setLocale('zh-CN')
  })

  it('renders Chinese evaluation card with score ring, 4 dimensions, tags, 6 facts, and models', () => {
    setLocale('zh-CN')
    const html = renderToStaticMarkup(
      <AgentEvaluationCard
        evaluation={SAMPLE_EVAL}
        onInspectLatest={() => {}}
      />
    )
    expect(html).toContain('Orca')
    expect(html).toContain('4672 个请求 · 34 个会话')
    expect(html).toContain('>97<')
    expect(html).toContain('优秀')
    expect(html).toContain('35/35')
    expect(html).toContain('17/20')
    expect(html).toContain('缓存友好')
    expect(html).toContain('有会话接近满')
    expect(html).toContain('会压缩')
    expect(html).toContain('97.23%')
    expect(html).toContain('glm-5.3-flash')
    expect(html).toContain('最新请求')
  })

  it('renders English labels when locale is en', () => {
    setLocale('en')
    const html = renderToStaticMarkup(
      <AgentEvaluationCard
        evaluation={SAMPLE_EVAL}
        onInspectLatest={() => {}}
      />
    )
    expect(html).toContain('4672 requests · 34 sessions')
    expect(html).toContain('Excellent')
    expect(html).toContain('Cache-friendly')
    expect(html).toContain('A session near full')
    expect(html).toContain('Latest request')
  })
})
