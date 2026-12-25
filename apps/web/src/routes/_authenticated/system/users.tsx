import { createFileRoute } from '@tanstack/react-router'
import { parseUsersSearch } from '@/modules/platform/rbac/rbac-helpers'
import { UsersPage } from '@/modules/platform/rbac/users-page'

export const Route = createFileRoute('/_authenticated/system/users')({
  validateSearch: parseUsersSearch,
  component: SystemUsersRoute,
})

function SystemUsersRoute() {
  const search = Route.useSearch()
  return <UsersPage search={search} />
}
