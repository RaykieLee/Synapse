import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setLocale } from '@/lib/i18n'
import { LANDING_COPY } from '../landing-copy'
import { ECOSYSTEM_VENDORS, PILLAR_ASSETS } from '../landing-data'
import { LandingPage } from '../landing-page'

const mockAuthState = vi.hoisted(() => ({ accessToken: null as string | null }))

vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (selector: (s: { accessToken: string | null }) => unknown) =>
    selector(mockAuthState),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    className,
    children,
  }: {
    to: string
    className?: string
    children: ReactNode
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

describe('LandingPage', () => {
  beforeEach(() => {
    setLocale('zh-CN')
    mockAuthState.accessToken = null
  })

  afterEach(() => {
    setLocale('zh-CN')
    mockAuthState.accessToken = null
  })

  it('renders zh-CN digital-employee narrative with single h1, primary CTAs, workflow, FAQ JSON-LD, and contact', () => {
    const html = renderToStaticMarkup(<LandingPage />)

    // Single H1 focused on AI digital employees
    const h1Matches = html.match(/<h1\b/g) ?? []
    expect(h1Matches).toHaveLength(1)
    expect(html.replace(/<\/?span>/g, '')).toContain('把任务交给AI 数字员工。')

    // Primary CTA repeated identically 4 times (header, hero, mid-page, closing) and pointing to /auth/register
    expect(html).toContain(
      '<a href="/auth/register" class="cta btn lp-btn-primary">免费创建团队工作区<svg'
    )
    const primaryMatches =
      html.match(
        /<a[^>]*href="\/auth\/register"[^>]*>免费创建团队工作区(?=<)/g
      ) ?? []
    expect(primaryMatches).toHaveLength(4)

    // Secondary sign-in & workflow links; no dead href="#"
    expect(html).toContain('href="/auth/login"')
    expect(html).toContain('href="#workflow"')
    expect(html).not.toContain('href="#"')

    // Three role controls, a shared scenario, six workflow steps, and six FAQ items
    expect(html.match(/class="lp-role-button"/g) ?? []).toHaveLength(3)
    expect(html).toContain('已标出付款风险，等你确认')
    expect(html).toContain('对照公司年度采购制度审查供应商框架协议')
    expect(html.match(/class="lp-workflow-step"/g) ?? []).toHaveLength(6)
    expect(html.match(/class="lp-faq-item"/g) ?? []).toHaveLength(6)
    expect(html).toContain('"@type":"FAQPage"')

    // Honest contact link and security footer note
    expect(html).toContain('href="mailto:support@synapse.local"')
    expect(html).toContain('出网可逆 PII 脱敏')

    // Single <nav> landmark only (header)
    expect(html.match(/<nav\b/g) ?? []).toHaveLength(1)
  })

  it('switches cleanly to en-US with consistent primary CTA and bilingual copy', () => {
    setLocale('en-US')
    const html = renderToStaticMarkup(<LandingPage />)

    expect(html).toContain(
      '<span>Hand it off to</span><span>your AI team.</span>'
    )
    const primaryMatches = html.match(/Create your team workspace/g) ?? []
    expect(primaryMatches).toHaveLength(4)
    expect(html).toContain('Contract Specialist')
    expect(html).toContain('Frequently asked questions')
    expect(html).toContain('Contact support@synapse.local')
  })

  it('surfaces /dashboard entry for authenticated visitors without losing public landing view', () => {
    mockAuthState.accessToken = 'test-token'
    const zhHtml = renderToStaticMarkup(<LandingPage />)
    expect(zhHtml).toContain(
      'href="/dashboard" class="cta btn lp-btn-primary">进入控制台<svg'
    )
    expect(zhHtml).toContain('进入控制台')
    expect(zhHtml.replace(/<\/?span>/g, '')).toContain(
      '把任务交给AI 数字员工。'
    )

    setLocale('en-US')
    const enHtml = renderToStaticMarkup(<LandingPage />)
    expect(enHtml).toContain('href="/dashboard"')
    expect(enHtml).toContain('Open dashboard')
  })

  it('keeps assets, vendor catalog, and copy free of mock entries, fake stats, and AI buzzwords', () => {
    expect(PILLAR_ASSETS).toHaveLength(3)
    expect(ECOSYSTEM_VENDORS.length).toBeGreaterThanOrEqual(25)
    expect(ECOSYSTEM_VENDORS.some((v) => v.id === 'mock')).toBe(false)

    const serializedCopy = JSON.stringify(LANDING_COPY)
    const forbiddenTerms = [
      ['lor', 'em ipsum'].join(''),
      '10,000+',
      '99.9%',
      '300%',
      '赋能',
      '颠覆',
      '无缝',
      '下一代',
      'seamless',
      'cutting-edge',
      'unlock',
      '不是',
      '→',
    ]
    for (const term of forbiddenTerms) {
      expect(serializedCopy.toLowerCase()).not.toContain(term.toLowerCase())
    }
  })
})
