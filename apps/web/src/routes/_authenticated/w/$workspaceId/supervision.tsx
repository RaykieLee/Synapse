import { createFileRoute } from '@tanstack/react-router'
import { SupervisionPage } from '@/modules/platform/supervision/supervision-page'

export const Route = createFileRoute(
  '/_authenticated/w/$workspaceId/supervision'
)({
  validateSearch: (search: Record<string, unknown>) => ({
    view: search.view === 'panel' ? ('panel' as const) : ('board' as const),
  }),
  component: SupervisionRoute,
})

function SupervisionRoute() {
  const { workspaceId } = Route.useParams()
  const { view } = Route.useSearch()
  return <SupervisionPage workspaceId={workspaceId} view={view} />
}
