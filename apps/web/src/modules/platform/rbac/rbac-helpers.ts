import type { QueryClient } from '@tanstack/react-query'
import type {
  DepartmentPublic,
  MenuPublic,
  TenantPublic,
  UserPublic,
} from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export const RBAC_PAGE_SIZES = [10, 20, 50] as const
export type RbacPageSize = (typeof RBAC_PAGE_SIZES)[number]
export type StatusFilter = 'all' | 'active' | 'inactive'

// 1. URL Search Types, Parsers & Merge Helpers ('key' in next convention)
export type UsersSearchParams = {
  keyword?: string
  status?: StatusFilter
  department_id?: string
  connection_id?: string
  page?: number
  page_size?: RbacPageSize
}

export function parseUsersSearch(
  search: Record<string, unknown>
): UsersSearchParams {
  const result: UsersSearchParams = {}
  if (typeof search.connection_id === 'string' && search.connection_id.trim()) {
    result.connection_id = search.connection_id.trim()
  }
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (search.status === 'active' || search.status === 'inactive') {
    result.status = search.status
  }
  if (typeof search.department_id === 'string' && search.department_id.trim()) {
    result.department_id = search.department_id.trim()
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if (sizeNum === 10 || sizeNum === 50) {
    result.page_size = sizeNum
  }
  return result
}

export function mergeUsersSearch(
  prev: UsersSearchParams,
  next: Partial<UsersSearchParams>
): UsersSearchParams {
  const keyword =
    'keyword' in next ? next.keyword?.trim() || undefined : prev.keyword
  const status =
    'status' in next
      ? next.status === 'active' || next.status === 'inactive'
        ? next.status
        : undefined
      : prev.status
  const department_id =
    'department_id' in next
      ? next.department_id?.trim() || undefined
      : prev.department_id
  const pageVal = 'page' in next ? next.page : prev.page
  const page = pageVal && pageVal > 1 ? pageVal : undefined
  const sizeVal = 'page_size' in next ? next.page_size : prev.page_size
  const page_size =
    sizeVal && (sizeVal === 10 || sizeVal === 50) ? sizeVal : undefined

  return {
    ...(('connection_id' in next ? next.connection_id : prev.connection_id)
      ? {
          connection_id:
            'connection_id' in next ? next.connection_id : prev.connection_id,
        }
      : {}),
    ...(keyword ? { keyword } : {}),
    ...(status ? { status } : {}),
    ...(department_id ? { department_id } : {}),
    ...(page ? { page } : {}),
    ...(page_size ? { page_size } : {}),
  }
}

export type RolesSearchParams = {
  keyword?: string
  page?: number
  page_size?: RbacPageSize
}

export function parseRolesSearch(
  search: Record<string, unknown>
): RolesSearchParams {
  const result: RolesSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if (sizeNum === 10 || sizeNum === 50) {
    result.page_size = sizeNum
  }
  return result
}

export function mergeRolesSearch(
  prev: RolesSearchParams,
  next: Partial<RolesSearchParams>
): RolesSearchParams {
  const keyword =
    'keyword' in next ? next.keyword?.trim() || undefined : prev.keyword
  const pageVal = 'page' in next ? next.page : prev.page
  const page = pageVal && pageVal > 1 ? pageVal : undefined
  const sizeVal = 'page_size' in next ? next.page_size : prev.page_size
  const page_size =
    sizeVal && (sizeVal === 10 || sizeVal === 50) ? sizeVal : undefined

  return {
    ...(keyword ? { keyword } : {}),
    ...(page ? { page } : {}),
    ...(page_size ? { page_size } : {}),
  }
}

export type DepartmentsSearchParams = {
  keyword?: string
}

export function parseDepartmentsSearch(
  search: Record<string, unknown>
): DepartmentsSearchParams {
  const result: DepartmentsSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  return result
}

export function mergeDepartmentsSearch(
  prev: DepartmentsSearchParams,
  next: Partial<DepartmentsSearchParams>
): DepartmentsSearchParams {
  const keyword =
    'keyword' in next ? next.keyword?.trim() || undefined : prev.keyword
  return {
    ...(keyword ? { keyword } : {}),
  }
}

export type PostsSearchParams = {
  keyword?: string
  status?: StatusFilter
  page?: number
  page_size?: RbacPageSize
}

export function parsePostsSearch(
  search: Record<string, unknown>
): PostsSearchParams {
  const result: PostsSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (search.status === 'active' || search.status === 'inactive') {
    result.status = search.status
  }
  const pageNum = Number(search.page)
  if (Number.isInteger(pageNum) && pageNum > 1) {
    result.page = pageNum
  }
  const sizeNum = Number(search.page_size)
  if (sizeNum === 10 || sizeNum === 50) {
    result.page_size = sizeNum
  }
  return result
}

export function mergePostsSearch(
  prev: PostsSearchParams,
  next: Partial<PostsSearchParams>
): PostsSearchParams {
  const keyword =
    'keyword' in next ? next.keyword?.trim() || undefined : prev.keyword
  const status =
    'status' in next
      ? next.status === 'active' || next.status === 'inactive'
        ? next.status
        : undefined
      : prev.status
  const pageVal = 'page' in next ? next.page : prev.page
  const page = pageVal && pageVal > 1 ? pageVal : undefined
  const sizeVal = 'page_size' in next ? next.page_size : prev.page_size
  const page_size =
    sizeVal && (sizeVal === 10 || sizeVal === 50) ? sizeVal : undefined

  return {
    ...(keyword ? { keyword } : {}),
    ...(status ? { status } : {}),
    ...(page ? { page } : {}),
    ...(page_size ? { page_size } : {}),
  }
}

// 2. Department Tree Helpers
export interface DepartmentTreeNode {
  department: DepartmentPublic
  children: DepartmentTreeNode[]
}

export function buildDepartmentTree(
  departments: DepartmentPublic[]
): DepartmentTreeNode[] {
  const validIds = new Set(departments.map((d) => d.id))
  const byParent = new Map<string | null, DepartmentPublic[]>()

  for (const dept of departments) {
    const parentKey =
      dept.parent_id && validIds.has(dept.parent_id) ? dept.parent_id : null
    const bucket = byParent.get(parentKey)
    if (bucket) {
      bucket.push(dept)
    } else {
      byParent.set(parentKey, [dept])
    }
  }

  const visited = new Set<string>()
  const buildNodes = (parentId: string | null): DepartmentTreeNode[] => {
    const items = [...(byParent.get(parentId) ?? [])].sort((a, b) => {
      const sortDiff = (a.sort ?? 0) - (b.sort ?? 0)
      if (sortDiff !== 0) return sortDiff
      return a.name.localeCompare(b.name)
    })
    const out: DepartmentTreeNode[] = []
    for (const dept of items) {
      if (visited.has(dept.id)) continue
      visited.add(dept.id)
      out.push({
        department: dept,
        children: buildNodes(dept.id),
      })
    }
    return out
  }

  return buildNodes(null)
}

export function filterDepartmentTree(
  nodes: DepartmentTreeNode[],
  keyword: string
): DepartmentTreeNode[] {
  const q = keyword.trim().toLowerCase()
  if (!q) return nodes
  const out: DepartmentTreeNode[] = []
  for (const node of nodes) {
    const matchesSelf =
      node.department.name.toLowerCase().includes(q) ||
      node.department.code.toLowerCase().includes(q) ||
      (node.department.remark ?? '').toLowerCase().includes(q) ||
      (node.department.leader_name ?? '').toLowerCase().includes(q) ||
      (node.department.leader_email ?? '').toLowerCase().includes(q)
    const filteredChildren = filterDepartmentTree(node.children, keyword)
    if (matchesSelf || filteredChildren.length > 0) {
      out.push({
        department: node.department,
        children: matchesSelf ? node.children : filteredChildren,
      })
    }
  }
  return out
}

export function collectDepartmentDescendantIds(
  nodes: DepartmentTreeNode[],
  targetId: string
): Set<string> {
  const result = new Set<string>()
  const collectSubtree = (node: DepartmentTreeNode) => {
    result.add(node.department.id)
    for (const child of node.children) {
      collectSubtree(child)
    }
  }
  const walk = (list: DepartmentTreeNode[]): boolean => {
    for (const node of list) {
      if (node.department.id === targetId) {
        collectSubtree(node)
        return true
      }
      if (walk(node.children)) return true
    }
    return false
  }
  walk(nodes)
  return result
}

export interface FlatDepartmentOption {
  id: string
  name: string
  code: string
  depth: number
  label: string
  pathLabel: string
  disabled: boolean
}

export function flattenDepartmentOptions(
  nodes: DepartmentTreeNode[],
  excludedIds: ReadonlySet<string> = new Set()
): FlatDepartmentOption[] {
  const out: FlatDepartmentOption[] = []
  const walk = (
    list: DepartmentTreeNode[],
    depth: number,
    ancestors: string[]
  ) => {
    for (const node of list) {
      const prefix = depth > 0 ? `${'— '.repeat(depth)}` : ''
      const pathParts = [...ancestors, node.department.name]
      out.push({
        id: node.department.id,
        name: node.department.name,
        code: node.department.code,
        depth,
        label: `${prefix}${node.department.name}`,
        pathLabel: pathParts.join(' / '),
        disabled: excludedIds.has(node.department.id),
      })
      walk(node.children, depth + 1, pathParts)
    }
  }
  walk(nodes, 0, [])
  return out
}

// 3. Role Menu Tree Helpers (filtering platform:* & including indeterminate ancestor IDs)
export interface RoleMenuTreeNode {
  menu: MenuPublic
  children: RoleMenuTreeNode[]
}

export function buildRoleMenuTree(
  menus: MenuPublic[],
  options: { allowPlatformMenus?: boolean } = {}
): RoleMenuTreeNode[] {
  const allowPlatformMenus = options.allowPlatformMenus ?? false
  const allowedMenus = allowPlatformMenus
    ? menus
    : menus.filter((m) => !m.permission_code?.startsWith('platform:'))
  const validIds = new Set(allowedMenus.map((m) => m.id))
  const byParent = new Map<string | null, MenuPublic[]>()

  for (const menu of allowedMenus) {
    const parentKey =
      menu.parent_id && validIds.has(menu.parent_id) ? menu.parent_id : null
    const bucket = byParent.get(parentKey)
    if (bucket) {
      bucket.push(menu)
    } else {
      byParent.set(parentKey, [menu])
    }
  }

  const visited = new Set<string>()
  const buildNodes = (parentId: string | null): RoleMenuTreeNode[] => {
    const items = [...(byParent.get(parentId) ?? [])].sort((a, b) => {
      const sortDiff = (a.sort ?? 0) - (b.sort ?? 0)
      if (sortDiff !== 0) return sortDiff
      return a.title.localeCompare(b.title)
    })
    const out: RoleMenuTreeNode[] = []
    for (const menu of items) {
      if (visited.has(menu.id)) continue
      visited.add(menu.id)
      const children = buildNodes(menu.id)
      if (menu.type === 'directory' && children.length === 0) {
        continue
      }
      out.push({ menu, children })
    }
    return out
  }

  return buildNodes(null)
}

export function filterRoleMenuTree(
  nodes: RoleMenuTreeNode[],
  keyword: string,
  translate: (text: string) => string = (text) => text
): RoleMenuTreeNode[] {
  const q = keyword.trim().toLowerCase()
  if (!q) return nodes
  const out: RoleMenuTreeNode[] = []
  for (const node of nodes) {
    const matchesSelf =
      node.menu.title.toLowerCase().includes(q) ||
      translate(node.menu.title).toLowerCase().includes(q) ||
      (node.menu.permission_code ?? '').toLowerCase().includes(q) ||
      (node.menu.route_path ?? '').toLowerCase().includes(q)
    const filteredChildren = filterRoleMenuTree(node.children, keyword, translate)
    if (matchesSelf || filteredChildren.length > 0) {
      out.push({
        menu: node.menu,
        children: matchesSelf ? node.children : filteredChildren,
      })
    }
  }
  return out
}

export function collectRoleMenuSubtreeIds(node: RoleMenuTreeNode): string[] {
  const ids = [node.menu.id]
  for (const child of node.children) {
    ids.push(...collectRoleMenuSubtreeIds(child))
  }
  return ids
}

export function collectRoleMenuLeafTargets(node: RoleMenuTreeNode): string[] {
  if (node.children.length === 0) return [node.menu.id]
  const ids: string[] = []
  for (const child of node.children) {
    ids.push(...collectRoleMenuLeafTargets(child))
  }
  return ids
}

export function buildRoleMenuIndex(nodes: RoleMenuTreeNode[]): {
  nodeMap: Map<string, RoleMenuTreeNode>
  parentMap: Map<string, string | null>
  validIds: Set<string>
} {
  const nodeMap = new Map<string, RoleMenuTreeNode>()
  const parentMap = new Map<string, string | null>()
  const validIds = new Set<string>()
  const walk = (list: RoleMenuTreeNode[], parentId: string | null) => {
    for (const node of list) {
      nodeMap.set(node.menu.id, node)
      parentMap.set(node.menu.id, parentId)
      validIds.add(node.menu.id)
      walk(node.children, node.menu.id)
    }
  }
  walk(nodes, null)
  return { nodeMap, parentMap, validIds }
}

/**
 * Given currently selected menu IDs, ensure all ancestor menu IDs for any selected
 * descendant are included so dynamic navigation hierarchy renders cleanly.
 */
export function computeRoleMenuPayloadIds(
  nodes: RoleMenuTreeNode[],
  selectedIds: Iterable<string>
): string[] {
  const { parentMap, validIds } = buildRoleMenuIndex(nodes)
  const payload = new Set<string>()
  for (const id of selectedIds) {
    if (!validIds.has(id)) continue
    payload.add(id)
    let parentId = parentMap.get(id) ?? null
    while (parentId) {
      payload.add(parentId)
      parentId = parentMap.get(parentId) ?? null
    }
  }
  return Array.from(payload)
}

// 4. Error formatting & Cache invalidation
export function getRbacErrorMessage(
  error: unknown,
  t: (key: string) => string
): string {
  if (error instanceof ApiError) {
    const key = `rbac.error.${error.code}`
    const translated = t(key)
    if (translated !== key) return translated
    return error.message || t('common.retry')
  }
  return error instanceof Error ? error.message : t('common.retry')
}

export function getUserDisplayName(
  user: Pick<UserPublic, 'full_name' | 'email'>
): string {
  return user.full_name?.trim() || user.email
}

export function getTenantDisplayName(
  tenant?: Pick<TenantPublic, 'name'> | null
): string {
  return tenant?.name ?? ''
}

export async function invalidateRbacCaches(
  queryClient: QueryClient,
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  options: { invalidateNav?: boolean; invalidateWorkspaces?: boolean } = {}
): Promise<void> {
  if (!actorId) return
  const tasks: Promise<void>[] = []
  if (options.invalidateNav) {
    tasks.push(
      queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, tenantId, null, 'menus-me'),
      }),
      queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, tenantId, null, 'permissions-me'),
      })
    )
  }
  if (options.invalidateWorkspaces) {
    tasks.push(
      queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, tenantId, null, 'workspaces'),
      })
    )
  }
  await Promise.all(tasks)
}
