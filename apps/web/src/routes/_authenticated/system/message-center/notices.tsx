import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { parseNoticesSearch } from '@/modules/platform/notices/notice-helpers'
import { NoticesPage } from '@/modules/platform/notices/notices-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/notices'
)({
  validateSearch: parseNoticesSearch,
  component: NoticesRoute,
})

function NoticesRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <NoticesPage
      search={search}
      onSearchChange={(next) => {
        navigate({ search: next, replace: true })
      }}
    />
  )
}
