import {
  createFileRoute,
  lazyRouteComponent,
  notFound,
} from '@tanstack/react-router'
import { sessionSearch } from '@/modules/agentscope/route-search'
import { isModuleEnabled } from '@/modules/registry'
import { useAuthStore } from '@/stores/auth-store'

const ConversationsPage = lazyRouteComponent(
  () => import('@/modules/agentscope/chat/conversations-page'),
  'ConversationsPage'
)

export const Route = createFileRoute('/_authenticated/w/$workspaceId/sessions')(
  {
    beforeLoad: () => {
      if (!isModuleEnabled('agentscope')) throw notFound()
    },
    validateSearch: sessionSearch,
    component: SessionsWorkspaceRoute,
  }
)

function SessionsWorkspaceRoute() {
  const { workspaceId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <ConversationsPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      mode='sessions'
      workspaceId={workspaceId}
      search={search}
      onSearch={(next) => void navigate({ search: next })}
    />
  )
}
