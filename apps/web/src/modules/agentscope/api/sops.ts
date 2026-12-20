import { apiRequest } from '@/lib/api-client'
import { createClientRequestId } from './request-meta'

export type SOPScope = 'personal' | 'workspace'
export type VerifierKind = 'none' | 'agent' | 'human'
export type WorkspaceGrain = 'run' | 'per_session_key'
export type SOPPhase =
  | 'pending'
  | 'running'
  | 'waiting_human'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type SOPStepStatus =
  | 'pending'
  | 'running'
  | 'waiting_human'
  | 'approved'
  | 'rejected'
  | 'failed'
  | 'skipped'

export interface SOPStepSpec {
  id: string
  subject: string
  description: string
  executor_agent_id: string
  executor_session_key: string
  verifier_kind: VerifierKind
  verifier_agent_id?: string | null
  verifier_session_key: string
  verifier_criteria: string
  max_attempts: number
}

export interface SOPPublic {
  id: string
  tenant_id: string
  workspace_id: string
  owner_user_id: string
  owner_display_name: string
  scope: SOPScope
  name: string
  description: string
  workspace_grain: WorkspaceGrain
  steps: SOPStepSpec[]
  status: string
  version: number
  can_edit: boolean
  can_delete: boolean
  created_at: string
  updated_at: string
}

export interface SOPStepState {
  step_id: string
  subject: string
  verifier_kind: VerifierKind
  executor_agent_id: string
  verifier_agent_id?: string | null
  status: SOPStepStatus
  attempts: number
  max_attempts: number
  output: string
  verdict: 'pending' | 'approved' | 'rejected'
  verdict_comment: string
  session_id?: string | null
  verifier_session_id?: string | null
  error?: string | null
  started_at?: string | null
  finished_at?: string | null
}

export interface SOPRunPublic {
  id: string
  sop_id: string
  sop_name: string
  owner_user_id: string
  owner_display_name: string
  title: string
  input_text: string
  credential_id?: string | null
  model?: string | null
  phase: SOPPhase
  current_step_index: number
  steps_state: SOPStepState[]
  final_output?: string | null
  last_error?: string | null
  started_at?: string | null
  finished_at?: string | null
  created_at: string
  updated_at: string
}

export interface SOPCreateRequest {
  name: string
  description: string
  scope: SOPScope
  workspace_grain: WorkspaceGrain
  steps: SOPStepSpec[]
}

export function sopApi(workspaceId: string) {
  const req = <T>(path: string, args?: Parameters<typeof apiRequest<T>>[1]) =>
    apiRequest<T>(`/ai/sops${path}`, {
      ...args,
      workspaceId,
      headers: {
        'X-Request-ID': createClientRequestId(),
        ...(args?.headers ?? {}),
      },
    })

  return {
    list: (scope?: SOPScope) =>
      req<{ items: SOPPublic[] }>('', { query: { scope } }),
    get: (sopId: string) => req<SOPPublic>(`/${sopId}`),
    create: (body: SOPCreateRequest) =>
      req<SOPPublic>('', { method: 'POST', body }),
    update: (sopId: string, body: Partial<SOPCreateRequest>) =>
      req<SOPPublic>(`/${sopId}`, { method: 'PATCH', body }),
    remove: (sopId: string) => req<void>(`/${sopId}`, { method: 'DELETE' }),
    listRuns: (sopId: string) =>
      req<{ items: SOPRunPublic[] }>(`/${sopId}/runs`),
    getRun: (runId: string) => req<SOPRunPublic>(`/runs/${runId}`),
    startRun: (
      sopId: string,
      body: {
        title?: string
        input_text: string
        credential_id?: string | null
        model?: string | null
      },
    ) => req<SOPRunPublic>(`/${sopId}/runs`, { method: 'POST', body }),
    submitVerdict: (
      runId: string,
      body: { approved: boolean; comment: string },
    ) => req<SOPRunPublic>(`/runs/${runId}/verdict`, { method: 'POST', body }),
    cancelRun: (runId: string) =>
      req<SOPRunPublic>(`/runs/${runId}/cancel`, { method: 'POST' }),
    deleteRun: (runId: string) =>
      req<void>(`/runs/${runId}`, { method: 'DELETE' }),
  }
}
