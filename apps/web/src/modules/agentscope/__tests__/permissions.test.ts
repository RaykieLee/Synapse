import { describe, expect, it } from 'vitest'
import type { WorkspacePublic } from '@/api/generated'
import {
  canMutateScopedAsset,
  computeAgentScopePermissions,
} from '../permissions'

function makeWorkspace(
  overrides: Partial<WorkspacePublic> = {},
): WorkspacePublic {
  return {
    id: 'ws-1',
    tenant_id: 't-1',
    slug: 'demo',
    name: 'Demo Workspace',
    status: 'active',
    is_default: true,
    my_role: 'member',
    ...overrides,
  }
}

describe('agentscope permission and scope guards', () => {
  it('enforces read-only mode when workspace is archived or role is viewer', () => {
    const allPerms = ['agent:read', 'agent:configure', 'agent:execute']

    const archived = computeAgentScopePermissions({
      permissions: allPerms,
      isSuperuser: false,
      workspace: makeWorkspace({ status: 'archived', my_role: 'owner' }),
    })
    expect(archived.canRead).toBe(true)
    expect(archived.canConfigure).toBe(false)
    expect(archived.canExecute).toBe(false)
    expect(archived.configReadOnlyReason).toContain('已归档')

    const viewer = computeAgentScopePermissions({
      permissions: allPerms,
      isSuperuser: true,
      workspace: makeWorkspace({ status: 'active', my_role: 'viewer' }),
    })
    expect(viewer.canRead).toBe(true)
    expect(viewer.canConfigure).toBe(false)
    expect(viewer.canExecute).toBe(false)
    expect(viewer.chatReadOnlyReason).toContain('访客')
  })

  it('distinguishes configure vs execute permissions for active members', () => {
    const chatOnlyMember = computeAgentScopePermissions({
      permissions: ['agent:read', 'agent:execute'],
      isSuperuser: false,
      workspace: makeWorkspace({ status: 'active', my_role: 'member' }),
    })
    expect(chatOnlyMember.canRead).toBe(true)
    expect(chatOnlyMember.canExecute).toBe(true)
    expect(chatOnlyMember.canConfigure).toBe(false)
    expect(chatOnlyMember.configReadOnlyReason).toContain('agent:configure')
    expect(chatOnlyMember.chatReadOnlyReason).toBeNull()
  })

  it('restricts personal asset mutation to creator while allowing workspace asset mutation for configurators', () => {
    expect(
      canMutateScopedAsset({
        scope: 'workspace',
        ownerUserId: 'user-a',
        actorUserId: 'user-b',
        hasWritePermission: true,
        isWorkspaceWritable: true,
      }),
    ).toBe(true)

    expect(
      canMutateScopedAsset({
        scope: 'personal',
        ownerUserId: 'user-a',
        actorUserId: 'user-b',
        hasWritePermission: true,
        isWorkspaceWritable: true,
      }),
    ).toBe(false)

    expect(
      canMutateScopedAsset({
        scope: 'personal',
        ownerUserId: 'user-a',
        actorUserId: 'user-a',
        hasWritePermission: true,
        isWorkspaceWritable: false,
      }),
    ).toBe(false)
  })
})
