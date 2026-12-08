import { createFileRoute, redirect } from '@tanstack/react-router'
import { LoginPage } from '@/modules/platform/auth/login-page'
import { getCachedPostLoginPath } from '@/modules/platform/auth/login-preferences'
import { useAuthStore } from '@/stores/auth-store'

export function parseLoginSearch(search: Record<string, unknown>): {
  redirect?: string
  reason?: string
  enterprise_ticket?: string
  oidc_error?: string
  manual?: boolean
} {
  return {
    ...(typeof search.redirect === 'string' && search.redirect.trim()
      ? { redirect: search.redirect }
      : {}),
    ...(typeof search.reason === 'string' && search.reason.trim()
      ? { reason: search.reason }
      : {}),
    ...(typeof search.enterprise_ticket === 'string' &&
    search.enterprise_ticket.trim()
      ? { enterprise_ticket: search.enterprise_ticket.trim() }
      : {}),
    ...(typeof search.oidc_error === 'string' && search.oidc_error.trim()
      ? { oidc_error: search.oidc_error.trim() }
      : {}),
    ...(search.manual === true || search.manual === 'true'
      ? { manual: true }
      : {}),
  }
}

export const Route = createFileRoute('/auth/login')({
  validateSearch: parseLoginSearch,
  beforeLoad: () => {
    const auth = useAuthStore.getState()
    if (auth.accessToken) {
      throw redirect({
        to: getCachedPostLoginPath(auth.tenantId) as '/dashboard',
      })
    }
  },
  component: LoginRouteComponent,
})

function LoginRouteComponent() {
  const {
    redirect: redirectPath,
    reason,
    enterprise_ticket: enterpriseTicket,
    oidc_error: oidcError,
    manual,
  } = Route.useSearch()
  return (
    <LoginPage
      redirect={redirectPath}
      reason={reason}
      enterpriseTicket={enterpriseTicket}
      oidcError={oidcError}
      manualLogin={manual}
    />
  )
}
