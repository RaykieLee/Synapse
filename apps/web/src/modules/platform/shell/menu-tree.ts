import type { MenuPublic } from '@/api/generated'
import { enabledModuleCodes } from '@/modules/registry'

export interface MenuTreeNode {
  id: string
  title: string
  type: string
  routePath: string | null
  routeName: string | null
  icon: string | null
  permissionCode: string | null
  sort: number
  createdAt: string
  workspaceScoped: boolean
  children: MenuTreeNode[]
}

const MODULE_PERMISSION_PREFIX_MAP: Record<string, string> = {
  'business:item:': 'items',
}

const MODULE_ROUTE_PREFIX_MAP: Record<string, string> = {
  '/w/:workspaceId/items': 'items',
  '/items': 'items',
}

export function resolveMenuModuleCode(menu: Pick<MenuPublic, 'permission_code' | 'route_path'>): string {
  const perm = menu.permission_code ?? ''
  for (const [prefix, mod] of Object.entries(MODULE_PERMISSION_PREFIX_MAP)) {
    if (perm.startsWith(prefix)) return mod
  }
  const route = menu.route_path ?? ''
  for (const [prefix, mod] of Object.entries(MODULE_ROUTE_PREFIX_MAP)) {
    if (route === prefix || route.startsWith(`${prefix}/`)) return mod
  }
  return 'platform'
}

export function isWorkspaceScopedMenuPath(routePath: string | null | undefined): boolean {
  if (!routePath) return false
  return routePath.includes(':workspaceId') || routePath.includes('$workspaceId')
}

export function resolveMenuRoutePath(
  routePath: string | null | undefined,
  activeWorkspaceId: string | null | undefined,
): string | null {
  if (!routePath) return null
  if (isWorkspaceScopedMenuPath(routePath)) {
    if (!activeWorkspaceId) return null
    return routePath
      .replace(':workspaceId', activeWorkspaceId)
      .replace('$workspaceId', activeWorkspaceId)
  }
  return routePath
}

function compareMenuNodes(a: MenuTreeNode, b: MenuTreeNode): number {
  if (a.sort !== b.sort) return a.sort - b.sort
  return a.createdAt.localeCompare(b.createdAt)
}

/**
 * Build dynamic sidebar menu tree per UX spec §3.2:
 * - Filter is_active && is_visible && type !== 'button'
 * - Filter by enabled edition modules from build-manifest.ts / registry.ts
 * - Build tree via parent_id
 * - Sort by sort ASC, created_at ASC
 * - Prune empty directories recursively
 */
export function buildDynamicMenuTree(
  menus: readonly MenuPublic[],
  allowedModules: readonly string[] = enabledModuleCodes,
): {
  platformMenus: MenuTreeNode[]
  workspaceMenus: MenuTreeNode[]
} {
  const allowedSet = new Set(allowedModules)
  const filtered = menus.filter((menu) => {
    if (menu.is_active === false) return false
    if (menu.is_visible === false) return false
    if (menu.type === 'button') return false
    const moduleCode = resolveMenuModuleCode(menu)
    if (!allowedSet.has(moduleCode)) return false
    return true
  })

  const nodeMap = new Map<string, MenuTreeNode>()
  for (const menu of filtered) {
    nodeMap.set(menu.id, {
      id: menu.id,
      title: menu.title,
      type: menu.type ?? 'menu',
      routePath: menu.route_path ?? null,
      routeName: menu.route_name ?? null,
      icon: menu.icon ?? null,
      permissionCode: menu.permission_code ?? null,
      sort: menu.sort ?? 0,
      createdAt: menu.created_at ?? '',
      workspaceScoped: isWorkspaceScopedMenuPath(menu.route_path),
      children: [],
    })
  }

  const roots: MenuTreeNode[] = []
  for (const menu of filtered) {
    const node = nodeMap.get(menu.id)
    if (!node) continue
    const parent = menu.parent_id ? nodeMap.get(menu.parent_id) : undefined
    if (parent && parent.id !== node.id) {
      parent.children.push(node)
    } else {
      roots.push(node)
    }
  }

  const pruneAndSort = (nodes: MenuTreeNode[]): MenuTreeNode[] => {
    const result: MenuTreeNode[] = []
    for (const node of nodes) {
      const prunedChildren = pruneAndSort(node.children)
      node.children = prunedChildren
      // Prune empty directories (UX spec §3.2)
      if (node.type === 'directory' && node.children.length === 0) {
        continue
      }
      result.push(node)
    }
    result.sort(compareMenuNodes)
    return result
  }

  const sortedRoots = pruneAndSort(roots)
  const platformMenus: MenuTreeNode[] = []
  const workspaceMenus: MenuTreeNode[] = []

  for (const node of sortedRoots) {
    if (node.workspaceScoped) {
      workspaceMenus.push(node)
    } else {
      platformMenus.push(node)
    }
  }

  return { platformMenus, workspaceMenus }
}

/**
 * Find ancestor-to-leaf menu nodes matching the given pathname for multi-segment breadcrumbs.
 */
export function findMenuBreadcrumbChain(
  nodes: readonly MenuTreeNode[],
  pathname: string,
  activeWorkspaceId: string | null | undefined,
): MenuTreeNode[] {
  const normalizedPath =
    pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname

  for (const node of nodes) {
    const resolved = resolveMenuRoutePath(node.routePath, activeWorkspaceId)
    const normalizedRoute =
      resolved && resolved.length > 1 ? resolved.replace(/\/+$/, '') : resolved

    if (node.children.length > 0) {
      const childChain = findMenuBreadcrumbChain(
        node.children,
        normalizedPath,
        activeWorkspaceId,
      )
      if (childChain.length > 0) {
        return [node, ...childChain]
      }
    }

    if (normalizedRoute) {
      const exactMatch = normalizedPath === normalizedRoute
      const prefixMatch =
        normalizedRoute !== '/dashboard' &&
        normalizedRoute !== '/' &&
        normalizedPath.startsWith(`${normalizedRoute}/`)
      if (exactMatch || prefixMatch) {
        return [node]
      }
    }
  }

  return []
}

