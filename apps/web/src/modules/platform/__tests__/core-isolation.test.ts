import { describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  isAuthExpirationError,
  isSafeRedirectPath,
  parseErrorEnvelope,
  registerUnauthorizedHandler,
  resetAuthExpirationGuard,
  triggerAuthExpirationOnce,
} from '@/lib/api-client'
import {
  actorQueryPrefix,
  synapseQueryKey,
  tenantQueryPrefix,
  workspaceQueryPrefix,
} from '@/lib/query-keys'
import { resolveWorkspaceSwitchPath } from '@/stores/context-store'
import { classifyWorkspaceError } from '@/modules/platform/workspaces/workspace-error'

describe('tenancy query keys', () => {
  it('follows canonical [synapse, actor, tenant, workspace, resource, ...params] structure', () => {
    expect(
      synapseQueryKey('u-1', 't-1', 'w-1', 'items', { b: 2, a: 1 }),
    ).toEqual(['synapse', 'u-1', 't-1', 'w-1', 'items', { a: 1, b: 2 }])

    expect(synapseQueryKey('u-1', 't-1', null, 'menus-me')).toEqual([
      'synapse',
      'u-1',
      't-1',
      'tenant',
      'menus-me',
    ])

    expect(actorQueryPrefix('u-1')).toEqual(['synapse', 'u-1'])
    expect(tenantQueryPrefix('u-1', 't-1')).toEqual(['synapse', 'u-1', 't-1'])
    expect(workspaceQueryPrefix('u-1', 't-1', 'w-1')).toEqual([
      'synapse',
      'u-1',
      't-1',
      'w-1',
    ])
  })
})

describe('api-client error parsing, safe redirects & single-flight 401', () => {
  it('parses the Synapse API error envelope cleanly', () => {
    const err = parseErrorEnvelope(400, {
      code: 'AUTH_MFA_REQUIRED',
      message: 'MFA verification required.',
      details: { mfa_challenge_token: 'tok-123' },
    })
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(400)
    expect(err.code).toBe('AUTH_MFA_REQUIRED')
    expect(err.details.mfa_challenge_token).toBe('tok-123')
  })

  it('detects 401 and defensive legacy 403 AUTH_TOKEN_INVALID', () => {
    expect(
      isAuthExpirationError(
        new ApiError({
          status: 401,
          code: 'AUTH_TOKEN_INVALID',
          message: 'Invalid',
        }),
      ),
    ).toBe(true)

    expect(
      isAuthExpirationError(
        new ApiError({
          status: 403,
          code: 'AUTH_TOKEN_INVALID',
          message: 'Legacy invalid',
        }),
      ),
    ).toBe(true)

    expect(
      isAuthExpirationError(
        new ApiError({
          status: 403,
          code: 'USER_FORBIDDEN',
          message: 'Forbidden',
        }),
      ),
    ).toBe(false)

    expect(
      isAuthExpirationError(
        new ApiError({
          status: 502,
          code: 'UPSTREAM_AUTH_FAILED',
          message: 'Upstream provider rejected credentials',
        }),
      ),
    ).toBe(false)
  })

  it('deduplicates concurrent 401 expiration triggers via single-flight guard', async () => {
    resetAuthExpirationGuard()
    const handler = vi.fn()
    registerUnauthorizedHandler(handler)

    expect(triggerAuthExpirationOnce()).toBe(true)
    expect(triggerAuthExpirationOnce()).toBe(false)
    expect(triggerAuthExpirationOnce()).toBe(false)
    expect(handler).toHaveBeenCalledTimes(1)

    await Promise.resolve()
    registerUnauthorizedHandler(null)
  })

  it('validates safe relative redirect paths', () => {
    expect(isSafeRedirectPath('/dashboard')).toBe(true)
    expect(isSafeRedirectPath('/w/abc/items?page=2')).toBe(true)
    expect(isSafeRedirectPath('//evil.com')).toBe(false)
    expect(isSafeRedirectPath('https://evil.com')).toBe(false)
    expect(isSafeRedirectPath('/auth/login')).toBe(false)
    expect(isSafeRedirectPath('/\\evil')).toBe(false)
  })
})

describe('workspace switching and error recovery classification', () => {
  it('drops detail IDs when switching workspaces and keeps tenant routes in place', () => {
    expect(resolveWorkspaceSwitchPath('/w/old-ws/items/item-99', 'new-ws')).toBe(
      '/w/new-ws/items',
    )
    expect(resolveWorkspaceSwitchPath('/w/old-ws/items', 'new-ws')).toBe(
      '/w/new-ws/items',
    )
    expect(resolveWorkspaceSwitchPath('/w/old-ws', 'new-ws')).toBe('/w/new-ws')
    expect(resolveWorkspaceSwitchPath('/dashboard', 'new-ws')).toBeNull()
    expect(resolveWorkspaceSwitchPath('/system/users', 'new-ws')).toBeNull()
  })

  it('classifies every workspace error code per UX spec §3.5', () => {
    expect(
      classifyWorkspaceError(
        new ApiError({
          status: 403,
          code: 'WORKSPACE_MEMBERSHIP_REQUIRED',
          message: 'No access',
        }),
      ),
    ).toMatchObject({
      kind: 'access_revoked',
      shouldPurgeWorkspaceCache: true,
      shouldClearRecentWorkspace: true,
      shouldInvalidateWorkspacesList: true,
    })

    expect(
      classifyWorkspaceError(
        new ApiError({
          status: 403,
          code: 'MEMBERSHIP_INACTIVE',
          message: 'Inactive',
        }),
      ).kind,
    ).toBe('access_revoked')

    expect(
      classifyWorkspaceError(
        new ApiError({
          status: 404,
          code: 'WORKSPACE_NOT_FOUND',
          message: 'Not found',
        }),
      ),
    ).toMatchObject({
      kind: 'resource_unavailable',
      shouldClearRecentWorkspace: true,
    })

    expect(
      classifyWorkspaceError(
        new ApiError({
          status: 409,
          code: 'WORKSPACE_INACTIVE',
          message: 'Archived',
        }),
      ).kind,
    ).toBe('workspace_inactive')

    expect(
      classifyWorkspaceError(
        new ApiError({
          status: 400,
          code: 'CONTEXT_MISMATCH',
          message: 'Mismatch',
        }),
      ).kind,
    ).toBe('context_invalid')

    expect(
      classifyWorkspaceError(
        new ApiError({
          status: 503,
          code: 'SERVICE_UNAVAILABLE',
          message: 'Down',
        }),
      ),
    ).toMatchObject({
      kind: 'context_unverified',
      shouldClearRecentWorkspace: false,
      retryable: true,
    })
  })
})
