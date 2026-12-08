import {
  createFileRoute,
  lazyRouteComponent,
  notFound,
} from '@tanstack/react-router'
import type { WorkbenchSearch } from '@/modules/agentscope/workbench-page'
import { isModuleEnabled } from '@/modules/registry'
import { useAuthStore } from '@/stores/auth-store'

function page(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
    ? value
    : undefined
}

const AgentWorkbench = lazyRouteComponent(
  () => import('@/modules/agentscope/workbench-page'),
  'AgentWorkbench'
)

export const Route = createFileRoute('/_authenticated/w/$workspaceId/agents')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  validateSearch: (search: Record<string, unknown>): WorkbenchSearch => ({
    workflows: page(search.workflows),
    history: page(search.history),
    run:
      typeof search.run === 'string' && /^[\da-f-]{36}$/i.test(search.run)
        ? search.run
        : undefined,
  }),
  component: AgentWorkbenchRoute,
})

function AgentWorkbenchRoute() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <AgentWorkbench
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  )
}
