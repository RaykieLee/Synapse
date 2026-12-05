import { createFileRoute, Outlet } from '@tanstack/react-router'
import { WorkspaceGuard } from '@/modules/platform/workspaces/workspace-guard'

export const Route = createFileRoute('/_authenticated/w/$workspaceId')({
  component: WorkspaceRouteLayout,
})

function WorkspaceRouteLayout() {
  const { workspaceId } = Route.useParams()
  return (
    <WorkspaceGuard workspaceId={workspaceId}>
      <Outlet />
    </WorkspaceGuard>
  )
}
