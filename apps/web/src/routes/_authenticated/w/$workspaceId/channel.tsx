import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { ChannelsPage } from '@/modules/agentscope/channels-page'
import type { ChannelFilters } from '@/modules/agentscope/api/channels'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/channel')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  validateSearch: (search: Record<string, unknown>): ChannelFilters => ({
    platform: search.platform === 'feishu' || search.platform === 'dingtalk' || search.platform === 'discord' ? search.platform : undefined,
    status: search.status === 'enabled' || search.status === 'disabled' || search.status === 'failed' ? search.status : undefined,
    page: typeof search.page === 'number' && Number.isInteger(search.page) && search.page > 1 && search.page <= 1_000_000 ? search.page : undefined,
  }),
  component: ChannelRoute,
})

function ChannelRoute() {
  const { workspaceId } = Route.useParams()
  const filters = Route.useSearch()
  const navigate = Route.useNavigate()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <ChannelsPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
      filters={filters}
      setFilters={(search) => { void navigate({ search, replace: true }) }}
    />
  )
}
