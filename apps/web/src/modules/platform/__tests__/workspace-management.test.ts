import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api-client'
import { translate } from '@/lib/i18n'
import { synapseQueryKey, workspaceQueryPrefix } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import {
  getRecentWorkspaceId,
  setRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import {
  createWorkspace,
  getWorkspace,
  listWorkspaceMemberCandidates,
  listWorkspaceMembers,
  listWorkspaces,
  removeWorkspaceMember,
  transferWorkspaceOwnership,
  updateWorkspace,
  upsertWorkspaceMember,
} from '@/modules/platform/api/workspaces'
import { classifyWorkspaceError } from '@/modules/platform/workspaces/workspace-error'
import {
  canArchiveWorkspace,
  canEditWorkspace,
  canManageMembers,
  canModifyWorkspaceMember,
  canRestoreWorkspace,
  canTransferOwnership,
  deriveWorkspaceSlug,
  getAssignableRoles,
  getWorkspaceErrorMessage,
  invalidateWorkspaceMutationCaches,
  isLastActiveOwner,
  isRoleDemotion,
  isValidWorkspaceSlug,
  mergeWorkspaceMembersSearch,
  mergeWorkspacesSearch,
  parseWorkspaceMembersSearch,
  parseWorkspacesSearch,
  purgeSelfRemovedWorkspace,
  workspaceDetailKey,
  workspaceMemberCandidatesPrefix,
  workspaceMembersPrefix,
  workspacesListPrefix,
} from '@/modules/platform/workspaces/workspace-helpers'

describe('workspace slug derivation and validation', () => {
  it('derives clean lowercase ASCII slugs and trims edge hyphens', () => {
    expect(deriveWorkspaceSlug('Product Engineering')).toBe(
      'product-engineering',
    )
    expect(deriveWorkspaceSlug('  Alpha & Beta --- Team 01!  ')).toBe(
      'alpha-beta-team-01',
    )
    expect(deriveWorkspaceSlug('Café Research')).toBe('cafe-research')
    expect(deriveWorkspaceSlug('纯中文空间')).toBe('')
  })

  it('validates backend WORKSPACE_SLUG_PATTERN accurately', () => {
    expect(isValidWorkspaceSlug('default')).toBe(true)
    expect(isValidWorkspaceSlug('a')).toBe(true)
    expect(isValidWorkspaceSlug('team-alpha-2026')).toBe(true)
    expect(isValidWorkspaceSlug('-leading')).toBe(false)
    expect(isValidWorkspaceSlug('trailing-')).toBe(false)
    expect(isValidWorkspaceSlug('has spaces')).toBe(false)
    expect(isValidWorkspaceSlug('')).toBe(false)
  })
})

describe('URL search parameter normalizers', () => {
  it('normalizes directory search params cleanly', () => {
    expect(parseWorkspacesSearch({})).toEqual({})
    expect(
      parseWorkspacesSearch({
        keyword: '  alpha  ',
        include_archived: 'true',
        page: '3',
        page_size: '50',
      }),
    ).toEqual({
      keyword: 'alpha',
      include_archived: true,
      page: 3,
      page_size: 50,
    })
    expect(
      parseWorkspacesSearch({
        keyword: '   ',
        include_archived: false,
        page: 1,
        page_size: 20,
      }),
    ).toEqual({})
  })

  it('normalizes members search params cleanly', () => {
    expect(parseWorkspaceMembersSearch({ status: 'all' })).toEqual({})
    expect(
      parseWorkspaceMembersSearch({
        keyword: 'alice',
        status: 'suspended',
        page: '2',
        page_size: '10',
      }),
    ).toEqual({
      keyword: 'alice',
      status: 'suspended',
      page: 2,
      page_size: 10,
    })
    expect(
      parseWorkspaceMembersSearch({ status: 'invalid', page: '-1' }),
    ).toEqual({})
  })

  it('merges and clears directory search params via property-presence checks (F-W22-1)', () => {
    const active = {
      keyword: 'alpha',
      include_archived: true,
      page: 3,
      page_size: 50 as const,
    }

    // Clearing keyword via explicit undefined drops keyword & resets page while preserving other filters
    expect(
      mergeWorkspacesSearch(active, { keyword: undefined, page: 1 }),
    ).toEqual({
      include_archived: true,
      page_size: 50,
    })

    // Toggling include_archived OFF via explicit undefined drops include_archived while preserving keyword
    expect(
      mergeWorkspacesSearch(active, { include_archived: undefined, page: 1 }),
    ).toEqual({
      keyword: 'alpha',
      page_size: 50,
    })

    // Reset filters clears keyword and include_archived cleanly
    expect(
      mergeWorkspacesSearch(active, {
        keyword: undefined,
        include_archived: undefined,
        page: 1,
      }),
    ).toEqual({
      page_size: 50,
    })

    // Updating only page preserves existing filters when keys are omitted
    expect(mergeWorkspacesSearch(active, { page: 2 })).toEqual({
      keyword: 'alpha',
      include_archived: true,
      page: 2,
      page_size: 50,
    })

    // Whitespace keyword and default page_size=20 normalize to empty object
    expect(
      mergeWorkspacesSearch(
        { keyword: 'alpha', include_archived: true },
        { keyword: '   ', include_archived: false, page: 1, page_size: 20 },
      ),
    ).toEqual({})
  })

  it('merges and clears members search params via property-presence checks (F-W22-1)', () => {
    const active = {
      keyword: 'alice@example.com',
      status: 'removed' as const,
      page: 2,
      page_size: 10 as const,
    }

    // Clearing keyword via explicit undefined drops keyword & resets page while preserving status
    expect(
      mergeWorkspaceMembersSearch(active, { keyword: undefined, page: 1 }),
    ).toEqual({
      status: 'removed',
      page_size: 10,
    })

    // Switching status to 'all' or undefined drops status while preserving keyword
    expect(
      mergeWorkspaceMembersSearch(active, { status: 'all', page: 1 }),
    ).toEqual({
      keyword: 'alice@example.com',
      page_size: 10,
    })
    expect(
      mergeWorkspaceMembersSearch(active, { status: undefined, page: 1 }),
    ).toEqual({
      keyword: 'alice@example.com',
      page_size: 10,
    })

    // Reset filters clears keyword and status cleanly
    expect(
      mergeWorkspaceMembersSearch(active, {
        keyword: undefined,
        status: 'all',
        page: 1,
      }),
    ).toEqual({
      page_size: 10,
    })

    // Omitting keyword/status while paginating preserves them
    expect(mergeWorkspaceMembersSearch(active, { page: 4 })).toEqual({
      keyword: 'alice@example.com',
      status: 'removed',
      page: 4,
      page_size: 10,
    })
  })
})

describe('workspace role-action gating and last-owner protection', () => {
  it('gates workspace directory and management actions by role and status', () => {
    const activeOwner = { my_role: 'owner' as const, status: 'active' as const }
    const activeAdmin = { my_role: 'admin' as const, status: 'active' as const }
    const activeMember = {
      my_role: 'member' as const,
      status: 'active' as const,
    }
    const archivedOwner = {
      my_role: 'owner' as const,
      status: 'archived' as const,
    }
    const archivedAdmin = {
      my_role: 'admin' as const,
      status: 'archived' as const,
    }

    expect(canEditWorkspace(activeOwner)).toBe(true)
    expect(canEditWorkspace(activeAdmin)).toBe(true)
    expect(canEditWorkspace(activeMember)).toBe(false)
    expect(canEditWorkspace(archivedOwner)).toBe(false)

    expect(canArchiveWorkspace(activeOwner)).toBe(true)
    expect(canArchiveWorkspace(activeAdmin)).toBe(true)
    expect(canArchiveWorkspace(activeMember)).toBe(false)
    expect(canArchiveWorkspace(archivedOwner)).toBe(false)

    expect(canRestoreWorkspace(archivedOwner)).toBe(true)
    expect(canRestoreWorkspace(archivedAdmin)).toBe(true)
    expect(canRestoreWorkspace(activeOwner)).toBe(false)

    expect(canManageMembers(activeOwner)).toBe(true)
    expect(canManageMembers(activeAdmin)).toBe(true)
    expect(canManageMembers(archivedOwner)).toBe(false)

    expect(canTransferOwnership(activeOwner)).toBe(true)
    expect(canTransferOwnership(activeAdmin)).toBe(false)
    expect(canTransferOwnership(archivedOwner)).toBe(false)
  })

  it('filters assignable roles and detects self-demotion', () => {
    expect(getAssignableRoles('owner')).toEqual([
      'owner',
      'admin',
      'member',
      'viewer',
    ])
    expect(getAssignableRoles('admin')).toEqual(['admin', 'member', 'viewer'])
    expect(getAssignableRoles('member')).toEqual([])
    expect(getAssignableRoles('viewer')).toEqual([])

    expect(isRoleDemotion('owner', 'admin')).toBe(true)
    expect(isRoleDemotion('admin', 'member')).toBe(true)
    expect(isRoleDemotion('member', 'admin')).toBe(false)
    expect(isRoleDemotion('admin', 'admin')).toBe(false)
  })

  it('enforces proactive last-active-owner lock and admin-cannot-touch-owner rules', () => {
    const ownerMember = { role: 'owner' as const, status: 'active' as const }
    const adminMember = { role: 'admin' as const, status: 'active' as const }
    const suspendedMember = {
      role: 'member' as const,
      status: 'suspended' as const,
    }

    expect(isLastActiveOwner(ownerMember, 1)).toBe(true)
    expect(isLastActiveOwner(ownerMember, 2)).toBe(false)

    expect(
      canModifyWorkspaceMember({
        actorRole: 'owner',
        workspaceStatus: 'active',
        member: ownerMember,
        activeOwnerCount: 1,
        action: 'remove',
      }),
    ).toEqual({ allowed: false, reason: 'last_owner' })

    expect(
      canModifyWorkspaceMember({
        actorRole: 'owner',
        workspaceStatus: 'active',
        member: ownerMember,
        activeOwnerCount: 2,
        action: 'role',
      }),
    ).toEqual({ allowed: true })

    expect(
      canModifyWorkspaceMember({
        actorRole: 'admin',
        workspaceStatus: 'active',
        member: ownerMember,
        activeOwnerCount: 2,
        action: 'role',
      }),
    ).toEqual({ allowed: false, reason: 'forbidden' })

    expect(
      canModifyWorkspaceMember({
        actorRole: 'admin',
        workspaceStatus: 'active',
        member: adminMember,
        activeOwnerCount: 1,
        action: 'suspend',
      }),
    ).toEqual({ allowed: true })

    expect(
      canModifyWorkspaceMember({
        actorRole: 'owner',
        workspaceStatus: 'archived',
        member: adminMember,
        activeOwnerCount: 1,
        action: 'role',
      }),
    ).toEqual({ allowed: false, reason: 'archived' })

    expect(
      canModifyWorkspaceMember({
        actorRole: 'admin',
        workspaceStatus: 'active',
        member: suspendedMember,
        activeOwnerCount: 1,
        action: 'reactivate',
      }),
    ).toEqual({ allowed: true })
  })
})

describe('cache invalidation and self-removal cleanup helpers', () => {
  beforeEach(() => {
    useContextStore.getState().resetContext()
  })

  it('invalidates workspace list, detail, members, and candidate prefixes', async () => {
    const queryClient = new QueryClient()
    const spy = vi.spyOn(queryClient, 'invalidateQueries')

    await invalidateWorkspaceMutationCaches(queryClient, {
      actorId: 'u-1',
      tenantId: 't-1',
      workspaceId: 'ws-1',
      includeMembers: true,
      includeCandidates: true,
    })

    const invalidatedKeys = spy.mock.calls.map((call) => call[0]?.queryKey)
    expect(invalidatedKeys).toContainEqual(workspacesListPrefix('u-1', 't-1'))
    expect(invalidatedKeys).toContainEqual(
      workspaceDetailKey('u-1', 't-1', 'ws-1'),
    )
    expect(invalidatedKeys).toContainEqual(
      workspaceMembersPrefix('u-1', 't-1', 'ws-1'),
    )
    expect(invalidatedKeys).toContainEqual(
      workspaceMemberCandidatesPrefix('u-1', 't-1', 'ws-1'),
    )
  })

  it('cancels and purges workspace cache, clears matching activeWorkspaceId and recent entry on self-removal', async () => {
    const queryClient = new QueryClient()
    const cancelSpy = vi.spyOn(queryClient, 'cancelQueries')
    const removeSpy = vi.spyOn(queryClient, 'removeQueries')
    const detailKey = synapseQueryKey('u-1', 't-1', 'ws-target', 'workspace-detail')
    const otherKey = synapseQueryKey('u-1', 't-1', 'ws-other', 'workspace-detail')
    queryClient.setQueryData(detailKey, { id: 'ws-target' })
    queryClient.setQueryData(otherKey, { id: 'ws-other' })

    useContextStore.getState().setWorkspaceId('ws-target')
    setRecentWorkspaceId('u-1', 't-1', 'ws-target')

    await purgeSelfRemovedWorkspace(queryClient, {
      actorId: 'u-1',
      tenantId: 't-1',
      workspaceId: 'ws-target',
    })

    const expectedPrefix = workspaceQueryPrefix('u-1', 't-1', 'ws-target')
    expect(cancelSpy).toHaveBeenCalledWith({ queryKey: expectedPrefix })
    expect(removeSpy).toHaveBeenCalledWith({ queryKey: expectedPrefix })
    expect(queryClient.getQueryData(detailKey)).toBeUndefined()
    expect(queryClient.getQueryData(otherKey)).toEqual({ id: 'ws-other' })
    expect(useContextStore.getState().workspaceId).toBeNull()
    expect(getRecentWorkspaceId('u-1', 't-1')).toBeNull()
  })
})

describe('X-Workspace-ID target binding on workspace API calls', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    useAuthStore.getState().setSession({
      accessToken: 'test-token',
      tenantId: 'tenant-1',
    })
    // Intentionally set active workspace in context-store to a DIFFERENT ID
    useContextStore.getState().setWorkspaceId('active-ws-999')
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    useAuthStore.getState().clearSession()
    useContextStore.getState().resetContext()
    vi.restoreAllMocks()
  })

  it('always binds X-Workspace-ID to targetWorkspaceId and never leaks activeWorkspaceId', async () => {
    const seenHeaders: Array<{ url: string; method: string; wsHeader: string | null }> =
      []
    globalThis.fetch = vi.fn(async (input, init) => {
      const headers = new Headers(init?.headers)
      seenHeaders.push({
        url: String(input),
        method: init?.method ?? 'GET',
        wsHeader: headers.get('X-Workspace-ID'),
      })
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      return new Response(JSON.stringify({ items: [], total: 0, page: 1, page_size: 20 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const targetId = 'target-ws-123'
    await listWorkspaces({ page: 1, page_size: 20, include_archived: false })
    await createWorkspace({ name: 'New', slug: 'new' })
    await getWorkspace(targetId)
    await updateWorkspace(targetId, { name: 'Updated', icon: null, description: null })
    await listWorkspaceMembers(targetId, { status: 'active' })
    await listWorkspaceMemberCandidates(targetId, { keyword: 'bob' })
    await upsertWorkspaceMember(targetId, 'user-5', { role: 'admin' })
    await removeWorkspaceMember(targetId, 'user-5')
    await transferWorkspaceOwnership(targetId, { new_owner_user_id: 'user-6' })

    // Tenant-scoped endpoints must NOT send X-Workspace-ID
    expect(seenHeaders[0].wsHeader).toBeNull()
    expect(seenHeaders[1].wsHeader).toBeNull()

    // Every per-workspace endpoint MUST send targetWorkspaceId, never 'active-ws-999'
    for (const call of seenHeaders.slice(2)) {
      expect(call.wsHeader).toBe(targetId)
      expect(call.wsHeader).not.toBe('active-ws-999')
    }
  })
})

describe('W2.2 bilingual error messages & G4 non-revocation', () => {
  it('maps G3/G4 error codes in both zh-CN and en-US and keeps G4 distinct from actor revocation', () => {
    const targetInactiveErr = new ApiError({
      status: 409,
      code: 'TARGET_TENANT_MEMBERSHIP_INACTIVE',
      message: 'Target user does not have an active tenant membership',
    })

    expect(
      getWorkspaceErrorMessage(targetInactiveErr, (k, p) =>
        translate(k, 'en-US', p),
      ),
    ).toContain('active organization membership')
    expect(
      getWorkspaceErrorMessage(targetInactiveErr, (k, p) =>
        translate(k, 'zh-CN', p),
      ),
    ).toContain('组织成员资格')

    // Ensure target 409 does not classify as actor access_revoked (shouldPurgeWorkspaceCache=false)
    const classification = classifyWorkspaceError(targetInactiveErr)
    expect(classification.kind).not.toBe('access_revoked')
    expect(classification.shouldPurgeWorkspaceCache).toBe(false)
    expect(classification.shouldClearRecentWorkspace).toBe(false)
  })
})
