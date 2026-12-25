import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'

export const MENU_TYPES = ['directory', 'menu', 'button'] as const
export type MenuType = (typeof MENU_TYPES)[number]

export type MenusSearchParams = {
  keyword?: string
  type?: MenuType
}

export type MenuTreeNode = {
  menu: import('@/api/generated').MenuPublic
  children: MenuTreeNode[]
}

export function parseMenusSearch(
  search: Record<string, unknown>
): MenusSearchParams {
  const result: MenusSearchParams = {}
  if (typeof search.keyword === 'string' && search.keyword.trim()) {
    result.keyword = search.keyword.trim()
  }
  if (
    typeof search.type === 'string' &&
    MENU_TYPES.includes(search.type as MenuType)
  ) {
    result.type = search.type as MenuType
  }
  return result
}

export function mergeMenusSearch(
  previous: MenusSearchParams,
  next: Partial<MenusSearchParams>
): MenusSearchParams {
  const merged: Record<string, unknown> = { ...previous, ...next }
  for (const key of ['keyword', 'type'] as const) {
    if (merged[key] === undefined || merged[key] === '') delete merged[key]
  }
  return merged as MenusSearchParams
}

export function buildMenuTree(
  menus: readonly import('@/api/generated').MenuPublic[]
): MenuTreeNode[] {
  const nodeMap = new Map<string, MenuTreeNode>()
  for (const menu of menus) {
    nodeMap.set(menu.id, { menu, children: [] })
  }
  const roots: MenuTreeNode[] = []
  for (const menu of menus) {
    const node = nodeMap.get(menu.id)!
    const parent = menu.parent_id ? nodeMap.get(menu.parent_id) : undefined
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }
  const sortNodes = (nodes: MenuTreeNode[]) => {
    nodes.sort(
      (a, b) =>
        (a.menu.sort ?? 0) - (b.menu.sort ?? 0) ||
        (a.menu.created_at ?? '').localeCompare(b.menu.created_at ?? '')
    )
    for (const node of nodes) sortNodes(node.children)
  }
  sortNodes(roots)
  return roots
}

export function filterMenuTree(
  nodes: readonly MenuTreeNode[],
  keyword: string,
  type?: MenuType,
  translate?: (key: string) => string
): MenuTreeNode[] {
  const needle = keyword.trim().toLowerCase()
  const matches = (menu: import('@/api/generated').MenuPublic) => {
    if (type && menu.type !== type) return false
    if (!needle) return true
    const translated = translate ? translate(menu.title) : null
    return [
      menu.title,
      translated,
      menu.permission_code,
      menu.route_path,
      menu.route_name,
    ].some((value) => value?.toLowerCase().includes(needle))
  }
  const walk = (list: readonly MenuTreeNode[]): MenuTreeNode[] =>
    list.flatMap((node) => {
      const children = walk(node.children)
      if (matches(node.menu) || children.length > 0) {
        return [{ menu: node.menu, children }]
      }
      return []
    })
  return walk(nodes)
}

export function collectMenuIds(nodes: readonly MenuTreeNode[]): string[] {
  return nodes.flatMap((node) => [
    node.menu.id,
    ...collectMenuIds(node.children),
  ])
}

export function collectDescendantIds(
  nodes: readonly MenuTreeNode[],
  menuId: string
): Set<string> {
  const result = new Set<string>()
  const collect = (list: readonly MenuTreeNode[]) => {
    for (const node of list) {
      result.add(node.menu.id)
      collect(node.children)
    }
  }
  const find = (list: readonly MenuTreeNode[]): boolean => {
    for (const node of list) {
      if (node.menu.id === menuId) {
        collect(node.children)
        return true
      }
      if (find(node.children)) return true
    }
    return false
  }
  find(nodes)
  return result
}

export type MenuParentOption = {
  id: string
  label: string
  disabled: boolean
  depth: number
}

export function flattenMenuParentOptions(
  nodes: readonly MenuTreeNode[],
  excluded: ReadonlySet<string>
): MenuParentOption[] {
  const options: MenuParentOption[] = []
  const walk = (list: readonly MenuTreeNode[], depth: number) => {
    for (const node of list) {
      options.push({
        id: node.menu.id,
        label: node.menu.title,
        disabled: excluded.has(node.menu.id),
        depth,
      })
      walk(node.children, depth + 1)
    }
  }
  walk(nodes, 0)
  return options
}

export function collectExpandableIds(nodes: readonly MenuTreeNode[]): string[] {
  const ids: string[] = []
  const walk = (list: readonly MenuTreeNode[]) => {
    for (const node of list) {
      if (node.children.length > 0) {
        ids.push(node.menu.id)
        walk(node.children)
      }
    }
  }
  walk(nodes)
  return ids
}

export function menusQueryKey(
  actorId: string | null | undefined,
  tenantId: string | null | undefined
) {
  return synapseQueryKey(actorId, tenantId, null, 'platform-menus')
}

export function getMenusErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 400) {
      if (/child/i.test(error.message)) {
        return translate('menus.error.hasChildren')
      }
      if (/own parent|cannot be a child/i.test(error.message)) {
        return translate('menus.error.parentCycle')
      }
      if (/parent/i.test(error.message))
        return translate('menus.error.parentMissing')
    }
    if (error.status === 409) return translate('menus.error.permissionConflict')
    if (error.status === 403) return translate('menus.error.forbidden')
    if (error.status === 404) return translate('menus.error.notFound')
  }
  return translate('menus.error.generic')
}
