import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { McpPage } from '../mcp-page'

const mockState = vi.hoisted(() => ({
  auditDateValid: false,
  workspace: {
    id: 'ws-1',
    tenant_id: 'tenant-1',
    slug: 'default',
    name: '默认空间',
    status: 'active',
    is_default: true,
    my_role: 'owner',
  },
}))

vi.mock('../mcp/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mcp/utils')>()
  return {
    ...actual,
    isAuditDateRangeValid: () => mockState.auditDateValid,
  }
})

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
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
}))

vi.mock('@/modules/platform/workspaces/workspace-guard', () => ({
  useActiveWorkspace: () => mockState.workspace,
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

function setupAuth(permissions: string[]) {
  useAuthStore.setState({
    accessToken: 'mock-token',
    tenantId: 'tenant-1',
    user: {
      id: 'user-1',
      email: 'synapse-admin@example.com',
      full_name: 'Raykie',
      is_active: true,
      is_superuser: false,
    },
  })
  useContextStore.setState({
    workspaceId: 'ws-1',
    permissions,
  })
}

function renderAuditTab() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
      },
    },
  })
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <McpPage workspaceId='ws-1' activeTab='governance' />
    </QueryClientProvider>,
  )
}

function extractDateInputs(html: string) {
  return Array.from(
    html.matchAll(/<input[^>]*type="datetime-local"[^>]*>/g),
    (match) => match[0],
  )
}

describe('McpPage audit time filter accessibility', () => {
  afterEach(() => {
    mockState.auditDateValid = false
    useAuthStore.setState({
      accessToken: null,
      tenantId: null,
      user: null,
    })
    useContextStore.setState({
      workspaceId: null,
      permissions: [],
    })
  })

  it('describes invalid audit time inputs with the rendered error message', () => {
    setupAuth(['agent:read', 'agent:configure'])
    mockState.auditDateValid = false
    const html = renderAuditTab()

    const errorStart = html.indexOf('开始时间不能晚于结束时间')
    expect(errorStart).toBeGreaterThan(-1)
    const alertStart = html.lastIndexOf(
      '<div',
      html.lastIndexOf('role="alert"', errorStart),
    )
    const alertOpenTag = html.slice(
      alertStart,
      html.indexOf('>', alertStart) + 1,
    )
    const errorId = alertOpenTag.match(/\bid="([^"]+)"/)?.[1]
    expect(errorId).toBeTruthy()

    const dateInputs = extractDateInputs(html)
    expect(dateInputs).toHaveLength(2)
    for (const input of dateInputs) {
      expect(input).toContain('aria-invalid="true"')
      expect(input).toContain(`aria-describedby="${errorId}"`)
    }
  })

  it('omits the error description when the audit time range is valid', () => {
    setupAuth(['agent:read', 'agent:configure'])
    mockState.auditDateValid = true
    const html = renderAuditTab()

    expect(html).not.toContain('开始时间不能晚于结束时间')
    const dateInputs = extractDateInputs(html)
    expect(dateInputs).toHaveLength(2)
    for (const input of dateInputs) {
      expect(input).toContain('aria-invalid="false"')
      expect(input).not.toContain('aria-describedby')
    }
  })
})
