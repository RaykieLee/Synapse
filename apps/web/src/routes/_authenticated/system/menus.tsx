import { createFileRoute } from '@tanstack/react-router'
import { parseMenusSearch } from '@/modules/platform/menus/menu-helpers'
import { MenusPage } from '@/modules/platform/menus/menus-page'

export const Route = createFileRoute('/_authenticated/system/menus')({
  validateSearch: parseMenusSearch,
  component: SystemMenusRoute,
})

function SystemMenusRoute() {
  const search = Route.useSearch()
  return <MenusPage search={search} />
}
