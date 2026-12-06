import { createFileRoute } from '@tanstack/react-router'
import { parseTenantsListSearch } from '@/modules/platform/tenants/tenant-helpers'
import { TenantsListPage } from '@/modules/platform/tenants/tenants-list-page'

export const Route = createFileRoute('/_authenticated/tenants/list')({
  validateSearch: parseTenantsListSearch,
  component: TenantsListRoute,
})

function TenantsListRoute() {
  const search = Route.useSearch()
  return <TenantsListPage search={search} />
}
