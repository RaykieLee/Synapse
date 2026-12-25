import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { CredentialsPage } from '@/modules/agentscope/credentials-page'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute(
  '/_authenticated/w/$workspaceId/credential',
)({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  component: CredentialsRoute,
})

function CredentialsRoute() {
  const { workspaceId } = Route.useParams()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <CredentialsPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
    />
  )
}
