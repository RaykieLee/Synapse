import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { McpPage, type McpPageTab } from '@/modules/agentscope/mcp-page'
import { useAuthStore } from '@/stores/auth-store'

interface McpSearchParams {
  tab?: McpPageTab
}

export const Route = createFileRoute('/_authenticated/w/$workspaceId/mcp')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  validateSearch: (search: Record<string, unknown>): McpSearchParams => {
    const raw = search.tab
    if (raw === 'governance' || raw === 'endpoints' || raw === 'marketplace') {
      return { tab: raw }
    }
    return {}
  },
  component: McpRoute,
})

function McpRoute() {
  const { workspaceId } = Route.useParams()
  const { tab } = Route.useSearch()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <McpPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
      activeTab={tab ?? 'endpoints'}
    />
  )
}
