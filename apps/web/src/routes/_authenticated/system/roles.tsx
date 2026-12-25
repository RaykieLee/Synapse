import { createFileRoute } from '@tanstack/react-router'
import { parseRolesSearch } from '@/modules/platform/rbac/rbac-helpers'
import { RolesPage } from '@/modules/platform/rbac/roles-page'

export const Route = createFileRoute('/_authenticated/system/roles')({
  validateSearch: parseRolesSearch,
  component: SystemRolesRoute,
})

function SystemRolesRoute() {
  const search = Route.useSearch()
  return <RolesPage search={search} />
}
