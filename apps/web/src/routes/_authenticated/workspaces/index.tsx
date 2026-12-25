import { createFileRoute } from '@tanstack/react-router'
import { WorkspaceDirectoryPage } from '@/modules/platform/workspaces/workspace-directory-page'
import {
  parseWorkspacesSearch,
  type WorkspacesSearchParams,
} from '@/modules/platform/workspaces/workspace-helpers'

export const Route = createFileRoute('/_authenticated/workspaces/')({
  validateSearch: (search: Record<string, unknown>): WorkspacesSearchParams =>
    parseWorkspacesSearch(search),
  component: WorkspacesIndexRouteComponent,
})

function WorkspacesIndexRouteComponent() {
  const search = Route.useSearch()
  return <WorkspaceDirectoryPage search={search} />
}
