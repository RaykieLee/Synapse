import { createFileRoute, redirect } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/')({
  beforeLoad: ({ params }) => {
    if (isModuleEnabled('items')) {
      throw redirect({
        to: '/w/$workspaceId/items',
        params: { workspaceId: params.workspaceId },
        replace: true,
      })
    }
  },
  component: WorkspaceIndexFallback,
})

function WorkspaceIndexFallback() {
  const workspace = useActiveWorkspace()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{workspace?.name ?? 'Workspace'}</CardTitle>
        <CardDescription>{workspace?.description || workspace?.slug}</CardDescription>
      </CardHeader>
    </Card>
  )
}
