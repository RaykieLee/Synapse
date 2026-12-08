import { createFileRoute } from '@tanstack/react-router'
import {
  AgentResourceRoute,
  requireAgentModule,
} from '@/modules/agentscope/managed-route'
import { resourceSearch } from '@/modules/agentscope/route-search'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/mcp')({
  beforeLoad: requireAgentModule,
  validateSearch: resourceSearch,
  component: McpRoute,
})

function McpRoute() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AgentResourceRoute
      workspaceId={workspaceId}
      kind='mcp'
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  )
}
