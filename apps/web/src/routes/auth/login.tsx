import { createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { LoginPage } from '@/modules/platform/auth/login-page'

export function parseLoginSearch(search: Record<string, unknown>): {
  redirect?: string
  reason?: string
  enterprise_ticket?: string
  oidc_error?: string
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
  }
}

export const Route = createFileRoute('/auth/login')({
  validateSearch: parseLoginSearch,
  beforeLoad: () => {
    if (useAuthStore.getState().accessToken) {
      throw redirect({ to: '/dashboard' })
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
  } = Route.useSearch()
  return (
    <LoginPage
      redirect={redirectPath}
      reason={reason}
      enterpriseTicket={enterpriseTicket}
      oidcError={oidcError}
    />
  )
}
