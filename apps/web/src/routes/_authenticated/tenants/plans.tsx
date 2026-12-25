import { createFileRoute } from '@tanstack/react-router'
import { parseTenantPlansSearch } from '@/modules/platform/tenants/tenant-helpers'
import { TenantPlansPage } from '@/modules/platform/tenants/tenant-plans-page'

export const Route = createFileRoute('/_authenticated/tenants/plans')({
  validateSearch: parseTenantPlansSearch,
  component: TenantPlansRoute,
})

function TenantPlansRoute() {
  const search = Route.useSearch()
  return <TenantPlansPage search={search} />
}
