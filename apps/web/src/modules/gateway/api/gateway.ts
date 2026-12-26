import { API_BASE_URL, apiRequest } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'

export interface ProviderKeyItem {
  id: string
  provider_id: string
  label: string
  api_key_masked: string
  request_headers: ProviderRequestHeader[]
  balance_request_headers: ProviderRequestHeader[]
  balance_url: string
  balance_path: string
  balance_method: 'GET' | 'POST'
  balance_token_masked: string
  has_balance_token: boolean
  low_balance_threshold: number | null
  enabled: boolean
  position: number
  weight: number
  request_count: number
  last_balance: string | null
  last_balance_numeric: number | null
  last_balance_detail: string | null
  last_balance_error: string | null
  last_balance_at: string | null
  is_low_balance: boolean
  in_cooldown: boolean
  created_at: string
}

export interface ProviderRequestHeader {
  name: string
  value: string
}

export interface Provider {
  id: string
  name: string
  slug: string
  vendor: string
  protocol: 'openai_compatible' | 'anthropic' | 'gemini' | 'litellm_native' | 'mock'
  base_url: string
  api_key_masked: string
  has_api_key: boolean
  key_routing: 'order' | 'rotate' | 'weighted' | 'least_used'
  sink_on_429: boolean
  keys: ProviderKeyItem[]
  models: string[]
  enabled: boolean
  timeout_seconds: number
  extra_config: Record<string, unknown>
  in_cooldown: boolean
  created_at: string
  updated_at: string
}

export interface VendorCatalogModel {
  id: string
  context_window?: number | null
  max_output_tokens?: number | null
  recommended: boolean
}

export interface VendorCatalogItem {
  id: string
  label: string
  label_zh: string
  category: 'international' | 'china' | 'cloud_local'
  icon: string
  monochrome?: boolean
  protocol: Provider['protocol']
  base_url: string
  models: string[]
  model_details: VendorCatalogModel[]
  supports_model_discovery: boolean
  requires_api_key_for_discovery: boolean
  description: string
  description_zh: string
}

export interface VendorCatalogResponse {
  version: string
  litellm_version: string | null
  vendors: VendorCatalogItem[]
}

export interface DiscoveredModel {
  id: string
  display_name?: string | null
  owned_by?: string | null
  context_window?: number | null
  max_output_tokens?: number | null
  source: 'upstream' | 'catalog' | 'litellm' | 'mock'
  recommended: boolean
}

export type DiscoverModelsWarningCode =
  | 'UPSTREAM_AUTH_FAILED'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_UNSUPPORTED'
  | 'NO_API_KEY'
  | 'EMPTY_UPSTREAM_LIST'
  | 'UPSTREAM_ERROR'

export interface DiscoverModelsResponse {
  source: 'upstream' | 'catalog_fallback' | 'mock'
  discovery_protocol: string
  endpoint_url: string | null
  credential_source: 'draft_key' | 'stored_key' | 'none'
  credential_masked: string | null
  models: DiscoveredModel[]
  total: number
  latency_ms: number
  warning: string | null
  warning_code: DiscoverModelsWarningCode | null
  upstream_error: string | null
}

export interface DiscoverModelsDraftPayload {
  protocol: Provider['protocol']
  vendor?: string
  base_url?: string
  api_key?: string
  request_headers?: ProviderRequestHeader[]
  provider_id?: string
  timeout_seconds?: number
}

export interface RouteGroupMember {
  id?: string
  provider_id: string
  provider_slug?: string
  provider_name?: string
  model_id: string
  weight: number
  position: number
  enabled: boolean
}

export interface RouteGroup {
  id: string
  name: string
  slug: string
  description: string
  strategy: 'priority' | 'weighted' | 'round_robin'
  enabled: boolean
  semantic_pii_enabled: boolean
  members: RouteGroupMember[]
  created_at: string
  updated_at: string
}

export interface ApiKeyItem {
  id: string
  workspace_id: string | null
  created_by: string | null
  name: string
  key_prefix: string
  enabled: boolean
  allowed_groups: string[]
  rate_limit_rpm: number
  semantic_pii_enabled: boolean
  total_requests: number
  total_tokens: number
  last_used_at: string | null
  created_at: string
  raw_key?: string
}

export interface RedactionConfig {
  enabled: boolean
  fail_closed: boolean
  ttl_seconds: number
  semantic_pii_url: string
  active_mappings: number
  cache_hits: number
  cache_misses: number
  cache_entries: number
  rules_version: string
}

export interface RedactionRule {
  id: string
  name: string
  category:
    | 'secret'
    | 'personal'
    | 'network'
    | 'crypto'
    | 'email'
    | 'phone'
    | 'ip'
    | 'custom'
  pattern: string
  placeholder_prefix: string
  validator: string
  enabled: boolean
  is_builtin: boolean
  description: string
}

export interface RedactionMatch {
  rule_name: string
  category: string
  placeholder: string
  original_preview: string
  layer?: string
}

export interface RedactionTestResult {
  original: string
  redacted: string
  restored: string
  redaction_count: number
  cache_hit: boolean
  semantic_used: boolean
  matches: RedactionMatch[]
}

export interface RequestAttemptItem {
  id: string
  attempt_index: number
  provider_slug: string
  provider_name: string
  model_id: string
  status: string
  http_status: number
  latency_ms: number
  error_type: string | null
  error_message: string | null
  created_at: string
}

export type PromptPartKind =
  | 'system'
  | 'tools'
  | 'skills'
  | 'memory'
  | 'files'
  | 'results'
  | 'chat'
  | 'upstream'

export interface PromptBreakdownItem {
  name: string
  tag?: string
  tokens: number
  n: number
  role?: string
  preview?: string
}

export type PromptPartItem = PromptBreakdownItem

export interface PromptBreakdownPart {
  kind: PromptPartKind
  tokens: number
  items: PromptBreakdownItem[]
}

export type PromptPart = PromptBreakdownPart

export interface PromptBreakdown {
  tokens: number
  window: number
  turns: number
  parts: PromptBreakdownPart[]
}

export interface TurnInputItem {
  role: string
  name?: string | null
  tool_call_id?: string | null
  preview: string
  tokens: number
}

export interface TurnToolCallItem {
  id?: string | null
  name: string
  arguments_preview: string
}

export interface TurnSummary {
  input_delta: TurnInputItem[]
  output_preview: string
  reasoning_preview?: string | null
  tool_calls: TurnToolCallItem[]
  finish_reason?: string | null
  message_count: number
  tool_definition_count: number
}

export interface GatewayRequestItem {
  id: string
  workspace_id: string | null
  api_key_name: string
  session_id: string
  agent_name: string
  requested_model: string
  resolved_group: string | null
  final_provider_slug: string | null
  final_model: string | null
  stream: boolean
  status: string
  http_status: number
  redaction_count: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  context_window: number
  prompt_breakdown: PromptBreakdown | null
  latency_ms: number
  ttft_ms: number | null
  tps: number | null
  error_message: string | null
  created_at: string
  attempts: RequestAttemptItem[]
  trace_id?: string | null
  span_id?: string | null
  parent_span_id?: string | null
  reply_id?: string | null
  turn_summary?: TurnSummary | null
}

export interface UsageSeriesPoint {
  bucket: string
  requests: number
  failed: number
  prompt_tokens: number
  completion_tokens: number
  cache_read_tokens: number
  total_tokens: number
}

export interface UsageRequestsSummary {
  total_requests: number
  succeeded: number
  failed: number
  blocked: number
  retried: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  cache_hit_rate: number | null
  total_redactions: number
  avg_latency_ms: number
  avg_ttft_ms: number | null
  avg_tps: number | null
}

export interface UsageFilterOptions {
  providers: string[]
  models: string[]
  api_keys: string[]
  agents: string[]
}

export interface UsageRequestsPage {
  period: string
  page: number
  page_size: number
  total: number
  items: GatewayRequestItem[]
  summary: UsageRequestsSummary
  bucket_unit: string
  series: UsageSeriesPoint[]
  filters: UsageFilterOptions
}

export interface UsageRequestsQuery {
  period?: string
  status?: string
  provider?: string
  model?: string
  api_key?: string
  agent?: string
  session_id?: string
  workspace_id?: string
  search?: string
  page?: number
  page_size?: number
}

export interface ContextTurnPoint {
  request_id: string
  created_at: string
  prompt_tokens: number
  completion_tokens: number
  cache_read_tokens: number
  cache_write_tokens: number
  context_window: number
  fill_ratio: number
  health: 'healthy' | 'filling' | 'near_full' | string
  model: string
  provider_slug: string | null
  status: string
  latency_ms: number
  prompt_breakdown: PromptBreakdown | null
  trace_id?: string | null
  span_id?: string | null
  parent_span_id?: string | null
  reply_id?: string | null
  ttft_ms?: number | null
  tps?: number | null
  redaction_count?: number
  attempt_count?: number
  error_message?: string | null
  turn_summary?: TurnSummary | null
}

export interface TraceSpanItem {
  span_id: string
  parent_span_id: string | null
  operation: 'invoke_agent' | 'chat' | 'execute_tool' | 'gateway_request' | 'attempt' | string
  name: string
  status: string
  start_time_ms: number
  end_time_ms: number
  duration_ms: number
  gateway_request_id: string | null
  model: string | null
  provider_slug: string | null
  prompt_tokens: number
  completion_tokens: number
  cache_read_tokens: number
  ttft_ms: number | null
  tps: number | null
  redaction_count: number
  attributes: Record<string, unknown>
  turn_summary: TurnSummary | null
}

export interface UsageTraceSummary {
  trace_id: string
  synthetic: boolean
  session_id: string
  agent_name: string
  reply_id: string | null
  started_at: string
  duration_ms: number
  status: 'ok' | 'error'
  span_count: number
  llm_calls: number
  tool_calls: number
  total_tokens: number
  prompt_tokens: number
  completion_tokens: number
  cache_read_tokens: number
  models: string[]
  tool_names: string[]
  user_preview: string
  output_preview: string
  latest_request_id: string | null
  spans: TraceSpanItem[]
}

export interface UsageTracesResponse {
  period: string
  total_traces: number
  total_spans: number
  total_llm_calls: number
  total_tool_calls: number
  error_traces: number
  avg_duration_ms: number
  traces: UsageTraceSummary[]
}

export interface UsageTracesQuery {
  period?: '24h' | '7d' | '30d' | 'all' | string
  session_id?: string
  agent?: string
  status?: 'all' | 'ok' | 'error' | string
  workspace_id?: string
  search?: string
  limit?: number
}

export interface AgentScoreDimension {
  key: 'cache' | 'lean' | 'pace' | 'reliable'
  points: number
  most: number
}

export interface AgentTag {
  key: string
  tone: 'good' | 'warn' | 'info'
  value: number
}

export interface AgentEvaluation {
  agent: string
  requests: number
  sessions: number
  calls: number
  errors: number
  median_prompt: number
  p90_prompt: number
  baseline: number
  growth: number
  window: number
  cache_hit_rate: number | null
  peak_fill: number
  compacts: number
  mcp_tokens: number
  shares: Record<string, number>
  score: number
  grade: 'excellent' | 'good' | 'fair' | 'needs_care'
  scores: AgentScoreDimension[]
  tags: AgentTag[]
  models: string[]
  latest_request_id: string | null
  latest_session_id: string | null
  latest_time: string | null
}

export interface ContextSession {
  session_id: string
  agent_name: string
  api_key_name: string
  latest_request_id: string
  latest_model: string
  latest_provider_slug: string | null
  request_count: number
  compacts?: number
  latest_prompt_tokens: number
  peak_prompt_tokens: number
  context_window: number
  fill_ratio: number
  peak_fill_ratio: number
  health: 'healthy' | 'filling' | 'near_full' | string
  headroom_turns: number | null
  cache_hit_rate: number | null
  total_cache_read: number
  total_prompt_tokens: number
  last_active_at: string
  latest_breakdown: PromptBreakdown | null
  series: ContextTurnPoint[]
}

export interface UsageContextResponse {
  period: string
  total_sessions: number
  healthy_sessions: number
  filling_sessions: number
  near_full_sessions: number
  avg_fill_ratio: number
  overall_cache_hit_rate: number | null
  agents?: AgentEvaluation[]
  sessions: ContextSession[]
}

export interface OverviewStats {
  providers_total: number
  providers_enabled: number
  groups_total: number
  keys_total: number
  keys_enabled: number
  requests_total: number
  requests_succeeded: number
  requests_failed: number
  total_tokens: number
  total_redactions: number
  avg_latency_ms: number
  masking_enabled: boolean
  gateway_mode: string
  gateway_data_plane_url: string
}

export interface PlaygroundResult {
  request_id: string
  provider_slug: string
  model_id: string
  resolved_group: string | null
  redaction_count: number
  redaction_cache_hits?: number
  redaction_cache_misses?: number
  semantic_pii_used?: boolean
  redacted_messages: Array<{ role: string; content: string }>
  redaction_matches: RedactionMatch[]
  attempts: Array<{
    attempt_index: number
    provider_slug: string
    provider_name: string
    model_id: string
    status: string
    http_status: number
    latency_ms: number
    error_message: string | null
  }>
  response: {
    choices?: Array<{
      message?: {
        role?: string
        content?: string
      }
    }>
    usage?: {
      prompt_tokens?: number
      completion_tokens?: number
      total_tokens?: number
    }
  }
  latency_ms: number
}

export interface PlatformMailAccountSummary {
  id: string
  code: string
  name: string
  email: string
  host: string
  port: number
  is_default: boolean
}

export interface AlertConfig {
  enabled: boolean
  mail_account_id: string | null
  to_emails: string[]
  cooldown_minutes: number
  alert_on_failover: boolean
  alert_on_all_failed: boolean
  alert_on_low_balance: boolean
  available_mail_accounts: PlatformMailAccountSummary[]
}

export interface AlertLogItem {
  id: string
  event_type: string
  severity: string
  subject: string
  message: string
  recipients: string[]
  status: string
  error_message: string | null
  created_at: string
}

function buildUsageSearchParams(q: UsageRequestsQuery): URLSearchParams {
  const sp = new URLSearchParams()
  if (q.period) sp.set('period', q.period)
  if (q.status && q.status !== 'all') sp.set('status', q.status)
  if (q.provider) sp.set('provider', q.provider)
  if (q.model) sp.set('model', q.model)
  if (q.api_key) sp.set('api_key', q.api_key)
  if (q.agent) sp.set('agent', q.agent)
  if (q.session_id) sp.set('session_id', q.session_id)
  if (q.workspace_id) sp.set('workspace_id', q.workspace_id)
  if (q.search) sp.set('search', q.search)
  if (q.page) sp.set('page', String(q.page))
  if (q.page_size) sp.set('page_size', String(q.page_size))
  return sp
}

export const gatewayApi = {
  getOverview: () => apiRequest<OverviewStats>('/gateway/overview'),

  getVendorCatalog: () => apiRequest<VendorCatalogResponse>('/gateway/vendor-catalog'),
  discoverModelsDraft: (data: DiscoverModelsDraftPayload, signal?: AbortSignal) =>
    apiRequest<DiscoverModelsResponse>('/gateway/providers/discover-models', {
      method: 'POST',
      body: data,
      signal,
    }),
  discoverProviderModels: (providerId: string, signal?: AbortSignal) =>
    apiRequest<DiscoverModelsResponse>(`/gateway/providers/${providerId}/models/discover`, {
      method: 'POST',
      signal,
    }),

  listProviders: () => apiRequest<Provider[]>('/gateway/providers'),
  createProvider: (data: Record<string, unknown>) =>
    apiRequest<Provider>('/gateway/providers', { method: 'POST', body: data }),
  updateProvider: (id: string, data: Record<string, unknown>) =>
    apiRequest<Provider>(`/gateway/providers/${id}`, { method: 'PUT', body: data }),
  deleteProvider: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/gateway/providers/${id}`, { method: 'DELETE' }),
  testProvider: (id: string) =>
    apiRequest<{
      ok: boolean
      latency_ms: number
      model: string
      preview?: string
      error?: string
    }>(`/gateway/providers/${id}/test`, { method: 'POST' }),
  addProviderKey: (
    providerId: string,
    data: {
      label: string
      api_key: string
      enabled?: boolean
      weight?: number
      request_headers?: ProviderRequestHeader[]
      balance_request_headers?: ProviderRequestHeader[]
      balance_url?: string
      balance_path?: string
      balance_method?: 'GET' | 'POST'
      balance_token?: string
      low_balance_threshold?: number | null
    },
  ) =>
    apiRequest<ProviderKeyItem>(`/gateway/providers/${providerId}/keys`, {
      method: 'POST',
      body: data,
    }),
  updateProviderKey: (
    providerId: string,
    keyId: string,
    data: Record<string, unknown>,
  ) =>
    apiRequest<ProviderKeyItem>(`/gateway/providers/${providerId}/keys/${keyId}`, {
      method: 'PUT',
      body: data,
    }),
  deleteProviderKey: (providerId: string, keyId: string) =>
    apiRequest<{ deleted: boolean }>(`/gateway/providers/${providerId}/keys/${keyId}`, {
      method: 'DELETE',
    }),
  queryProviderBalance: (providerId: string) =>
    apiRequest<{
      provider_id: string
      results: Array<{
        key_id: string
        label: string
        api_key_masked: string
        ok: boolean
        balance?: string
        numeric?: number
        detail?: string
        error?: string
        low_balance_triggered?: boolean
      }>
      provider: Provider
    }>(`/gateway/providers/${providerId}/balance`, { method: 'POST' }),
  checkProviderBalance: (providerId: string) =>
    apiRequest<{
      provider_id: string
      results: Array<{
        key_id: string
        label: string
        api_key_masked: string
        ok: boolean
        balance?: string
        numeric?: number
        detail?: string
        error?: string
        low_balance_triggered?: boolean
      }>
      provider: Provider
    }>(`/gateway/providers/${providerId}/balance`, { method: 'POST' }),
  queryProviderKeyBalance: (providerId: string, keyId: string) =>
    apiRequest<{
      key_id: string
      ok: boolean
      balance?: string
      numeric?: number
      detail?: string
      error?: string
      low_balance_triggered?: boolean
      key: ProviderKeyItem
    }>(`/gateway/providers/${providerId}/keys/${keyId}/balance`, { method: 'POST' }),
  checkSingleKeyBalance: (providerId: string, keyId: string) =>
    apiRequest<{
      key_id: string
      ok: boolean
      balance?: string
      numeric?: number
      detail?: string
      error?: string
      low_balance_triggered?: boolean
      key: ProviderKeyItem
    }>(`/gateway/providers/${providerId}/keys/${keyId}/balance`, { method: 'POST' }),

  listGroups: () => apiRequest<RouteGroup[]>('/gateway/groups'),
  createGroup: (data: Record<string, unknown>) =>
    apiRequest<RouteGroup>('/gateway/groups', { method: 'POST', body: data }),
  updateGroup: (id: string, data: Record<string, unknown>) =>
    apiRequest<RouteGroup>(`/gateway/groups/${id}`, { method: 'PUT', body: data }),
  deleteGroup: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/gateway/groups/${id}`, { method: 'DELETE' }),

  listKeys: (workspaceId?: string) => {
    const qs = workspaceId ? `?workspace_id=${encodeURIComponent(workspaceId)}` : ''
    return apiRequest<ApiKeyItem[]>(`/gateway/keys${qs}`)
  },
  createKey: (data: Record<string, unknown>) =>
    apiRequest<ApiKeyItem>('/gateway/keys', { method: 'POST', body: data }),
  updateKey: (id: string, data: Record<string, unknown>) =>
    apiRequest<ApiKeyItem>(`/gateway/keys/${id}`, { method: 'PUT', body: data }),
  deleteKey: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/gateway/keys/${id}`, { method: 'DELETE' }),

  getMaskingConfig: () => apiRequest<RedactionConfig>('/gateway/masking/config'),
  updateMaskingConfig: (data: Partial<RedactionConfig>) =>
    apiRequest<RedactionConfig>('/gateway/masking/config', {
      method: 'PUT',
      body: data,
    }),
  clearMaskingCache: () =>
    apiRequest<{ cleared: boolean }>('/gateway/masking/cache/clear', {
      method: 'POST',
    }),
  listMaskingRules: () => apiRequest<RedactionRule[]>('/gateway/masking/rules'),
  createMaskingRule: (data: Record<string, unknown>) =>
    apiRequest<RedactionRule>('/gateway/masking/rules', { method: 'POST', body: data }),
  updateMaskingRule: (id: string, data: Record<string, unknown>) =>
    apiRequest<RedactionRule>(`/gateway/masking/rules/${id}`, {
      method: 'PUT',
      body: data,
    }),
  deleteMaskingRule: (id: string) =>
    apiRequest<{ deleted: boolean }>(`/gateway/masking/rules/${id}`, {
      method: 'DELETE',
    }),
  testMasking: (
    text: string,
    sessionOrSemantic: string | boolean = 'sandbox-session',
    useSemantic = false,
  ) => {
    const session_id =
      typeof sessionOrSemantic === 'string' ? sessionOrSemantic : 'sandbox-session'
    const use_semantic_pii =
      typeof sessionOrSemantic === 'boolean' ? sessionOrSemantic : useSemantic
    return apiRequest<RedactionTestResult>('/gateway/masking/test', {
      method: 'POST',
      body: { text, session_id, use_semantic_pii },
    })
  },

  listUsageRequests: (q: UsageRequestsQuery = {}) => {
    const qs = buildUsageSearchParams(q).toString()
    return apiRequest<UsageRequestsPage>(`/gateway/usage/requests${qs ? `?${qs}` : ''}`)
  },
  queryRequests: (q: UsageRequestsQuery = {}) => {
    const qs = buildUsageSearchParams(q).toString()
    return apiRequest<UsageRequestsPage>(`/gateway/usage/requests${qs ? `?${qs}` : ''}`)
  },
  exportUsageRequestsCsv: async (q: UsageRequestsQuery = {}) => {
    const qs = buildUsageSearchParams(q).toString()
    const token = useAuthStore.getState().accessToken
    const resp = await fetch(
      `${API_BASE_URL}/gateway/usage/requests/export${qs ? `?${qs}` : ''}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      },
    )
    if (!resp.ok) {
      throw new Error(`CSV export failed (HTTP ${resp.status})`)
    }
    const blob = await resp.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `synapse-gateway-requests-${q.period || '7d'}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  },
  getUsageContext: (
    periodOrParams:
      | string
      | { period?: string; search?: string; workspace_id?: string } = '7d',
    search = '',
    workspaceId?: string,
  ) => {
    const params =
      typeof periodOrParams === 'string'
        ? { period: periodOrParams, search, workspace_id: workspaceId }
        : periodOrParams
    const sp = new URLSearchParams({ period: params.period || '7d' })
    if (params.search) sp.set('search', params.search)
    if (params.workspace_id) sp.set('workspace_id', params.workspace_id)
    return apiRequest<UsageContextResponse>(`/gateway/usage/context?${sp.toString()}`)
  },
  getUsageTraces: (q: UsageTracesQuery = {}) => {
    const sp = new URLSearchParams()
    if (q.period) sp.set('period', q.period)
    if (q.session_id) sp.set('session_id', q.session_id)
    if (q.agent) sp.set('agent', q.agent)
    if (q.status && q.status !== 'all') sp.set('status', q.status)
    if (q.workspace_id) sp.set('workspace_id', q.workspace_id)
    if (q.search) sp.set('search', q.search)
    if (q.limit != null) sp.set('limit', String(q.limit))
    const qs = sp.toString()
    return apiRequest<UsageTracesResponse>(`/gateway/usage/traces${qs ? `?${qs}` : ''}`)
  },

  playgroundChat: (data: {
    model: string
    message: string
    system_prompt?: string
    session_id?: string
    agent_name?: string
    api_key?: string
    workspace_id?: string | null
  }) =>
    apiRequest<PlaygroundResult>('/gateway/playground/chat', {
      method: 'POST',
      body: data,
    }),

  getAlertConfig: () => apiRequest<AlertConfig>('/gateway/alerts/config'),
  updateAlertConfig: (data: Record<string, unknown>) =>
    apiRequest<AlertConfig>('/gateway/alerts/config', { method: 'PUT', body: data }),
  testAlertEmail: () =>
    apiRequest<{ ok: boolean; status?: string; error?: string }>('/gateway/alerts/test', {
      method: 'POST',
    }),
  listAlertLogs: (limit = 50) =>
    apiRequest<AlertLogItem[]>(`/gateway/alerts/logs?limit=${limit}`),
}

export const api = gatewayApi
export const API_BASE = API_BASE_URL
export type UsageRequestsParams = UsageRequestsQuery
export type GatewayRequestLog = GatewayRequestItem
export type UsageContextData = UsageContextResponse
