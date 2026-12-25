import { createFileRoute } from '@tanstack/react-router'
import { parseTenantTemplatesSearch } from '@/modules/platform/tenants/tenant-helpers'
import { TenantTemplatesPage } from '@/modules/platform/tenants/tenant-templates-page'

export const Route = createFileRoute('/_authenticated/tenants/templates')({
  validateSearch: parseTenantTemplatesSearch,
  component: TenantTemplatesRoute,
})

function TenantTemplatesRoute() {
  const search = Route.useSearch()
  return <TenantTemplatesPage search={search} />
}
