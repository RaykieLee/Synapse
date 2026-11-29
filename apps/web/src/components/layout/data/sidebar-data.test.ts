import { describe, expect, it } from 'vitest'
import { ApiProblem } from '@/lib/api'
import {
  buildTenantNavigationGroup,
  buildTenantNavigationGroups,
  buildWorkspaceNavigationGroup,
  buildWorkspaceNavigationGroups,
  isNavigationScopeRecoveryFailure,
  resolveNavigationMode,
  selectFreshAuthorizedNavigationCandidates,
  selectAuthorizedNavigationCandidates,
  selectPlatformNavigationGroup,
  type NavigationMenuResponse,
  type VerifiedNavigationScope,
} from './sidebar-data'

const scope: VerifiedNavigationScope = {
  verified: true,
  actorId: 'actor-1',
  tenantId: 'tenant-1',
  workspaceId: 'workspace-1',
  membershipVersion: 7,
}

const menu: NavigationMenuResponse = {
  tenant_id: 'tenant-1',
  membership_version: 7,
  items: [
    {
      menu_id: 'menu-1',
      menu_name: 'Reports',
      path: '/reports',
      icon: 'FileText',
      is_frame: 1,
      children: [
        {
          menu_id: 'menu-2',
          menu_name: 'Daily',
          path: '/reports/daily',
          icon: null,
          is_frame: 1,
        },
      ],
    },
  ],
}

describe('authorized sidebar navigation model (simulated roles and API responses)', () => {
  it('shows platform links only for platform administrators', () => {
    expect(selectPlatformNavigationGroup(false)).toBeNull()
    expect(selectPlatformNavigationGroup(true)?.items.map((item) => item.url)).toEqual([
      '/tenants',
      '/users',
    ])
  })

  it('keeps tenant members separate from tenant administrators', () => {
    expect(buildTenantNavigationGroup('tenant-1', null)).toBeNull()
    expect(
      buildTenantNavigationGroup('tenant-1', 'member')?.items.map(
        (item) => item.url
      )
    ).toEqual(['/tenants/tenant-1'])
    expect(
      buildTenantNavigationGroup('tenant-1', 'admin')?.items.map(
        (item) => item.url
      )
    ).toContain('/tenants/tenant-1/roles')
  })

  it('keeps workspace members separate from workspace administrators', () => {
    const memberLinks = buildWorkspaceNavigationGroup(
      'workspace-1',
      'member'
    ).items.map((item) => item.url)
    const adminLinks = buildWorkspaceNavigationGroup(
      'workspace-1',
      'admin'
    ).items.map((item) => item.url)

    expect(memberLinks).toContain('/w/workspace-1/attachments')
    expect(memberLinks).toContain('/w/workspace-1/models')
    expect(memberLinks).not.toContain('/w/workspace-1/settings')
    expect(adminLinks).toContain('/w/workspace-1/settings')
  })

  it('returns dynamic candidates stamped with the verified actor and scope', () => {
    expect(selectAuthorizedNavigationCandidates(menu, scope)).toEqual([
      {
        id: 'menu-1',
        title: 'Reports',
        url: '/reports',
        external: false,
        icon: 'FileText',
        actorId: 'actor-1',
        tenantId: 'tenant-1',
        workspaceId: 'workspace-1',
        membershipVersion: 7,
      },
      {
        id: 'menu-2',
        title: 'Reports / Daily',
        url: '/reports/daily',
        external: false,
        actorId: 'actor-1',
        tenantId: 'tenant-1',
        workspaceId: 'workspace-1',
        membershipVersion: 7,
      },
    ])
  })

  it('rejects unverified or mismatched menu scope instead of returning links', () => {
    expect(selectAuthorizedNavigationCandidates(menu, null)).toBeNull()
    expect(
      selectAuthorizedNavigationCandidates(menu, {
        ...scope,
        verified: false,
      } as unknown as VerifiedNavigationScope)
    ).toBeNull()
    expect(
      selectAuthorizedNavigationCandidates(
        { ...menu, tenant_id: 'other-tenant' },
        scope
      )
    ).toBeNull()
    expect(
      selectAuthorizedNavigationCandidates(
        { ...menu, membership_version: 8 },
        scope
      )
    ).toBeNull()
  })

  it('distinguishes a confirmed empty menu from an invalid scope', () => {
    expect(
      selectAuthorizedNavigationCandidates({ ...menu, items: [] }, scope)
    ).toEqual([])
    expect(selectAuthorizedNavigationCandidates(menu, null)).toBeNull()
  })

  it('drops retained same-scope candidates after a failed refetch', () => {
    expect(
      selectFreshAuthorizedNavigationCandidates(menu, scope, false)
    ).toHaveLength(2)

    expect(
      selectFreshAuthorizedNavigationCandidates(menu, scope, true)
    ).toBeNull()
  })

  it('classifies revoked and mismatched navigation scope as recovery states', () => {
    expect(
      isNavigationScopeRecoveryFailure(new ApiProblem(403, 'FORBIDDEN'))
    ).toBe(true)
    expect(
      isNavigationScopeRecoveryFailure(new ApiProblem(400, 'CONTEXT_MISMATCH'))
    ).toBe(true)
    expect(
      isNavigationScopeRecoveryFailure(new ApiProblem(500, 'INTERNAL_ERROR'))
    ).toBe(false)
  })

  it('resolves isolated navigation modes by route and platform role', () => {
    expect(resolveNavigationMode('/w/ws-1/chat', false)).toBe('workspace')
    expect(resolveNavigationMode('/tenants/t-1/roles', false)).toBe('tenant')
    expect(resolveNavigationMode('/users', true)).toBe('platform')
    expect(resolveNavigationMode('/tenants', true)).toBe('platform')
    expect(resolveNavigationMode('/tenants', false)).toBe('directory')
    expect(resolveNavigationMode('/settings/account', false)).toBe('settings')
    expect(resolveNavigationMode('/', false)).toBe('directory')
  })

  it('builds grouped Workspace and Tenant navigation including teams and role gating', () => {
    const wsGroups = buildWorkspaceNavigationGroups('ws-1', 'member')
    expect(wsGroups.map((group) => group.title)).toEqual([
      '概览',
      '对话与智能体',
      '知识与能力',
      '自动化与接入',
      '空间配置',
    ])
    const memberUrls = wsGroups.flatMap((group) =>
      group.items.map((item) => ('url' in item ? item.url : ''))
    )
    expect(memberUrls).toContain('/w/ws-1/teams')
    expect(memberUrls).not.toContain('/w/ws-1/settings')

    const adminWsUrls = buildWorkspaceNavigationGroups('ws-1', 'admin').flatMap(
      (group) => group.items.map((item) => ('url' in item ? item.url : ''))
    )
    expect(adminWsUrls).toContain('/w/ws-1/settings')

    expect(
      buildTenantNavigationGroups('t-1', 'member').map((group) => group.title)
    ).toEqual(['组织管理'])
    expect(
      buildTenantNavigationGroups('t-1', 'admin').map((group) => group.title)
    ).toEqual(['组织管理', '租户系统配置'])
  })
})
