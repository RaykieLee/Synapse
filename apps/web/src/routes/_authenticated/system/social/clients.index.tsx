import { createFileRoute } from '@tanstack/react-router'
import { ExternalConnectionsPage } from '@/modules/platform/identity/external-connections-page'
import { parseIdentitySearch } from '@/modules/platform/identity/identity-helpers'

export const Route = createFileRoute('/_authenticated/system/social/clients/')({
  validateSearch: parseIdentitySearch,
  component: ExternalConnectionsRoute,
})

function ExternalConnectionsRoute() {
  const search = Route.useSearch() as ReturnType<typeof parseIdentitySearch>
  return <ExternalConnectionsPage search={search} />
}
