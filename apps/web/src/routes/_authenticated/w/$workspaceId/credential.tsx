import {
  createFileRoute,
  lazyRouteComponent,
  notFound,
} from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { useAuthStore } from '@/stores/auth-store'

const CredentialsPage = lazyRouteComponent(
  () => import('@/modules/agentscope/credentials-page'),
  'CredentialsPage'
)

export const Route = createFileRoute(
  '/_authenticated/w/$workspaceId/credential'
)({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  component: CredentialRoute,
})

function CredentialRoute() {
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
