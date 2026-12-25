import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { AgentStudioPage } from '@/modules/agentscope/agents/agent-studio-page'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute(
  '/_authenticated/w/$workspaceId/agent-library_/$agentId',
)({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  component: EditAgentStudioRoute,
})

function EditAgentStudioRoute() {
  const { workspaceId, agentId } = Route.useParams()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <AgentStudioPage
      key={`${tenantId}/${workspaceId}/${userId}/${agentId}`}
      workspaceId={workspaceId}
      agentId={agentId}
    />
  )
}
