import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkspacePublic } from '@/api/generated'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import type { AgentListResponse, AgentPublic } from '../api/agents'
import type {
  CredentialListResponse,
  GatewayModelsResponse,
} from '../api/credentials'
import type { NativeBasePage } from '../api/generated'
import type { ManagedResourceListResponse } from '../api/resources'
import type { ToolPolicyListResponse } from '../api/tool-policies'
import { AgentStudioPage } from '../agents/agent-studio-page'
import { AdvancedTab } from '../agents/components/advanced-tab'
import { CapabilitiesTab } from '../agents/components/capabilities-tab'
import { ModelRoutingTab } from '../agents/components/model-routing-tab'
import { RiskApprovalTab } from '../agents/components/risk-approval-tab'
import { createInitialAgentDraft } from '../agents/schema'

const mockState = vi.hoisted(() => ({
  workspace: {
    id: 'ws-1',
    tenant_id: 'tenant-1',
    slug: 'default',
    name: '默认空间',
    status: 'active',
    is_default: true,
    my_role: 'owner',
  } as WorkspacePublic,
}))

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

function makeAgent(overrides: Partial<AgentPublic> = {}): AgentPublic {
  return {
    id: 'agent-arch',
    tenant_id: 'tenant-1',
    workspace_id: 'ws-1',
    owner_user_id: 'user-1',
    owner_display_name: 'Raykie',
    scope: 'workspace',
    name: '架构助手',
    description: '解析复杂系统架构与技术演进',
    system_prompt: '你是一位资深的系统架构专家。',
    default_credential_id: null,
    default_credential_available: true,
    default_model: 'claude-3-5-sonnet',
    rag_binding: {
      knowledge_base_ids: ['kb-1'],
      automatic: true,
      active: true,
    },
    permission_mode: 'default',
    plan_tools_enabled: true,
    reme: {
      enabled: true,
      engine: 'reme',
      mode: 'both',
      top_k: 5,
      memory_dir: 'Memory',
    },
    goal_pipeline: {
      enabled: true,
      verifier_agent_id: 'agent-verifier',
      max_iters: 3,
      max_retries: 2,
      verifier_reset_context: true,
      acceptance_criteria: '给出可执行结论',
    },
    a2a_config: {
      enabled: false,
      agent_card_url: null,
      auth_header_name: null,
      timeout_seconds: 60,
    },
    tool_groups: [],
    status: 'active',
    version: 3,
    can_edit: true,
    can_delete: true,
    created_at: '2026-12-23T00:00:00Z',
    updated_at: '2026-12-23T00:00:00Z',
    ...overrides,
  }
}

function seedStudioQueryClient(agent?: AgentPublic) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
      },
    },
  })
  if (agent) {
    qc.setQueryData<AgentPublic>(
      synapseQueryKey(
        'user-1',
        'tenant-1',
        'ws-1',
        'agentscope',
        'agents',
        agent.id,
      ),
      agent,
    )
  }
  qc.setQueryData<AgentListResponse>(
    synapseQueryKey('user-1', 'tenant-1', 'ws-1', 'agentscope', 'agents', {}),
    { items: agent ? [agent] : [] },
  )
  qc.setQueryData<CredentialListResponse>(
    synapseQueryKey('user-1', 'tenant-1', 'ws-1', 'agentscope', 'credentials'),
    {
      items: [
        {
          id: 'cred-ws-1',
          tenant_id: 'tenant-1',
          workspace_id: 'ws-1',
          owner_user_id: 'user-1',
          owner_display_name: 'Raykie',
          scope: 'workspace',
          name: '团队网关凭据',
          key_prefix_masked: 'sk-syn-****',
          status: 'active',
          can_edit: true,
          can_delete: true,
          created_at: '2026-12-23T00:00:00Z',
          updated_at: '2026-12-23T00:00:00Z',
        },
      ],
    },
  )
  qc.setQueryData<GatewayModelsResponse>(
    synapseQueryKey('user-1', 'tenant-1', 'ws-1', 'agentscope', 'models', {
      source: 'route_group',
    }),
    {
      models: [
        {
          id: 'claude-3-5-sonnet',
          name: 'Claude 3.5 Sonnet',
          strategy: 'priority',
          member_count: 2,
        },
        {
          id: 'gpt-4o',
          name: 'GPT-4o',
          strategy: 'weighted',
          member_count: 1,
        },
      ],
    },
  )
  qc.setQueryData<ManagedResourceListResponse>(
    synapseQueryKey(
      'user-1',
      'tenant-1',
      'ws-1',
      'agentscope',
      'resources',
      'mcp',
      {},
    ),
    {
      items: [
        {
          id: 'mcp-1',
          tenant_id: 'tenant-1',
          workspace_id: 'ws-1',
          owner_user_id: 'user-1',
          owner_display_name: 'Raykie',
          scope: 'workspace',
          kind: 'mcp',
          name: 'Prometheus',
          description: '监控查询',
          status: 'active',
          version: 1,
          can_edit: true,
          can_delete: true,
          created_at: '2026-12-23T00:00:00Z',
          updated_at: '2026-12-23T00:00:00Z',
        },
      ],
    },
  )
  qc.setQueryData<ManagedResourceListResponse>(
    synapseQueryKey(
      'user-1',
      'tenant-1',
      'ws-1',
      'agentscope',
      'resources',
      'skill',
      {},
    ),
    {
      items: [
        {
          id: 'skill-1',
          tenant_id: 'tenant-1',
          workspace_id: 'ws-1',
          owner_user_id: 'user-1',
          owner_display_name: 'Raykie',
          scope: 'workspace',
          kind: 'skill',
          name: '根因排查',
          description: '线上延迟排查手册',
          status: 'active',
          version: 1,
          can_edit: true,
          can_delete: true,
          created_at: '2026-12-23T00:00:00Z',
          updated_at: '2026-12-23T00:00:00Z',
        },
      ],
    },
  )
  qc.setQueryData<NativeBasePage>(
    synapseQueryKey(
      'user-1',
      'tenant-1',
      'ws-1',
      'agentscope',
      'native-knowledge',
      'studio-summary',
    ),
    {
      items: [
        {
          id: 'kb-1',
          name: '架构规范库',
          description: '企业内部架构规范',
          scope: 'workspace',
          owner_display_name: 'Raykie',
          embedding_credential_id: 'cred-ws-1',
          embedding_model: 'text-embedding-3-small',
          embedding_dimensions: 1536,
          chunk_size: 512,
          chunk_overlap: 64,
          can_edit: true,
          stats: { document_count: 4, chunk_count: 42, ready: 4, pending: 0, failed: 0 },
          updated_at: '2026-12-23T00:00:00Z',
        },
      ],
      total: 1,
      page: 1,
      page_size: 50,
    },
  )
  qc.setQueryData<ToolPolicyListResponse>(
    synapseQueryKey(
      'user-1',
      'tenant-1',
      'ws-1',
      'agentscope',
      'tool-policies',
    ),
    {
      items: [
        {
          id: 'pol-1',
          tenant_id: 'tenant-1',
          workspace_id: 'ws-1',
          tool_name: 'Bash',
          action: 'ask',
          updated_by: 'user-1',
          note: '高危变更需人工确认',
          created_at: '2026-12-23T00:00:00Z',
          updated_at: '2026-12-23T00:00:00Z',
        },
      ],
      default_high_risk_tools: ['Bash', 'Write', 'Edit'],
    },
  )
  return qc
}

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

describe('AgentStudioPage redesign and feature retention', () => {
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
      slug: 'default',
      name: '默认空间',
      status: 'active',
      is_default: true,
      my_role: 'owner',
    }
  })

  it('renders edit mode with split layout, 5 tabs, real chips, and live debug preview pane', () => {
    setupAuth(['agent:read', 'agent:configure', 'agent:execute'])
    const agent = makeAgent()
    const qc = seedStudioQueryClient(agent)

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <AgentStudioPage workspaceId='ws-1' agentId={agent.id} />
      </QueryClientProvider>,
    )

    // Top bar
    expect(html).toContain('默认空间')
    expect(html).toContain('智能体')
    expect(html).toContain('架构助手')
    expect(html).toContain('已保存')
    expect(html).toContain('复制')
    expect(html).toContain('保存更改')
    expect(html).toContain('v3')

    // Identity header
    expect(html).toContain('rounded-full')
    expect(html).toContain('空间共享')
    expect(html).toContain('aria-label="编辑名称与简介"')

    // 5 Underline tabs
    expect(html).toContain('人设与提示词')
    expect(html).toContain('模型与路由')
    expect(html).toContain('知识库与能力')
    expect(html).toContain('风控审批')
    expect(html).toContain('高级参数')

    // Persona tab real sections (no fake temperature / optimize prompt)
    expect(html).toContain('快速选择模型路由')
    expect(html).toContain('免密钥路由')
    expect(html).toContain('系统提示词')
    expect(html).toContain('插入模板')
    expect(html).toContain('你是一位资深的系统架构专家。')
    expect(html).toContain('知识库 · 架构规范库')
    expect(html).toContain('MCP · Prometheus')
    expect(html).toContain('技能 · 根因排查')
    expect(html).toContain('添加能力')
    expect(html).toContain('工具被拒绝时停止推理')
    expect(html).not.toContain('优化提示词')
    expect(html).not.toContain('温度 ')

    // Right live debug pane
    expect(html).toContain('实时调试预览')
    expect(html).toContain('沙盒就绪')
    expect(html).toContain('清空')
    expect(html).toContain('运行闭环')
    expect(html).toContain('在对话中调试')
    expect(html).toContain('aria-label="上传图片/附件"')
    expect(html).toContain('aria-label="语音转文字 (ASR)"')
    expect(html).toContain('aria-label="发送"')
  })

  it('renders create mode with inline identity/scope selector and omits copy action', () => {
    setupAuth(['agent:read', 'agent:configure', 'agent:execute'])
    const qc = seedStudioQueryClient()

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <AgentStudioPage workspaceId='ws-1' />
      </QueryClientProvider>,
    )

    expect(html).toContain('新建智能体')
    expect(html).toContain('创建并保存')
    expect(html).toContain('个人私有')
    expect(html).toContain('空间共享')
    expect(html).toContain('创建前预览')
    expect(html).not.toContain('>复制<')
  })

  it('renders read-only state without save/copy buttons when user cannot edit', () => {
    setupAuth(['agent:read', 'agent:execute'])
    const agent = makeAgent({ can_edit: false, can_delete: false })
    const qc = seedStudioQueryClient(agent)

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <AgentStudioPage workspaceId='ws-1' agentId={agent.id} />
      </QueryClientProvider>,
    )

    expect(html).toContain('只读')
    expect(html).toContain('agent:configure')
    expect(html).not.toContain('保存更改')
    expect(html).not.toContain('>复制<')
  })

  it('renders MissingReadPermissionCard without agent:read permission', () => {
    setupAuth([])
    const qc = seedStudioQueryClient()

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <AgentStudioPage workspaceId='ws-1' agentId='agent-arch' />
      </QueryClientProvider>,
    )

    expect(html).toContain('agent:read')
  })

  it('retains all controls across ModelRoutingTab, CapabilitiesTab, RiskApprovalTab, and AdvancedTab', () => {
    setupAuth(['agent:read', 'agent:configure', 'agent:execute'])
    const agent = makeAgent({
      default_credential_id: 'cred-ws-1',
      default_credential_available: false,
      default_model: 'gpt-4o',
    })
    const draft = createInitialAgentDraft(agent)
    const qc = seedStudioQueryClient(agent)

    const modelHtml = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <ModelRoutingTab
          workspaceId='ws-1'
          draft={draft}
          credentials={[
            {
              id: 'cred-ws-1',
              tenant_id: 'tenant-1',
              workspace_id: 'ws-1',
              owner_user_id: 'user-1',
              owner_display_name: 'Raykie',
              scope: 'workspace',
              name: '团队网关凭据',
              key_prefix_masked: 'sk-syn-****',
              status: 'active',
              can_edit: true,
              can_delete: true,
              created_at: '2026-12-23T00:00:00Z',
              updated_at: '2026-12-23T00:00:00Z',
            },
          ]}
          credentialAvailable={false}
          canConfigureCredentials={true}
          readOnly={false}
          onChange={() => undefined}
        />
      </QueryClientProvider>,
    )
    expect(modelHtml).toContain('默认模型与网关路由')
    expect(modelHtml).toContain('关联凭据不可用')
    expect(modelHtml).toContain('管理网关路由组')
    expect(modelHtml).toContain('管理工作区凭据')

    const capHtml = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <CapabilitiesTab
          workspaceId='ws-1'
          agentId={agent.id}
          draft={draft}
          readOnly={false}
          onChange={() => undefined}
        />
      </QueryClientProvider>,
    )
    expect(capHtml).toContain('知识库绑定（RAG）')
    expect(capHtml).toContain('工作区 MCP 服务')
    expect(capHtml).toContain('Prometheus')
    expect(capHtml).toContain('前往管理 MCP')
    expect(capHtml).toContain('工作区技能')
    expect(capHtml).toContain('根因排查')
    expect(capHtml).toContain('前往管理技能')
    expect(capHtml).toContain('结构化任务规划（Plan Tools）')
    expect(capHtml).toContain('长期记忆引擎')
    expect(capHtml).toContain('工具分组与动态激活（Meta Tool）')
    expect(capHtml).toContain('目标验收闭环（Goal Pipeline）')
    expect(capHtml).toContain('外部 A2A 智能体接入')
    // Permission mode cards moved exclusively to RiskApprovalTab
    expect(capHtml).not.toContain('权限与安全模式')

    const riskHtml = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <RiskApprovalTab
          workspaceId='ws-1'
          draft={draft}
          readOnly={false}
          onChange={() => undefined}
        />
      </QueryClientProvider>,
    )
    expect(riskHtml).toContain('权限与安全模式')
    expect(riskHtml).toContain('默认确认')
    expect(riskHtml).toContain('接受编辑')
    expect(riskHtml).toContain('只读探索')
    expect(riskHtml).toContain('无人值守')
    expect(riskHtml).toContain('跳过原生询问')
    expect(riskHtml).toContain('工具被拒绝时停止推理')
    expect(riskHtml).toContain('工作区工具风控策略（只读总览）')
    expect(riskHtml).toContain('Bash')
    expect(riskHtml).toContain('人工审批')

    const advDraft = {
      ...draft,
      behavior: {
        ...draft.behavior,
        chat_config: {
          ...draft.behavior.chat_config,
          invite_config: {
            invitable: true,
            invite_description: '',
          },
        },
      },
    }
    const advHtml = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <AdvancedTab
          draft={advDraft}
          readOnly={false}
          fieldErrors={{
            summarySchemaText: '摘要 JSON Schema 必须是合法的 JSON 对象',
            inviteDescription: '请填写邀请说明',
          }}
          onChange={() => undefined}
        />
      </QueryClientProvider>,
    )
    expect(advHtml).toContain('推理与中断控制')
    expect(advHtml).toContain('环境感知注入与上下文卸载')
    expect(advHtml).toContain('上下文与压缩策略')
    expect(advHtml).toContain('摘要 JSON Schema 必须是合法的 JSON 对象')
    expect(advHtml).toContain('团队协作、预算与追踪')
    expect(advHtml).toContain('请填写邀请说明')
  })

  it('associates labels and accessible names for capability controls', () => {
    setupAuth(['agent:read', 'agent:configure', 'agent:execute'])
    const agent = makeAgent({
      reme: {
        enabled: true,
        engine: 'reme',
        mode: 'both',
        top_k: 5,
        memory_dir: 'Memory',
      },
      tool_groups: [
        {
          name: 'database',
          description: '数据库工具',
          instructions: '按需激活',
          tool_patterns: ['Bash'],
        },
      ],
    })
    const draft = createInitialAgentDraft(agent)
    const qc = seedStudioQueryClient(agent)
    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <CapabilitiesTab
          workspaceId='ws-1'
          agentId={agent.id}
          draft={draft}
          readOnly={false}
          onChange={() => undefined}
        />
      </QueryClientProvider>,
    )

    expect(html).toContain('aria-label="知识库绑定（RAG）"')
    expect(html).toContain('aria-label="记忆检索方式"')
    const labels = Array.from(
      html.matchAll(/<label[^>]*\bfor="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g),
      (match) => ({ htmlFor: match[1], text: match[2] }),
    )
    for (const text of [
      '分组标识（非 basic）',
      '匹配工具名（逗号分隔，支持 *）',
      '分组描述',
      '激活指令（可选）',
    ]) {
      const label = labels.find((candidate) => candidate.text === text)
      if (!label) throw new Error(`missing label: ${text}`)
      expect(html).toContain(`id="${label.htmlFor}"`)
    }
  })
})
