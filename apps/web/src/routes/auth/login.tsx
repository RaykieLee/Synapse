import { createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { LoginPage } from '@/modules/platform/auth/login-page'

export const Route = createFileRoute('/auth/login')({
  validateSearch: (
    search: Record<string, unknown>,
  ): { redirect?: string; reason?: string } => ({
    ...(typeof search.redirect === 'string' ? { redirect: search.redirect } : {}),
    ...(typeof search.reason === 'string' ? { reason: search.reason } : {}),
  }),
  beforeLoad: () => {
    if (useAuthStore.getState().accessToken) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: LoginRouteComponent,
})

function LoginRouteComponent() {
  const { redirect: redirectPath, reason } = Route.useSearch()
  return <LoginPage redirect={redirectPath} reason={reason} />
}
