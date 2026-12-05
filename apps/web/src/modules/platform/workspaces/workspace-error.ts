import { ApiError } from '@/lib/api-client'

export type WorkspaceRecoveryKind =
  | 'access_revoked'
  | 'resource_unavailable'
  | 'workspace_inactive'
  | 'context_invalid'
  | 'context_unverified'

export interface WorkspaceRecoveryClassification {
  kind: WorkspaceRecoveryKind
  shouldPurgeWorkspaceCache: boolean
  shouldClearRecentWorkspace: boolean
  shouldInvalidateWorkspacesList: boolean
  retryable: boolean
}

export function classifyWorkspaceError(
  error: unknown,
): WorkspaceRecoveryClassification {
  if (error instanceof ApiError) {
    if (error.isNetworkError || error.status === 0 || error.status >= 500) {
      return {
        kind: 'context_unverified',
        shouldPurgeWorkspaceCache: false,
        shouldClearRecentWorkspace: false,
        shouldInvalidateWorkspacesList: false,
        retryable: true,
      }
    }

    if (
      error.status === 403 &&
      (error.code === 'WORKSPACE_MEMBERSHIP_REQUIRED' ||
        error.code === 'MEMBERSHIP_INACTIVE' ||
        error.code === 'USER_FORBIDDEN')
    ) {
      return {
        kind: 'access_revoked',
        shouldPurgeWorkspaceCache: true,
        shouldClearRecentWorkspace: true,
        shouldInvalidateWorkspacesList: true,
        retryable: false,
      }
    }

    if (error.status === 404 || error.code === 'WORKSPACE_NOT_FOUND') {
      return {
        kind: 'resource_unavailable',
        shouldPurgeWorkspaceCache: true,
        shouldClearRecentWorkspace: true,
        shouldInvalidateWorkspacesList: true,
        retryable: false,
      }
    }

    if (error.status === 409 || error.code === 'WORKSPACE_INACTIVE') {
      return {
        kind: 'workspace_inactive',
        shouldPurgeWorkspaceCache: false,
        shouldClearRecentWorkspace: false,
        shouldInvalidateWorkspacesList: true,
        retryable: false,
      }
    }

    if (
      error.status === 400 ||
      error.status === 422 ||
      error.code === 'WORKSPACE_CONTEXT_REQUIRED' ||
      error.code === 'CONTEXT_MISMATCH'
    ) {
      return {
        kind: 'context_invalid',
        shouldPurgeWorkspaceCache: true,
        shouldClearRecentWorkspace: false,
        shouldInvalidateWorkspacesList: false,
        retryable: false,
      }
    }
  }

  return {
    kind: 'context_unverified',
    shouldPurgeWorkspaceCache: false,
    shouldClearRecentWorkspace: false,
    shouldInvalidateWorkspacesList: false,
    retryable: true,
  }
}
