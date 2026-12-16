import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { UnsupportedFeatureNotice } from '@/modules/agentscope/unsupported-notice'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute(
  '/_authenticated/w/$workspaceId/voice-profile',
)({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  component: VoiceProfileRoute,
})

function VoiceProfileRoute() {
  const { workspaceId } = Route.useParams()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <UnsupportedFeatureNotice
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
      feature='voice-profile'
    />
  )
}
