import { createFileRoute } from '@tanstack/react-router'
import {
  AgentResourceRoute,
  requireAgentModule,
} from '@/modules/agentscope/managed-route'
import { resourceSearch } from '@/modules/agentscope/route-search'

export const Route = createFileRoute(
  '/_authenticated/w/$workspaceId/voice-profile'
)({
  beforeLoad: requireAgentModule,
  validateSearch: resourceSearch,
  component: VoiceProfileRoute,
})

function VoiceProfileRoute() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AgentResourceRoute
      workspaceId={workspaceId}
      kind='voice'
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  )
}
