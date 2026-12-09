import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { NativeAgentPage } from '@/modules/agentscope/native-page'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/voice-profile')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  component: NativeRoute,
})

function NativeRoute() {
  const { workspaceId } = Route.useParams()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return <NativeAgentPage key={`${tenantId}/${workspaceId}/${userId}`} workspaceId={workspaceId} mode='unsupported' />
}
