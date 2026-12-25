import { apiRequest } from '@/lib/api-client'
import { createClientRequestId } from './request-meta'

export type MemoryEngine = 'reme' | 'agentic' | 'mem0'

export interface AgentInjectionConfig {
  enabled: boolean
  timezone: string
  time_interval: number
  tool_retries_limit: number
  context_buffer_ratio?: number | null
  emit_hint_event: boolean
}

export interface AgentToolGroupConfig {
  name: string
  description: string
  instructions: string
  tool_patterns: string[]
}

export interface AgentA2AConfig {
  enabled: boolean
  agent_card_url?: string | null
  auth_header_name?: string | null
  timeout_seconds: number
  resolved_name?: string | null
  resolved_description?: string | null
  resolved_protocol_version?: string | null
}

export interface AgentGoalPipelineConfig {
  enabled: boolean
  verifier_agent_id?: string | null
  max_iters: number
  max_retries: number
  verifier_reset_context: boolean
  acceptance_criteria: string
}

export interface A2AResolveRequest {
  agent_card_url: string
  auth_header_name?: string | null
  auth_header_value?: string | null
  timeout_seconds?: number
}

export interface A2AResolveResponse {
  reachable: boolean
  name: string
  description: string
  protocol_version: string
  url: string
  capabilities: Record<string, unknown>
  skills: Array<Record<string, unknown>>
  error?: string | null
}

export interface GoalRoundRecord {
  round: number
  executor_output: string
  verifier_output: string
  approved: boolean
}

export interface GoalRunResponse {
  status: 'completed' | 'max_iters_reached' | 'failed'
  agent_id: string
  verifier_agent_id: string
  rounds: GoalRoundRecord[]
  final_output: string
  error?: string | null
}

export async function resolveA2ACard(params: {
  workspaceId: string
  body: A2AResolveRequest
}): Promise<A2AResolveResponse> {
  return apiRequest<A2AResolveResponse>('/ai/agents/a2a/resolve', {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: params.body,
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}

export async function executeGoalPipeline(params: {
  workspaceId: string
  agentId: string
  prompt: string
  credential_id?: string | null
  model?: string | null
}): Promise<GoalRunResponse> {
  return apiRequest<GoalRunResponse>(`/ai/agents/${params.agentId}/goal-run`, {
    method: 'POST',
    workspaceId: params.workspaceId,
    body: {
      prompt: params.prompt,
      credential_id: params.credential_id ?? null,
      model: params.model ?? null,
    },
    headers: { 'X-Request-ID': createClientRequestId() },
  })
}
