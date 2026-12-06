import { createFileRoute } from '@tanstack/react-router'
import { DepartmentsPage } from '@/modules/platform/rbac/departments-page'
import { parseDepartmentsSearch } from '@/modules/platform/rbac/rbac-helpers'

export const Route = createFileRoute('/_authenticated/system/departments')({
  validateSearch: parseDepartmentsSearch,
  component: SystemDepartmentsRoute,
})

function SystemDepartmentsRoute() {
  const search = Route.useSearch()
  return <DepartmentsPage search={search} />
}
