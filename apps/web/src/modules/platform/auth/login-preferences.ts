import type { SystemSettingPublic } from '@/api/generated'
import { isSafeRedirectPath } from '@/lib/api-client'

export const LOGIN_ROUTE_SETTING_KEY = 'login.default_route'
export const DEFAULT_POST_LOGIN_PATH = '/dashboard'
export const AUTOMATIC_OIDC_SELECTION = '__automatic_oidc__'

export interface LoginRoutePreferences {
  oidc_connection_code: string
  post_login_path: string
  auto_redirect_oidc: boolean
}

const defaultPreferences: LoginRoutePreferences = {
  oidc_connection_code: '',
  post_login_path: DEFAULT_POST_LOGIN_PATH,
  auto_redirect_oidc: true,
}

export function isSupportedPostLoginPath(value: string): boolean {
  return (
    value === DEFAULT_POST_LOGIN_PATH ||
    /^\/w\/[0-9a-f-]+\/supervision(?:\?view=(?:board|panel))?$/i.test(value)
  )
}

export function readLoginRoutePreferences(
  settings: readonly SystemSettingPublic[] | undefined
): LoginRoutePreferences {
  const setting = settings?.find((item) => item.key === LOGIN_ROUTE_SETTING_KEY)
  if (!setting?.value) return defaultPreferences

  try {
    const value = JSON.parse(setting.value) as Record<string, unknown>
    const connectionCode =
      typeof value.oidc_connection_code === 'string' &&
      /^[a-zA-Z0-9_-]{0,64}$/.test(value.oidc_connection_code.trim())
        ? value.oidc_connection_code.trim()
        : ''
    const landingPath =
      typeof value.post_login_path === 'string' &&
      isSafeRedirectPath(value.post_login_path) &&
      isSupportedPostLoginPath(value.post_login_path)
        ? value.post_login_path
        : DEFAULT_POST_LOGIN_PATH

    return {
      oidc_connection_code: connectionCode,
      post_login_path: landingPath,
      auto_redirect_oidc: value.auto_redirect_oidc !== false,
    }
  } catch {
    return defaultPreferences
  }
}

export function resolvePostLoginPath(
  explicitPath: string | null | undefined,
  settings: readonly SystemSettingPublic[] | undefined
): string {
  const explicitPathname = explicitPath?.split(/[?#]/, 1)[0]
  if (
    explicitPath &&
    explicitPathname !== '/' &&
    isSafeRedirectPath(explicitPath)
  ) {
    return explicitPath
  }
  return readLoginRoutePreferences(settings).post_login_path
}

export function getCachedPostLoginPath(tenantId: string | null): string {
  if (!tenantId) return DEFAULT_POST_LOGIN_PATH
  try {
    const serialized = window.localStorage.getItem(
      `synapse:tenant-setting:${tenantId}:${LOGIN_ROUTE_SETTING_KEY}`
    )
    if (!serialized) return DEFAULT_POST_LOGIN_PATH
    const preferences = JSON.parse(serialized) as LoginRoutePreferences
    return isSafeRedirectPath(preferences.post_login_path) &&
      isSupportedPostLoginPath(preferences.post_login_path)
      ? preferences.post_login_path
      : DEFAULT_POST_LOGIN_PATH
  } catch {
    return DEFAULT_POST_LOGIN_PATH
  }
}

export function cacheLoginRoutePreferences(
  settings: readonly SystemSettingPublic[] | undefined
): void {
  const preferences = readLoginRoutePreferences(settings)
  const tenantId = settings?.find(
    (item) => item.key === LOGIN_ROUTE_SETTING_KEY
  )?.tenant_id
  if (!tenantId) return
  try {
    window.localStorage.setItem(
      `synapse:tenant-setting:${tenantId}:${LOGIN_ROUTE_SETTING_KEY}`,
      JSON.stringify(preferences)
    )
  } catch {
    return
  }
}

export function createWorkspaceSupervisionPath(
  workspaceId: string,
  view: 'board' | 'panel'
): string {
  return `/w/${workspaceId}/supervision?view=${view}`
}

export function supervisionPathSelection(path: string): {
  workspaceId: string
  view: 'board' | 'panel'
} | null {
  const match =
    /^\/w\/([0-9a-f-]+)\/supervision(?:\?view=(board|panel))?$/i.exec(path)
  if (!match) return null
  return {
    workspaceId: match[1],
    view: match[2] === 'panel' ? 'panel' : 'board',
  }
}
