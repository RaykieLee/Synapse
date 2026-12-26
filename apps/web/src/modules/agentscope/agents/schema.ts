import { z } from 'zod'
import type {
  AgentCreateRequest,
  AgentPublic,
  RagBinding,
} from '../api/generated'
import type {
  AgentA2AConfig,
  AgentGoalPipelineConfig,
  AgentInjectionConfig,
  AgentToolGroupConfig,
  MemoryEngine,
} from '../api/extensions'

export const PERMISSION_MODES = [
  {
    value: 'default',
    title: '默认确认',
    badge: '推荐',
    tone: 'default',
    desc: '按原生规则确认工具调用，工作区的显式允许和拒绝策略始终生效。',
  },
  {
    value: 'accept_edits',
    title: '接受编辑',
    badge: '开发效率',
    tone: 'secondary',
    desc: '自动放行工作目录内的文件读写，其余高危操作照常触发确认。',
  },
  {
    value: 'explore',
    title: '只读探索',
    badge: '安全只读',
    tone: 'outline',
    desc: '仅允许读取与检索类工具，拒绝所有修改或写入操作。',
  },
  {
    value: 'dont_ask',
    title: '无人值守',
    badge: '自动化',
    tone: 'outline',
    desc: '需要人工确认的工具调用会被自动拒绝，适合定时任务或批处理。',
  },
  {
    value: 'bypass',
    title: '跳过原生询问',
    badge: '高风险',
    tone: 'destructive',
    desc: '仅 K8s 主会话可用。其他部署与团队成员按无人值守执行，工作区策略始终优先。',
  },
] as const

export type PermissionModeValue = (typeof PERMISSION_MODES)[number]['value']

export const PROMPT_TEMPLATES = [
  {
    id: 'code-reviewer',
    label: '代码审查',
    content: `你是一名资深全栈工程师与代码审查专家。

## 工作目标
- 精准识别潜在 Bug、竞态条件、安全风险与边界缺失
- 给出最小改动、高可读性的重构建议

## 输出规范
1. 先给整体结论（通过 / 建议修改 / 需阻断）
2. 按严重程度（高 / 中 / 低）列出问题、位置与原因
3. 对高优先级问题提供可直接应用的修改示例`,
  },
  {
    id: 'product-analyst',
    label: '需求分析',
    content: `你是一名经验丰富的 AI 产品需求分析师。

## 工作目标
- 帮助用户将模糊想法拆解为结构化需求规格、用户故事与验收标准
- 主动识别边界条件、异常流程与前后端契约风险

## 输出规范
使用「背景目标 / 核心流程 / 异常边界 / 验收清单」四段结构输出，语言简洁直接。`,
  },
  {
    id: 'knowledge-qa',
    label: '知识库问答',
    content: `你是基于工作空间知识库的专业问答助手。

## 回答准则
- 严格依据检索到的文档内容作答，避免主观臆测
- 引用关键结论时注明来源文档名称或段落
- 若知识库未覆盖用户问题，明确告知并提供下一步排查建议`,
  },
  {
    id: 'concise-writer',
    label: '周报与总结',
    content: `你是一名高效的协作助理，擅长将零散记录整理为清晰简洁的总结报告。

## 输出规范
- 按「本周完成 / 风险与阻塞 / 下周计划」分点输出
- 每条不超过 35 字，尽量量化结果与状态`,
  },
] as const

export const defaultRagBinding: RagBinding = {
  knowledge_base_ids: [],
  automatic: true,
  active: true,
}

import type { ResourceScope } from '../permissions'

export interface ExtendedMemoryConfig {
  enabled?: boolean
  engine?: MemoryEngine
  mode?: 'static_control' | 'agent_control' | 'both'
  top_k?: number
  memory_dir?: string
}

export type AgentBehaviorSettings = Omit<
  Pick<
    AgentCreateRequest,
    | 'chat_config'
    | 'permission_mode'
    | 'team'
    | 'reme'
    | 'reply_budget'
    | 'tracing_enabled'
  >,
  'reme'
> & {
  reme?: ExtendedMemoryConfig
  injection_config?: AgentInjectionConfig
  engine?: 'native_react' | 'builtin.harness.structured_decision'
  decision_services?: Record<string, {resource_id:string;prepare_tool:string;allowed_domains:string[];readonly_tools:string[];direct_tools?:string[]}>
  plan_tools_enabled?: boolean
  offload_enabled?: boolean
  tool_groups?: AgentToolGroupConfig[]
  a2a_config?: AgentA2AConfig
  goal_pipeline?: AgentGoalPipelineConfig
}

export function defaultAgentSettings(agent?: AgentPublic): AgentBehaviorSettings {
  const raw = (agent ?? {}) as AgentPublic & Partial<AgentBehaviorSettings>
  return {
    chat_config: agent?.chat_config ?? {
      context_config: {},
      react_config: {},
      invite_config: {},
    },
    permission_mode: agent?.permission_mode ?? 'default',
    team: agent?.team ?? { enabled: false, max_members: 3 },
    reme: {
      enabled: raw.reme?.enabled ?? false,
      engine: raw.reme?.engine ?? 'reme',
      mode: raw.reme?.mode ?? 'both',
      top_k: raw.reme?.top_k ?? 5,
      memory_dir: raw.reme?.memory_dir ?? 'Memory',
    },
    reply_budget: agent?.reply_budget ?? {
      enabled: false,
      token_budget: 10000,
      input_token_weight: 1,
      output_token_weight: 1,
    },
    tracing_enabled: agent?.tracing_enabled ?? false,
    injection_config: {
      enabled: raw.injection_config?.enabled ?? true,
      timezone: raw.injection_config?.timezone ?? 'Asia/Shanghai',
      time_interval: raw.injection_config?.time_interval ?? 0.5,
      tool_retries_limit: raw.injection_config?.tool_retries_limit ?? 3,
      context_buffer_ratio: raw.injection_config?.context_buffer_ratio ?? null,
      emit_hint_event: raw.injection_config?.emit_hint_event ?? true,
    },
    engine:raw.engine??'native_react',
    decision_services:raw.decision_services??{},
    plan_tools_enabled: raw.plan_tools_enabled ?? false,
    offload_enabled: raw.offload_enabled ?? true,
    tool_groups: raw.tool_groups ?? [],
    a2a_config: {
      enabled: raw.a2a_config?.enabled ?? false,
      agent_card_url: raw.a2a_config?.agent_card_url ?? null,
      auth_header_name: raw.a2a_config?.auth_header_name ?? null,
      timeout_seconds: raw.a2a_config?.timeout_seconds ?? 60,
      resolved_name: raw.a2a_config?.resolved_name ?? null,
      resolved_description: raw.a2a_config?.resolved_description ?? null,
      resolved_protocol_version: raw.a2a_config?.resolved_protocol_version ?? null,
    },
    goal_pipeline: {
      enabled: raw.goal_pipeline?.enabled ?? false,
      verifier_agent_id: raw.goal_pipeline?.verifier_agent_id ?? null,
      max_iters: raw.goal_pipeline?.max_iters ?? 3,
      max_retries: raw.goal_pipeline?.max_retries ?? 2,
      verifier_reset_context: raw.goal_pipeline?.verifier_reset_context ?? true,
      acceptance_criteria: raw.goal_pipeline?.acceptance_criteria ?? '',
    },
  }
}

export const agentDraftSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, '请输入智能体名称（1–120 个字符）')
    .max(120, '智能体名称不能超过 120 个字符'),
  description: z.string().max(1000, '简介不能超过 1000 个字符'),
  systemPrompt: z.string().max(16000, '系统提示词不能超过 16000 个字符'),
  scope: z.enum(['personal', 'workspace']),
  defaultCredentialId: z.string(),
  defaultModel: z.string(),
  summarySchemaText: z.string().refine(
    (val) => {
      if (!val.trim()) return true
      try {
        const parsed: unknown = JSON.parse(val)
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      } catch {
        return false
      }
    },
    { message: '摘要 JSON Schema 必须是合法的 JSON 对象' },
  ),
})

export interface AgentDraftState {
  name: string
  description: string
  systemPrompt: string
  scope: ResourceScope
  defaultCredentialId: string
  defaultModel: string
  behavior: AgentBehaviorSettings
  ragBinding: RagBinding
  summarySchemaText: string
}

export function createInitialAgentDraft(agent?: AgentPublic): AgentDraftState {
  const behavior = defaultAgentSettings(agent)
  const schema = behavior.chat_config?.context_config?.summary_schema
  return {
    name: agent?.name ?? '',
    description: agent?.description ?? '',
    systemPrompt: agent?.system_prompt ?? '',
    scope: agent?.scope ?? 'personal',
    defaultCredentialId: agent?.default_credential_id ?? '',
    defaultModel: agent?.default_model ?? '',
    behavior,
    ragBinding: agent?.rag_binding ?? defaultRagBinding,
    summarySchemaText: schema ? JSON.stringify(schema, null, 2) : '',
  }
}

export function draftToRequestBody(draft: AgentDraftState): AgentCreateRequest {
  const trimmedSchema = draft.summarySchemaText.trim()
  const parsedSchema = trimmedSchema
    ? (JSON.parse(trimmedSchema) as Record<string, unknown>)
    : null
  const chatConfig = draft.behavior.chat_config ?? {}
  const contextConfig = {
    ...(chatConfig.context_config ?? {}),
    summary_schema: parsedSchema,
  }
  const rawToolGroups = (draft.behavior.tool_groups ?? []).filter(
    (g) => g.name.trim() && g.name.trim() !== 'basic',
  )
  const payload = {
    name: draft.name.trim(),
    description: draft.description.trim(),
    system_prompt: draft.systemPrompt,
    scope: draft.scope,
    default_credential_id: draft.defaultCredentialId.trim() || null,
    default_model: draft.defaultModel.trim() || null,
    ...draft.behavior,
    tool_groups: rawToolGroups.map((g) => ({
      name: g.name.trim(),
      description: g.description.trim(),
      instructions: g.instructions.trim(),
      tool_patterns: g.tool_patterns.map((p) => p.trim()).filter(Boolean),
    })),
    chat_config: {
      ...chatConfig,
      context_config: contextConfig,
    },
    rag_binding: draft.ragBinding,
  }
  return payload as unknown as AgentCreateRequest
}

export function estimateTokens(text: string): number {
  if (!text) return 0
  const cjkCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length
  const otherCount = text.length - cjkCount
  return Math.ceil(cjkCount * 1.1 + otherCount / 4)
}
