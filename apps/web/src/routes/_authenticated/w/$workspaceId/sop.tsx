import { createFileRoute } from '@tanstack/react-router'
import { SopPage } from '@/modules/agentscope/sop-page'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/sop')({
  component: SopRoute,
})

function SopRoute() {
  const { workspaceId } = Route.useParams()
  return <SopPage workspaceId={workspaceId} />
}
