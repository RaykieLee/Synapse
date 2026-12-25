import type { MenuPublic } from '@/api/generated'
import type { BuildManifest } from '@/modules/build-manifest'
import { apiRequest } from '@/lib/api-client'

export function getMyMenus(): Promise<MenuPublic[]> {
  return apiRequest<MenuPublic[]>('/menus/me')
}

export function getMyPermissions(): Promise<string[]> {
  return apiRequest<string[]>('/permissions/me')
}

export function getRuntimeManifest(): Promise<BuildManifest> {
  return apiRequest<BuildManifest>('/platform/modules/manifest', {
    skipAuthRedirect: true,
  })
}
