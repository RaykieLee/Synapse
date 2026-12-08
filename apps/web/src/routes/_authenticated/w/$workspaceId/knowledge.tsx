import { createFileRoute } from '@tanstack/react-router'
import {
  AgentResourceRoute,
  requireAgentModule,
} from '@/modules/agentscope/managed-route'
import { resourceSearch } from '@/modules/agentscope/route-search'

export const Route = createFileRoute(
  '/_authenticated/w/$workspaceId/knowledge'
)({
  beforeLoad: requireAgentModule,
  validateSearch: resourceSearch,
  component: KnowledgeRoute,
})

function KnowledgeRoute() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AgentResourceRoute
      workspaceId={workspaceId}
      kind='knowledge'
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  )
}
