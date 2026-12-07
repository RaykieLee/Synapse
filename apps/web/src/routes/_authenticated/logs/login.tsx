import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { parseLoginLogsSearch } from '@/modules/platform/logs/log-helpers'
import { LoginLogsPage } from '@/modules/platform/logs/login-logs-page'

export const Route = createFileRoute('/_authenticated/logs/login')({
  validateSearch: parseLoginLogsSearch,
  component: LoginLogsRoute,
})

function LoginLogsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <LoginLogsPage
      search={search}
      onSearchChange={(next) => {
        void navigate({ search: next, replace: true })
      }}
    />
  )
}
