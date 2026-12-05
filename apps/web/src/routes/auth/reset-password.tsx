import { createFileRoute } from '@tanstack/react-router'
import { ResetPasswordPage } from '@/modules/platform/auth/reset-password-page'

export const Route = createFileRoute('/auth/reset-password')({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    ...(typeof search.token === 'string' ? { token: search.token } : {}),
  }),
  component: ResetPasswordRouteComponent,
})

function ResetPasswordRouteComponent() {
  const { token } = Route.useSearch()
  return <ResetPasswordPage token={token} />
}
