import { createFileRoute } from '@tanstack/react-router'
import {
  AgentResourceRoute,
  requireAgentModule,
} from '@/modules/agentscope/managed-route'
import { resourceSearch } from '@/modules/agentscope/route-search'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/skills')({
  beforeLoad: requireAgentModule,
  validateSearch: resourceSearch,
  component: SkillsRoute,
})

function SkillsRoute() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AgentResourceRoute
      workspaceId={workspaceId}
      kind='skill'
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  )
}
