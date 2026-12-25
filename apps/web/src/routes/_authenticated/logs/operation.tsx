import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { parseOperationLogsSearch } from '@/modules/platform/logs/log-helpers'
import { OperationLogsPage } from '@/modules/platform/logs/operation-logs-page'

export const Route = createFileRoute('/_authenticated/logs/operation')({
  validateSearch: parseOperationLogsSearch,
  component: OperationLogsRoute,
})

function OperationLogsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <OperationLogsPage
      search={search}
      onSearchChange={(next) => {
        void navigate({ search: next, replace: true })
      }}
    />
  )
}
