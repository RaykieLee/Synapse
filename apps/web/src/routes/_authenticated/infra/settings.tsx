import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { parseSettingsSearch } from '@/modules/platform/configuration/configuration-helpers'
import { SettingsPage } from '@/modules/platform/configuration/settings-page'

export const Route = createFileRoute('/_authenticated/infra/settings')({
  validateSearch: parseSettingsSearch,
  component: InfraSettingsRoute,
})

function InfraSettingsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <SettingsPage
      search={search}
      onSearchChange={(next) => {
        navigate({
          search: next,
          replace: true,
        })
      }}
    />
  )
}
