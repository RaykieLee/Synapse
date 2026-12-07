import { createFileRoute } from '@tanstack/react-router'
import { ExternalConnectionDetailPage } from '@/modules/platform/identity/external-connection-detail-page'

export const Route = createFileRoute(
  '/_authenticated/system/social/clients/$connectionId'
)({
  component: ExternalConnectionDetailRoute,
})

function ExternalConnectionDetailRoute() {
  const params = Route.useParams() as { connectionId: string }
  return (
    <ExternalConnectionDetailPage
      key={params.connectionId}
      connectionId={params.connectionId}
    />
  )
}
