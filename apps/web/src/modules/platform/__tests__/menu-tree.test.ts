import { describe, expect, it } from 'vitest'
import type { MenuPublic } from '@/api/generated'
import {
  AGENTSCOPE_CORE_GROUP_ID,
  buildDynamicMenuTree,
  organizeWorkspaceAgentMenus,
  partitionSidebarMenuGroups,
  resolveMenuRoutePath,
} from '@/modules/platform/shell/menu-tree'

function makeMenu(overrides: Partial<MenuPublic> & { id: string; title: string }): MenuPublic {
  return {
    type: 'menu',
    parent_id: null,
    route_path: null,
    route_name: null,
    component: null,
    icon: null,
    permission_code: null,
    sort: 0,
    is_visible: true,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

describe('buildDynamicMenuTree', () => {
  it('builds nested tree, sorts by sort/created_at, filters inactive/hidden/buttons, and prunes empty directories', () => {
    const menus: MenuPublic[] = [
      makeMenu({
        id: 'dir-system',
        title: 'menu.system',
        type: 'directory',
        sort: 10,
      }),
      makeMenu({
        id: 'dir-empty',
        title: 'menu.emptyDir',
        type: 'directory',
        sort: 5,
      }),
      makeMenu({
        id: 'dir-only-button',
        title: 'menu.onlyButtons',
        type: 'directory',
        sort: 6,
      }),
      makeMenu({
        id: 'btn-1',
        title: 'Create User',
        type: 'button',
        parent_id: 'dir-only-button',
        permission_code: 'system:user:create',
      }),
      makeMenu({
        id: 'menu-roles',
        title: 'menu.systemRoles',
        parent_id: 'dir-system',
        route_path: '/system/roles',
        sort: 20,
      }),
      makeMenu({
        id: 'menu-users',
        title: 'menu.systemUsers',
        parent_id: 'dir-system',
        route_path: '/system/users',
        sort: 10,
      }),
      makeMenu({
        id: 'menu-hidden',
        title: 'menu.profile',
        route_path: '/profile',
        is_visible: false,
      }),
      makeMenu({
        id: 'menu-inactive',
        title: 'menu.disabled',
        route_path: '/disabled',
        is_active: false,
      }),
      makeMenu({
        id: 'menu-dashboard',
        title: 'menu.dashboard',
        route_path: '/dashboard',
        sort: 0,
      }),
    ]

    const { platformMenus, workspaceMenus } = buildDynamicMenuTree(menus, [
      'platform',
      'items',
    ])

    expect(workspaceMenus).toHaveLength(0)
    expect(platformMenus.map((m) => m.id)).toEqual([
      'menu-dashboard',
      'dir-system',
    ])
    expect(platformMenus[1].children.map((m) => m.id)).toEqual([
      'menu-users',
      'menu-roles',
    ])
  })

  it('gates business module menus by edition and separates workspace-scoped menus', () => {
    const menus: MenuPublic[] = [
      makeMenu({
        id: 'menu-dashboard',
        title: 'menu.dashboard',
        route_path: '/dashboard',
        sort: 0,
      }),
      makeMenu({
        id: 'menu-items',
        title: 'menu.items',
        route_path: '/w/:workspaceId/items',
        permission_code: 'business:item:list',
        sort: 20,
      }),
    ]

    const withItems = buildDynamicMenuTree(menus, ['platform', 'items'])
    expect(withItems.platformMenus.map((m) => m.id)).toEqual(['menu-dashboard'])
    expect(withItems.workspaceMenus.map((m) => m.id)).toEqual(['menu-items'])

    const withoutItems = buildDynamicMenuTree(menus, ['platform'])
    expect(withoutItems.workspaceMenus).toHaveLength(0)
  })

  it('interpolates workspace route placeholders safely', () => {
    expect(resolveMenuRoutePath('/w/:workspaceId/items', 'ws-123')).toBe(
      '/w/ws-123/items',
    )
    expect(resolveMenuRoutePath('/w/:workspaceId/items', null)).toBeNull()
    expect(resolveMenuRoutePath('/dashboard', null)).toBe('/dashboard')
  })

  it('partitions tenant vs governance menus and removes /workspaces from sidebar', () => {
    const menus: MenuPublic[] = [
      makeMenu({
        id: 'menu-dashboard',
        title: 'menu.dashboard',
        route_path: '/dashboard',
        sort: 0,
      }),
      makeMenu({
        id: 'menu-workspaces',
        title: 'menu.workspaces',
        route_path: '/workspaces',
        permission_code: 'workspace:list',
        sort: 5,
      }),
      makeMenu({
        id: 'dir-system',
        title: 'menu.system',
        type: 'directory',
        route_path: '/system',
        sort: 10,
      }),
      makeMenu({
        id: 'menu-users',
        title: 'menu.systemUsers',
        parent_id: 'dir-system',
        route_path: '/system/users',
        permission_code: 'system:user:list',
        sort: 10,
      }),
      makeMenu({
        id: 'menu-menus',
        title: 'menu.systemMenus',
        parent_id: 'dir-system',
        route_path: '/system/menus',
        permission_code: 'system:menu:list',
        sort: 30,
      }),
      makeMenu({
        id: 'dir-tenants',
        title: 'menu.systemTenantCenter',
        type: 'directory',
        route_path: '/tenants',
        sort: 12,
      }),
      makeMenu({
        id: 'menu-tenants-list',
        title: 'menu.systemTenants',
        parent_id: 'dir-tenants',
        route_path: '/tenants/list',
        permission_code: 'platform:tenant:list',
        sort: 10,
      }),
      makeMenu({
        id: 'menu-tenants-plans',
        title: 'menu.systemTenantPlans',
        parent_id: 'dir-tenants',
        route_path: '/tenants/plans',
        permission_code: 'platform:plan:list',
        sort: 20,
      }),
    ]

    const { platformMenus } = buildDynamicMenuTree(menus, ['platform'])

    const superuserSplit = partitionSidebarMenuGroups(platformMenus, {
      isSuperuser: true,
    })
    expect(superuserSplit.tenantMenus.map((m) => m.id)).toEqual([
      'menu-dashboard',
      'dir-system',
    ])
    expect(superuserSplit.tenantMenus[1].children.map((m) => m.id)).toEqual([
      'menu-users',
    ])
    expect(superuserSplit.governanceMenus.map((m) => m.id)).toEqual([
      'menu-menus',
      'menu-tenants-list',
      'menu-tenants-plans',
    ])

    const tenantAdminSplit = partitionSidebarMenuGroups(platformMenus, {
      isSuperuser: false,
    })
    expect(tenantAdminSplit.tenantMenus.map((m) => m.id)).toEqual([
      'menu-dashboard',
      'dir-system',
    ])
    expect(tenantAdminSplit.tenantMenus[1].children.map((m) => m.id)).toEqual([
      'menu-users',
    ])
    expect(tenantAdminSplit.governanceMenus).toHaveLength(0)
  })

  it('organizes workspace AgentScope menus into concise agent section and independent entries without platform config group', () => {
    const menus: MenuPublic[] = [
      makeMenu({
        id: 'ag-workbench',
        title: '智能体工作台',
        route_path: '/w/:workspaceId/agents',
        permission_code: 'agent:read',
        sort: 10,
      }),
      makeMenu({
        id: 'ag-lib',
        title: '智能体',
        route_path: '/w/:workspaceId/agent-library',
        permission_code: 'agent:read',
        sort: 11,
      }),
      makeMenu({
        id: 'ag-chat',
        title: '智能体对话',
        route_path: '/w/:workspaceId/chat',
        permission_code: 'agent:read',
        sort: 12,
      }),
      makeMenu({
        id: 'ag-sessions',
        title: '会话管理',
        route_path: '/w/:workspaceId/sessions',
        permission_code: 'agent:read',
        sort: 13,
      }),
      makeMenu({
        id: 'ag-sop',
        title: 'SOP',
        route_path: '/w/:workspaceId/sop',
        permission_code: 'agent:read',
        is_visible: false,
        sort: 14,
      }),
      makeMenu({
        id: 'ag-cred',
        title: '模型与凭据',
        route_path: '/w/:workspaceId/credential',
        permission_code: 'agent:read',
        sort: 15,
      }),
      makeMenu({
        id: 'ag-kb',
        title: '知识库',
        route_path: '/w/:workspaceId/knowledge',
        permission_code: 'agent:read',
        sort: 16,
      }),
      makeMenu({
        id: 'ag-mcp',
        title: 'MCP',
        route_path: '/w/:workspaceId/mcp',
        permission_code: 'agent:read',
        sort: 17,
      }),
      makeMenu({
        id: 'ag-skills',
        title: '技能',
        route_path: '/w/:workspaceId/skills',
        permission_code: 'agent:read',
        sort: 18,
      }),
      makeMenu({
        id: 'ag-schedule',
        title: '定时任务',
        route_path: '/w/:workspaceId/schedule',
        permission_code: 'agent:read',
        sort: 19,
      }),
      makeMenu({
        id: 'ag-channel',
        title: '外部渠道',
        route_path: '/w/:workspaceId/channel',
        permission_code: 'agent:read',
        sort: 20,
      }),
      makeMenu({
        id: 'menu-items',
        title: 'menu.items',
        route_path: '/w/:workspaceId/items',
        permission_code: 'business:item:list',
        sort: 20,
      }),
    ]

    const { workspaceMenus } = buildDynamicMenuTree(menus, [
      'platform',
      'agentscope',
      'items',
    ])
    const organized = organizeWorkspaceAgentMenus(workspaceMenus, menus, [
      'platform',
      'agentscope',
      'items',
    ])

    expect(organized[0].id).toBe(AGENTSCOPE_CORE_GROUP_ID)
    expect(organized[0].children.map((c) => c.routePath)).toEqual([
      '/w/:workspaceId/agents',
      '/w/:workspaceId/agent-library',
      '/w/:workspaceId/chat',
      '/w/:workspaceId/sessions',
      '/w/:workspaceId/schedule',
      '/w/:workspaceId/channel',
    ])
    expect(organized.slice(1).map((n) => n.routePath)).toEqual([
      '/w/:workspaceId/credential',
      '/w/:workspaceId/knowledge',
      '/w/:workspaceId/mcp',
      '/w/:workspaceId/skills',
      '/w/:workspaceId/sop',
      '/w/:workspaceId/items',
    ])
  })
})

