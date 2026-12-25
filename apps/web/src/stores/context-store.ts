import { create } from 'zustand'
import type {
  MenuPublic,
  TenantMembershipPublic,
  WorkspacePublic,
} from '@/api/generated'

const RECENT_WORKSPACE_PREFIX = 'synapse:recent-workspace'

export function recentWorkspaceStorageKey(
  actorId: string,
  tenantId: string,
): string {
  return `${RECENT_WORKSPACE_PREFIX}:${actorId}:${tenantId}`
}

export function getRecentWorkspaceId(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
): string | null {
  if (!actorId || !tenantId || typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(
      recentWorkspaceStorageKey(actorId, tenantId),
    )
  } catch {
    return null
  }
}

export function setRecentWorkspaceId(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
  workspaceId: string,
): void {
  if (!actorId || !tenantId || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      recentWorkspaceStorageKey(actorId, tenantId),
      workspaceId,
    )
  } catch {
    // Ignore storage failures
  }
}

export function clearRecentWorkspaceId(
  actorId: string | null | undefined,
  tenantId: string | null | undefined,
): void {
  if (!actorId || !tenantId || typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(recentWorkspaceStorageKey(actorId, tenantId))
  } catch {
    // Ignore storage failures
  }
}

/**
 * Resolve safe workspace navigation target when switching workspaces:
 * - /w/$old/items/$detailId -> /w/$new/items (never carry detail IDs across workspaces)
 * - /w/$old/items -> /w/$new/items
 * - /w/$old -> /w/$new
 * - Tenant/global routes (/dashboard, /system/*, /profile) stay in place (returns null)
 */
export function resolveWorkspaceSwitchPath(
  currentPathname: string,
  nextWorkspaceId: string,
): string | null {
  const match = /^\/w\/[^/]+(\/.*)?$/.exec(currentPathname)
  if (!match) return null
  const suffix = match[1] ?? ''
  const segments = suffix.split('/').filter(Boolean)
  if (segments.length === 0) {
    return `/w/${nextWorkspaceId}`
  }
  return `/w/${nextWorkspaceId}/${segments[0]}`
}

export interface ContextState {
  workspaceId: string | null
  tenants: TenantMembershipPublic[]
  workspaces: WorkspacePublic[]
  menus: MenuPublic[]
  permissions: string[]
  announcement: string
  announcementSeq: number
  setWorkspaceId: (workspaceId: string | null) => void
  setTenants: (tenants: TenantMembershipPublic[]) => void
  setWorkspaces: (workspaces: WorkspacePublic[]) => void
  setMenus: (menus: MenuPublic[]) => void
  setPermissions: (permissions: string[]) => void
  announce: (message: string) => void
  resetContext: () => void
}

export const useContextStore = create<ContextState>((set) => ({
  workspaceId: null,
  tenants: [],
  workspaces: [],
  menus: [],
  permissions: [],
  announcement: '',
  announcementSeq: 0,

  setWorkspaceId: (workspaceId) => set({ workspaceId }),
  setTenants: (tenants) => set({ tenants }),
  setWorkspaces: (workspaces) => set({ workspaces }),
  setMenus: (menus) => set({ menus }),
  setPermissions: (permissions) => set({ permissions }),
  announce: (message) =>
    set((state) => ({
      announcement: message,
      announcementSeq: state.announcementSeq + 1,
    })),
  resetContext: () =>
    set({
      workspaceId: null,
      tenants: [],
      workspaces: [],
      menus: [],
      permissions: [],
    }),
}))

export function hasPermission(
  permissions: readonly string[],
  code: string | null | undefined,
  isSuperuser = false,
): boolean {
  if (!code) return true
  if (isSuperuser) return true
  return permissions.includes(code)
}
