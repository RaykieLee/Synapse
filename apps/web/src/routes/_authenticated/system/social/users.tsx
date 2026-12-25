import { createFileRoute } from '@tanstack/react-router'
import { ExternalAccountsPage } from '@/modules/platform/identity/external-accounts-page'
import { parseExternalAccountsSearch } from '@/modules/platform/identity/identity-helpers'

export const Route = createFileRoute('/_authenticated/system/social/users')({
  validateSearch: parseExternalAccountsSearch,
  component: ExternalAccountsRoute,
})

function ExternalAccountsRoute() {
  const search = Route.useSearch() as ReturnType<
    typeof parseExternalAccountsSearch
  >
  return <ExternalAccountsPage search={search} />
}
