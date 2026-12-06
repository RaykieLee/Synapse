import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'

export function useHasPermission(permissionCode: string): boolean {
  const user = useAuthStore((s) => s.user)
  const permissions = useContextStore((s) => s.permissions)
  return Boolean(user?.is_superuser) || permissions.includes(permissionCode)
}
