import { describe, expect, it } from 'vitest'
import type { DepartmentPublic, MenuPublic } from '@/api/generated'
import {
  buildDepartmentTree,
  buildRoleMenuTree,
  collectDepartmentDescendantIds,
  computeRoleMenuPayloadIds,
  filterDepartmentTree,
  mergeDepartmentsSearch,
  mergePostsSearch,
  mergeRolesSearch,
  mergeUsersSearch,
  parseDepartmentsSearch,
  parsePostsSearch,
  parseRolesSearch,
  parseUsersSearch,
} from '@/modules/platform/rbac/rbac-helpers'
import { parseLoginSearch } from '@/routes/auth/login'

describe('RBAC & Organization URL search helpers', () => {
  it('parses and merges users search params cleanly', () => {
    const initial = parseUsersSearch({
      keyword: 'alice',
      status: 'active',
      department_id: 'dept-1',
      page: '2',
      page_size: '50',
    })
    expect(initial).toEqual({
      keyword: 'alice',
      status: 'active',
      department_id: 'dept-1',
      page: 2,
      page_size: 50,
    })

    const next = mergeUsersSearch(initial, {
      keyword: undefined,
      status: 'all',
      page: 1,
    })
    expect(next).toEqual({
      department_id: 'dept-1',
      page_size: 50,
    })
  })

  it('parses and merges roles, departments, and posts search params', () => {
    expect(
      mergeRolesSearch(
        parseRolesSearch({ keyword: 'admin', page: '3', page_size: '10' }),
        { keyword: undefined, page: 1 },
      ),
    ).toEqual({ page_size: 10 })

    expect(
      mergeDepartmentsSearch(parseDepartmentsSearch({ keyword: 'rd' }), {
        keyword: '',
      }),
    ).toEqual({})

    expect(
      mergePostsSearch(
        parsePostsSearch({ keyword: 'dev', status: 'inactive', page: '2' }),
        { status: undefined, page: 1 },
      ),
    ).toEqual({ keyword: 'dev' })
  })

  it('parses OIDC ticket and error params on login route search', () => {
    expect(
      parseLoginSearch({
        redirect: '/system/users',
        enterprise_ticket: 'ticket-123',
        oidc_error: 'AUTH_ENTERPRISE_OIDC_USER_INVALID',
      }),
    ).toEqual({
      redirect: '/system/users',
      enterprise_ticket: 'ticket-123',
      oidc_error: 'AUTH_ENTERPRISE_OIDC_USER_INVALID',
    })
  })
})

describe('Department tree and Role menu tree helpers', () => {
  const sampleDepts: DepartmentPublic[] = [
    {
      id: 'root',
      tenant_id: 't1',
      name: '总部',
      code: 'hq',
      parent_id: null,
      sort: 1,
      is_active: true,
    },
    {
      id: 'eng',
      tenant_id: 't1',
      name: '研发中心',
      code: 'eng',
      parent_id: 'root',
      sort: 1,
      is_active: true,
    },
    {
      id: 'ai',
      tenant_id: 't1',
      name: '智能体组',
      code: 'ai-team',
      parent_id: 'eng',
      sort: 1,
      is_active: true,
    },
  ]

  it('builds department tree, detects descendant cycles, and preserves ancestors in search', () => {
    const tree = buildDepartmentTree(sampleDepts)
    expect(tree).toHaveLength(1)
    expect(tree[0]?.children[0]?.children[0]?.department.id).toBe('ai')

    const descendantsOfEng = collectDepartmentDescendantIds(tree, 'eng')
    expect(descendantsOfEng).toEqual(new Set(['eng', 'ai']))

    const filtered = filterDepartmentTree(tree, 'ai-team')
    expect(filtered).toHaveLength(1)
    expect(filtered[0]?.department.id).toBe('root')
    expect(filtered[0]?.children[0]?.department.id).toBe('eng')
    expect(filtered[0]?.children[0]?.children[0]?.department.id).toBe('ai')
  })

  it('excludes platform:* menus for tenant roles and includes indeterminate parent IDs on save', () => {
    const menus: MenuPublic[] = [
      {
        id: 'dir-sys',
        title: '系统管理',
        type: 'directory',
        parent_id: null,
        sort: 1,
      },
      {
        id: 'menu-users',
        title: '用户管理',
        type: 'menu',
        parent_id: 'dir-sys',
        permission_code: 'system:user:list',
        sort: 1,
      },
      {
        id: 'menu-roles',
        title: '角色管理',
        type: 'menu',
        parent_id: 'dir-sys',
        permission_code: 'system:role:list',
        sort: 2,
      },
      {
        id: 'dir-platform',
        title: '租户中心',
        type: 'directory',
        parent_id: null,
        permission_code: 'platform:tenant:list',
        sort: 99,
      },
      {
        id: 'menu-tenants',
        title: '租户列表',
        type: 'menu',
        parent_id: 'dir-platform',
        permission_code: 'platform:tenant:list',
        sort: 1,
      },
    ]

    const tenantTree = buildRoleMenuTree(menus, { allowPlatformMenus: false })
    expect(tenantTree.map((n) => n.menu.id)).toEqual(['dir-sys'])
    expect(tenantTree[0]?.children.map((n) => n.menu.id)).toEqual([
      'menu-users',
      'menu-roles',
    ])

    // Selecting only child menu-users must include its ancestor dir-sys
    const payload = computeRoleMenuPayloadIds(tenantTree, ['menu-users'])
    expect(new Set(payload)).toEqual(new Set(['dir-sys', 'menu-users']))
  })
})
