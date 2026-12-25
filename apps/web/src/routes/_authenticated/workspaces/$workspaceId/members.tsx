import { createFileRoute } from '@tanstack/react-router'
import {
  parseWorkspaceMembersSearch,
  type WorkspaceMembersSearchParams,
} from '@/modules/platform/workspaces/workspace-helpers'
import { WorkspaceMembersPage } from '@/modules/platform/workspaces/workspace-members-page'

export const Route = createFileRoute(
  '/_authenticated/workspaces/$workspaceId/members',
)({
  validateSearch: (
    search: Record<string, unknown>,
  ): WorkspaceMembersSearchParams => parseWorkspaceMembersSearch(search),
  component: WorkspaceMembersRouteComponent,
})

function WorkspaceMembersRouteComponent() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  return <WorkspaceMembersPage workspaceId={workspaceId} search={search} />
}
