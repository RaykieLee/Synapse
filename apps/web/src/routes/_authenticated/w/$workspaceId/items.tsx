import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { ItemsWorkspacePage } from '@/modules/items/views/items-workspace-page'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/items')({
  beforeLoad: () => {
    if (!isModuleEnabled('items')) {
      throw notFound()
    }
  },
  component: ItemsWorkspaceRoute,
})

function ItemsWorkspaceRoute() {
  const { workspaceId } = Route.useParams()
  return <ItemsWorkspacePage workspaceId={workspaceId} />
}
