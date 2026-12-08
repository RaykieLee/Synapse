import {
  createFileRoute,
  lazyRouteComponent,
  notFound,
} from '@tanstack/react-router'
import { workbenchSearch } from '@/modules/agentscope/route-search'
import { isModuleEnabled } from '@/modules/registry'
import { useAuthStore } from '@/stores/auth-store'

const AgentWorkbench = lazyRouteComponent(
  () => import('@/modules/agentscope/workbench-page'),
  'AgentWorkbench'
)

export const Route = createFileRoute('/_authenticated/w/$workspaceId/sop')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  validateSearch: workbenchSearch,
  component: SopRoute,
})

function SopRoute() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <AgentWorkbench
      key={`${tenantId}/${workspaceId}/${userId}`}
      kind='sop'
      workspaceId={workspaceId}
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  )
}
