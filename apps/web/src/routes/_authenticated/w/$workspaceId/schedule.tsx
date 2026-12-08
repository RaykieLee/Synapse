import { createFileRoute } from '@tanstack/react-router'
import {
  AgentScheduleRoute,
  requireAgentModule,
} from '@/modules/agentscope/managed-route'
import { scheduleSearch } from '@/modules/agentscope/route-search'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/schedule')(
  {
    beforeLoad: requireAgentModule,
    validateSearch: scheduleSearch,
    component: ScheduleRoute,
  }
)

function ScheduleRoute() {
  const { workspaceId } = Route.useParams()
  const { page } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <AgentScheduleRoute
      workspaceId={workspaceId}
      page={page ?? 1}
      onPage={(nextPage) => void navigate({ search: { page: nextPage } })}
    />
  )
}
