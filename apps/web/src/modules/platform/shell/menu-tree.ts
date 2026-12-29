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
  'gateway:': 'gateway',
  'agent:': 'agentscope',
}

const MODULE_ROUTE_PREFIX_MAP: Record<string, string> = {
  '/w/:workspaceId/items': 'items',
  '/w/:workspaceId/agents': 'agentscope',
  '/w/:workspaceId/agent-library': 'agentscope',
  '/w/:workspaceId/chat': 'agentscope',
  '/w/:workspaceId/sessions': 'agentscope',
  '/w/:workspaceId/bot': 'agentscope',
  '/w/:workspaceId/sop': 'agentscope',
  '/w/:workspaceId/credential': 'agentscope',
  '/w/:workspaceId/knowledge': 'agentscope',
  '/w/:workspaceId/mcp': 'agentscope',
  '/w/:workspaceId/skills': 'agentscope',
  '/w/:workspaceId/schedule': 'agentscope',
  '/w/:workspaceId/channel': 'agentscope',
  '/w/:workspaceId/voice-profile': 'agentscope',
  '/items': 'items',
  '/gateway': 'gateway',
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

function isGovernanceNode(node: MenuTreeNode): boolean {
  if (node.routePath === '/tenants' || node.routePath === '/system/menus') {
    return true
  }
  return Boolean(node.permissionCode?.startsWith('platform:'))
}

function splitGovernanceChildren(
  nodes: readonly MenuTreeNode[],
  isSuperuser: boolean,
  governanceOut: MenuTreeNode[],
): MenuTreeNode[] {
  const remaining: MenuTreeNode[] = []

  for (const node of nodes) {
    if (node.routePath === '/workspaces') {
      continue
    }

    if (isGovernanceNode(node)) {
      if (isSuperuser) {
        if (node.routePath === '/tenants' && node.children.length > 0) {
          governanceOut.push(...node.children)
        } else {
          governanceOut.push(node)
        }
      }
      continue
    }

    if (node.children.length > 0) {
      const filteredChildren = splitGovernanceChildren(
        node.children,
        isSuperuser,
        governanceOut,
      )
      if (node.type === 'directory' && filteredChildren.length === 0) {
        continue
      }
      remaining.push({
        ...node,
        children: filteredChildren,
      })
      continue
    }

    remaining.push(node)
  }

  return remaining
}

export const AGENTSCOPE_CORE_GROUP_ID = 'agentscope-core-group'

interface AgentSidebarItemSpec {
  routePath: string
  title: string
  icon: string
  routeName: string
  fallbackWhenAgentReadable?: boolean
}

const AGENTSCOPE_CORE_SPECS: readonly AgentSidebarItemSpec[] = [
  {
    routePath: '/w/:workspaceId/agents',
    title: '智能体工作台',
    icon: 'lucide:layout-grid',
    routeName: 'AgentWorkbench',
  },
  {
    routePath: '/w/:workspaceId/agent-library',
    title: '智能体',
    icon: 'lucide:bot',
    routeName: 'WorkspaceAgentLibrary',
  },
  {
    routePath: '/w/:workspaceId/chat',
    title: '对话',
    icon: 'lucide:message-square',
    routeName: 'WorkspaceAgentChat',
  },
  {
    routePath: '/w/:workspaceId/sessions',
    title: '会话',
    icon: 'lucide:history',
    routeName: 'WorkspaceAgentSessions',
  },
  {
    routePath: '/w/:workspaceId/bot',
    title: 'Bot',
    icon: 'lucide:bot',
    routeName: 'WorkspaceBot',
  },
  {
    routePath: '/w/:workspaceId/schedule',
    title: '定时任务',
    icon: 'lucide:calendar-clock',
    routeName: 'WorkspaceAgentSchedule',
  },
  {
    routePath: '/w/:workspaceId/channel',
    title: '外部渠道',
    icon: 'lucide:radio',
    routeName: 'WorkspaceAgentChannel',
  },
]

const AGENTSCOPE_STANDALONE_SPECS: readonly AgentSidebarItemSpec[] = [
  {
    routePath: '/w/:workspaceId/credential',
    title: '模型与凭据',
    icon: 'lucide:key-round',
    routeName: 'WorkspaceAgentCredentials',
  },
  {
    routePath: '/w/:workspaceId/knowledge',
    title: '知识库',
    icon: 'lucide:book-open',
    routeName: 'WorkspaceAgentKnowledge',
  },
  {
    routePath: '/w/:workspaceId/mcp',
    title: 'MCP',
    icon: 'lucide:plug',
    routeName: 'WorkspaceAgentMcp',
  },
  {
    routePath: '/w/:workspaceId/skills',
    title: '技能',
    icon: 'lucide:sparkles',
    routeName: 'WorkspaceAgentSkills',
  },
  {
    routePath: '/w/:workspaceId/sop',
    title: 'SOP',
    icon: 'lucide:workflow',
    routeName: 'WorkspaceAgentSop',
    fallbackWhenAgentReadable: true,
  },
]

function normalizeWorkspaceAgentPath(routePath: string | null | undefined): string | null {
  if (!routePath) return null
  return routePath.replace('$workspaceId', ':workspaceId').replace(/\/+$/, '')
}

function flattenMenuNodes(nodes: readonly MenuTreeNode[]): MenuTreeNode[] {
  const result: MenuTreeNode[] = []
  for (const node of nodes) {
    result.push(node)
    if (node.children.length > 0) {
      result.push(...flattenMenuNodes(node.children))
    }
  }
  return result
}

/**
 * Reorganize workspace-scoped AgentScope menus for the left sidebar without
 * adding a "platform config" group:
 * - Concise "智能体" section: workbench, agents, chat, sessions, schedules, channels
 * - Independent top-level workspace entries: credentials, knowledge, MCP, skills, SOP
 * - Preserves non-AgentScope workspace modules (e.g. items)
 */
export function organizeWorkspaceAgentMenus(
  workspaceMenus: readonly MenuTreeNode[],
  rawMenus: readonly MenuPublic[] = [],
  allowedModules: readonly string[] = enabledModuleCodes,
): MenuTreeNode[] {
  if (!allowedModules.includes('agentscope')) {
    return [...workspaceMenus]
  }

  const allNodes = flattenMenuNodes(workspaceMenus)
  const agentNodesByPath = new Map<string, MenuTreeNode>()
  const otherWorkspaceMenus: MenuTreeNode[] = []

  for (const node of workspaceMenus) {
    const mod = resolveMenuModuleCode({
      permission_code: node.permissionCode,
      route_path: node.routePath,
    })
    if (mod !== 'agentscope') {
      otherWorkspaceMenus.push(node)
    }
  }

  for (const node of allNodes) {
    const normalized = normalizeWorkspaceAgentPath(node.routePath)
    if (!normalized) continue
    const mod = resolveMenuModuleCode({
      permission_code: node.permissionCode,
      route_path: node.routePath,
    })
    if (mod === 'agentscope') {
      agentNodesByPath.set(normalized, node)
    }
  }

  if (agentNodesByPath.size === 0) {
    return [...workspaceMenus]
  }

  const rawByPath = new Map<string, MenuPublic>()
  for (const raw of rawMenus) {
    const normalized = normalizeWorkspaceAgentPath(raw.route_path)
    if (normalized) rawByPath.set(normalized, raw)
  }

  const resolveSpecNode = (
    spec: AgentSidebarItemSpec,
    index: number,
  ): MenuTreeNode | null => {
    const existing = agentNodesByPath.get(spec.routePath)
    if (existing) {
      return {
        ...existing,
        title: spec.title,
        icon: spec.icon,
        sort: index,
        children: [],
      }
    }
    if (!spec.fallbackWhenAgentReadable) {
      return null
    }
    const raw = rawByPath.get(spec.routePath)
    if (raw && raw.is_active === false) {
      return null
    }
    return {
      id: raw?.id ?? `agentscope-entry-${spec.routeName.toLowerCase()}`,
      title: spec.title,
      type: 'menu',
      routePath: spec.routePath,
      routeName: raw?.route_name ?? spec.routeName,
      icon: spec.icon,
      permissionCode: raw?.permission_code ?? 'agent:read',
      sort: index,
      createdAt: raw?.created_at ?? '',
      workspaceScoped: true,
      children: [],
    }
  }

  const coreChildren = AGENTSCOPE_CORE_SPECS.map((spec, idx) =>
    resolveSpecNode(spec, idx),
  ).filter((node): node is MenuTreeNode => node !== null)

  const standaloneItems = AGENTSCOPE_STANDALONE_SPECS.map((spec, idx) =>
    resolveSpecNode(spec, 100 + idx),
  ).filter((node): node is MenuTreeNode => node !== null)

  const organized: MenuTreeNode[] = []
  if (coreChildren.length > 0) {
    organized.push({
      id: AGENTSCOPE_CORE_GROUP_ID,
      title: '智能体',
      type: 'directory',
      routePath: null,
      routeName: 'AgentScopeCore',
      icon: 'lucide:bot',
      permissionCode: 'agent:read',
      sort: 0,
      createdAt: '',
      workspaceScoped: true,
      children: coreChildren,
    })
  }
  organized.push(...standaloneItems)
  organized.push(...otherWorkspaceMenus)

  return organized
}

/**
 * Partition non-workspace sidebar menus into:
 * - tenantMenus: organization & system menus (excluding /workspaces, /tenants/*, /system/menus)
 * - governanceMenus: /tenants/* children + /system/menus (only for superusers)
 */
export function partitionSidebarMenuGroups(
  platformMenus: readonly MenuTreeNode[],
  options: { isSuperuser: boolean },
): {
  tenantMenus: MenuTreeNode[]
  governanceMenus: MenuTreeNode[]
} {
  const governanceMenus: MenuTreeNode[] = []
  const tenantMenus = splitGovernanceChildren(
    platformMenus,
    options.isSuperuser,
    governanceMenus,
  )
  return { tenantMenus, governanceMenus }
}


