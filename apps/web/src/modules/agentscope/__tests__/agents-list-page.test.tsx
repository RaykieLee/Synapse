import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspacePublic } from '@/api/generated'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import type { AgentListResponse, AgentPublic } from '../api/agents'
import { AgentsPage } from '../agents/agents-list-page'
import {
  DigitalEmployeeAvatar,
  EMPLOYEE_ROLE_PRESETS,
  inferEmployeeRole,
} from '../agents/components/digital-employee-avatar'

const mockState = vi.hoisted(() => ({
  workspace: {
    id: 'ws-1',
    tenant_id: 'tenant-1',
    slug: 'demo',
    name: 'Demo Workspace',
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

function renderAgentsPage(
  permissions: string[],
  agents: AgentPublic[] = [makeAgent()],
): string {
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

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
      },
    },
  })
  queryClient.setQueryData<AgentListResponse>(
    synapseQueryKey('user-1', 'tenant-1', 'ws-1', 'agentscope', 'agents'),
    { items: agents },
  )

  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <AgentsPage workspaceId='ws-1' />
    </QueryClientProvider>,
  )
}

describe('DigitalEmployeeAvatar & role avatar presets', () => {
  it('registers all 42 unique role avatar presets with general as fallback', () => {
    expect(EMPLOYEE_ROLE_PRESETS.length).toBe(42)
    const ids = new Set(EMPLOYEE_ROLE_PRESETS.map((p) => p.id))
    expect(ids.size).toBe(EMPLOYEE_ROLE_PRESETS.length)
    expect(EMPLOYEE_ROLE_PRESETS[EMPLOYEE_ROLE_PRESETS.length - 1]?.id).toBe(
      'general',
    )
  })

  it('matches all six flagship agents from the redesigned agents page', () => {
    expect(inferEmployeeRole('架构助手', '解析复杂系统架构').id).toBe('architect')
    expect(inferEmployeeRole('数据分析专家', '支持 SQL 自动编写').id).toBe(
      'data-analyst',
    )
    expect(inferEmployeeRole('代码评审员', '执行多语言 Code Review').id).toBe(
      'code-reviewer',
    )
    expect(inferEmployeeRole('安全合规顾问', '审查代码与配置安全').id).toBe(
      'security-compliance',
    )
    expect(inferEmployeeRole('文档知识管家', '检索企业知识库与技术文档').id).toBe(
      'doc-curator',
    )
    expect(inferEmployeeRole('个人研发助理', '管理个人待办与代码片段').id).toBe(
      'personal-dev',
    )
  })

  it('matches extended batch1-2 and batch5-6 roles and prioritizes name over description', () => {
    expect(inferEmployeeRole('云架构师', 'Kubernetes 集群').id).toBe(
      'cloud-architect',
    )
    expect(inferEmployeeRole('DevOps 发布助手').id).toBe('devops')
    expect(inferEmployeeRole('前端开发搭档', '熟悉后端接口联调').id).toBe(
      'frontend',
    )
    expect(inferEmployeeRole('会议纪要助手').id).toBe('meeting-notes')
    expect(inferEmployeeRole('Prompt 调优专家').id).toBe('prompt-engineer')
    expect(inferEmployeeRole('招聘面试官').id).toBe('interviewer')
    expect(inferEmployeeRole('未命名助手', '随便聊聊').id).toBe('general')
    expect(inferEmployeeRole('', '').id).toBe('general')
  })

  it('renders circular accessible lazy-loaded avatar markup without redundant status dot when disabled', () => {
    const circleHtml = renderToStaticMarkup(
      <DigitalEmployeeAvatar
        name='架构助手'
        size='lg'
        shape='circle'
        status='ready'
        showStatusDot={false}
      />,
    )
    expect(circleHtml).toContain('rounded-full')
    expect(circleHtml).toContain('loading="lazy"')
    expect(circleHtml).toContain('decoding="async"')
    expect(circleHtml).toContain('alt="架构助手头像"')
    expect(circleHtml).not.toContain('bg-emerald-500')

    const studioHtml = renderToStaticMarkup(
      <DigitalEmployeeAvatar
        name='数据分析专家'
        size='lg'
        status='ready'
      />,
    )
    expect(studioHtml).toContain('rounded-xl')
    expect(studioHtml).toContain('bg-emerald-500')
  })
})

describe('AgentsPage toolbar layout and permissions', () => {
  afterEach(() => {
    useAuthStore.setState({
      accessToken: null,
      tenantId: null,
      user: null,
    })
    useContextStore.setState({
      workspaceId: null,
      permissions: [],
    })
    mockState.workspace = {
      id: 'ws-1',
      tenant_id: 'tenant-1',
      slug: 'demo',
      name: 'Demo Workspace',
      status: 'active',
      is_default: true,
      my_role: 'owner',
    }
  })

  it('places the create-agent button after the search input instead of inside the header when authorized', () => {
    const html = renderAgentsPage([
      'agent:read',
      'agent:configure',
      'agent:execute',
    ])
    const headerMatch = /<header\b[^>]*>([\s\S]*?)<\/header>/.exec(html)
    expect(headerMatch).not.toBeNull()
    const headerHtml = headerMatch![1]
    const bodyHtml = html.slice(headerMatch!.index + headerMatch![0].length)

    expect(headerHtml).toContain('智能体')
    expect(headerHtml).toContain('已配置 1')
    expect(headerHtml).toContain('<img')
    expect(headerHtml).not.toContain('新建智能体')

    const searchIndex = bodyHtml.indexOf('placeholder="搜索智能体名称或简介…"')
    const createIndex = bodyHtml.indexOf('新建智能体')
    expect(searchIndex).toBeGreaterThan(-1)
    expect(createIndex).toBeGreaterThan(searchIndex)
    expect(bodyHtml).toContain('href="/w/ws-1/agent-library/new"')
  })

  it('hides the create-agent button while keeping the search input and read-only banner without configure permission', () => {
    const html = renderAgentsPage(['agent:read', 'agent:execute'])
    expect(html).toContain('placeholder="搜索智能体名称或简介…"')
    expect(html).not.toContain('新建智能体')
    expect(html).toContain('agent:configure')
  })

  it('does not render any model, route or credential-model text on agent cards', () => {
    const html = renderAgentsPage(
      ['agent:read', 'agent:configure', 'agent:execute'],
      [
        makeAgent({
          default_credential_id: 'cred-1',
          default_credential_name: 'deepseek',
          default_model: 'deepseek-v4.1-flash-1214',
        }),
        makeAgent({
          id: 'agent-2',
          name: '空配置助手',
          scope: 'personal',
          default_model: null,
        }),
        makeAgent({ id: 'agent-3', name: '路由助手', default_model: 'gpt-4o' }),
      ],
    )
    const bodyHtml = html.slice(html.indexOf('</header>'))
    expect(bodyHtml).toContain('架构助手')
    expect(bodyHtml).toContain('空配置助手')
    for (const text of [
      'deepseek-v4.1-flash-1214',
      'claude-3-5-sonnet',
      'gpt-4o',
      'default_model',
      '网关路由',
      '已绑凭据',
      '未预设模型',
      '待绑模型',
      '模型',
    ]) {
      expect(bodyHtml).not.toContain(text)
    }
    expect(bodyHtml).not.toMatch(/title="[^"]*(?:·)[^"]*"/)
  })

  it('keeps start-chat and configure links and permission behaviour unchanged', () => {
    const full = renderAgentsPage(['agent:read', 'agent:configure', 'agent:execute'])
    expect(full).toContain('开始对话')
    expect(full).toContain('href="/w/ws-1/agent-library/agent-1"')
    expect(full).toContain('href="/w/ws-1/chat"')

    const readOnly = renderAgentsPage(
      ['agent:read'],
      [makeAgent({ can_edit: false, can_delete: false })],
    )
    expect(readOnly).not.toContain('开始对话')
    expect(readOnly).toContain('href="/w/ws-1/agent-library/agent-1"')
    expect(readOnly).toContain('>查看<')
    expect(readOnly).not.toContain('>配置<')
  })

  it('keeps the credential warning without leaking the model', () => {
    const html = renderAgentsPage(
      ['agent:read', 'agent:execute'],
      [
        makeAgent({
          default_credential_id: 'cred-1',
          default_credential_available: false,
        }),
      ],
    )
    expect(html).toContain('凭据异常')
    expect(html).toContain('关联凭据不可用，请检查配置')
    expect(html).not.toContain('claude-3-5-sonnet')
  })

  it('renders separate light and dark hero assets enlarged and class-driven', () => {
    const html = renderAgentsPage(['agent:read', 'agent:execute'])
    const headerHtml = /<header\b[^>]*>([\s\S]*?)<\/header>/.exec(html)![1]
    const imgs = [...headerHtml.matchAll(/<img\b[^>]*>/g)].map((m) => m[0])
    expect(imgs).toHaveLength(2)
    const [light, dark] = imgs
    expect(headerHtml).toMatch(/<div class="hidden shrink-0 md:block"/)
    expect(light).toContain('agents-hero.webp')
    expect(light).toContain('dark:hidden')
    expect(light).toContain('h-24')
    expect(light).toContain('lg:h-28')
    expect(light).not.toContain('dark:invert')
    expect(light).not.toContain('dark:mix-blend-screen')
    expect(dark).toContain('agents-hero-dark.webp')
    expect(dark).toContain('hidden')
    expect(dark).toContain('dark:block')
    expect(dark).toContain('h-24')
    expect(dark).toContain('lg:h-28')
    for (const img of imgs) {
      expect(img).toContain('alt=""')
      expect(img).toContain('aria-hidden="true"')
      expect(img).toContain('decoding="async"')
    }
  })
})