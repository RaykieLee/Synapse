import { apiRequest } from '@/lib/api-client'

export type IdentityCapability = 'login' | 'sync' | 'all'
export type SyncMode = 'preview' | 'apply'

export interface SocialClient {
  id: string
  tenant_id: string
  name: string
  social_type: string
  user_type: string
  client_id: string
  client_secret: string | null
  agent_id: string | null
  is_active: boolean
  remark: string | null
  code: string | null
  protocol: string
  issuer: string | null
  discovery_url: string | null
  redirect_uri: string | null
  frontend_login_url: string | null
  scopes: string
  login_enabled: boolean
  auto_provision: boolean
  required_source: string | null
  claim_mapping: Record<string, unknown>
  sync_client_id: string | null
  sync_client_secret: string | null
  sync_use_login_credentials: boolean
  sync_enabled: boolean
  sync_schedule_enabled: boolean
  sync_interval_seconds: number
  last_sync_at: string | null
  last_sync_status: string | null
  created_at?: string | null
  updated_at?: string | null
}

export type SocialClientInput = Omit<
  SocialClient,
  | 'id'
  | 'tenant_id'
  | 'last_sync_at'
  | 'last_sync_status'
  | 'created_at'
  | 'updated_at'
> & { current_password?: string }

export interface IdentityPage<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface SocialClientQuery {
  page?: number
  page_size?: number
  keyword?: string
  social_type?: string
  login_enabled?: boolean
  sync_enabled?: boolean
  sync_schedule_enabled?: boolean
  last_sync_status?: string
}

export interface IdentityCheckResult {
  ok: boolean
  code: string
  message: string
}

export interface IdentityTestResult {
  login?: IdentityCheckResult
  sync?: IdentityCheckResult
  [key: string]: unknown
}

export interface SyncRun {
  id: string
  connection_id: string
  mode: SyncMode | 'retry'
  status: string
  stage: string | null
  preview_id: string | null
  stats_json?: Record<string, unknown> | null
  error_code?: string | null
  error_message?: string | null
  attempts?: number
  created_at: string
  started_at: string | null
  completed_at: string | null
}

export interface SyncRunItem {
  object_type: string
  external_id: string
  display_name: string | null
  internal_id: string | null
  action: string
  status: string
  reason_code: string | null
  message: string | null
  before_json: Record<string, unknown> | null
  after_json: Record<string, unknown> | null
}

export interface ExternalIdentityAccount {
  id: string
  connection_id: string
  connection_name: string
  object_type: string
  external_id: string
  internal_id: string | null
  identity_id: string | null
  user_no: string | null
  external_username: string | null
  email: string | null
  display_name: string | null
  external_enabled: boolean | null
  status: string
  reason_code: string | null
  last_seen_at: string | null
  last_login_at: string | null
  local_user_name: string | null
  local_user_email: string | null
}

export interface ExternalIdentityQuery {
  connection_id?: string
  keyword?: string
  status?: string
  page?: number
  page_size?: number
}

export function listSocialClients(
  query: SocialClientQuery = {}
): Promise<IdentityPage<SocialClient>> {
  return apiRequest<IdentityPage<SocialClient>>('/social/clients', {
    query: { ...query },
  })
}

export function getSocialClient(connectionId: string): Promise<SocialClient> {
  return apiRequest<SocialClient>(`/social/clients/${connectionId}`)
}

export function createSocialClient(
  body: SocialClientInput
): Promise<SocialClient> {
  return apiRequest<SocialClient>('/social/clients', {
    method: 'POST',
    body,
  })
}

export function updateSocialClient(
  connectionId: string,
  body: Partial<SocialClientInput>
): Promise<SocialClient> {
  return apiRequest<SocialClient>(`/social/clients/${connectionId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteSocialClient(connectionId: string): Promise<void> {
  return apiRequest<void>(`/social/clients/${connectionId}`, {
    method: 'DELETE',
  })
}

export function testSocialClient(
  connectionId: string,
  capability: IdentityCapability
): Promise<IdentityTestResult> {
  return apiRequest<IdentityTestResult>(
    `/social/clients/${connectionId}/test`,
    { method: 'POST', body: { capability } }
  )
}

export function listSyncRuns(
  connectionId: string,
  query: { page?: number; page_size?: number } = {}
): Promise<IdentityPage<SyncRun>> {
  return apiRequest<IdentityPage<SyncRun>>(
    `/social/clients/${connectionId}/sync-runs`,
    { query }
  )
}

export function getSyncRun(
  connectionId: string,
  runId: string
): Promise<SyncRun> {
  return apiRequest<SyncRun>(
    `/social/clients/${connectionId}/sync-runs/${runId}`
  )
}

export function listSyncRunItems(
  connectionId: string,
  runId: string,
  query: { page?: number; page_size?: number } = {}
): Promise<IdentityPage<SyncRunItem>> {
  return apiRequest<IdentityPage<SyncRunItem>>(
    `/social/clients/${connectionId}/sync-runs/${runId}/items`,
    { query }
  )
}

export function createSyncRun(
  connectionId: string,
  body: { mode: SyncMode; idempotency_key: string; preview_id?: string }
): Promise<SyncRun> {
  return apiRequest<SyncRun>(`/social/clients/${connectionId}/sync-runs`, {
    method: 'POST',
    body,
  })
}

export function retrySyncRun(
  connectionId: string,
  runId: string,
  idempotencyKey: string
): Promise<SyncRun> {
  return apiRequest<SyncRun>(
    `/social/clients/${connectionId}/sync-runs/${runId}/retry`,
    { method: 'POST', query: { idempotency_key: idempotencyKey } }
  )
}

export function listExternalAccounts(
  query: ExternalIdentityQuery = {}
): Promise<IdentityPage<ExternalIdentityAccount>> {
  return apiRequest<IdentityPage<ExternalIdentityAccount>>(
    '/social/external-accounts',
    { query: { ...query } }
  )
}

export function bindExternalAccount(
  accountId: string,
  body: { user_id: string; current_password?: string }
): Promise<ExternalIdentityAccount> {
  return apiRequest<ExternalIdentityAccount>(
    `/social/external-accounts/${accountId}/bind`,
    { method: 'POST', body }
  )
}

export function unbindExternalAccount(
  accountId: string
): Promise<ExternalIdentityAccount | void> {
  return apiRequest<ExternalIdentityAccount | void>(
    `/social/external-accounts/${accountId}/unbind`,
    { method: 'POST' }
  )
}
