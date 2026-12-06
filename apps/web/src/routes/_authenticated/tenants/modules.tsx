import { createFileRoute } from '@tanstack/react-router'
import { PlatformModulesPage } from '@/modules/platform/tenants/platform-modules-page'
import { parseTenantModulesSearch } from '@/modules/platform/tenants/tenant-helpers'

export const Route = createFileRoute('/_authenticated/tenants/modules')({
  validateSearch: parseTenantModulesSearch,
  component: PlatformModulesRoute,
})

function PlatformModulesRoute() {
  const search = Route.useSearch()
  return <PlatformModulesPage search={search} />
}
