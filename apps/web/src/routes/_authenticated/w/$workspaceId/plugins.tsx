import { createFileRoute, notFound } from '@tanstack/react-router'
import { PluginCenter } from '@/modules/agentscope/plugin-center'
import { isModuleEnabled } from '@/modules/registry'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/plugins')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  validateSearch: (s: Record<string, unknown>) => ({
    q: typeof s.q === 'string' ? s.q.slice(0, 120) : undefined,
    page:
      typeof s.page === 'number' && Number.isSafeInteger(s.page) && s.page > 1
        ? s.page
        : undefined,
  }),
  component: Center,
})
function Center() {
  const { workspaceId } = Route.useParams()
  const { page, q } = Route.useSearch()
  const navigate = Route.useNavigate()
  const tenantId = useAuthStore((s) => s.tenantId)
  const user = useAuthStore((s) => s.user?.id)
  return (
    <PluginCenter
      key={tenantId + '/' + workspaceId + '/' + user}
      workspaceId={workspaceId}
      tenantId={tenantId}
      page={page ?? 1}
      q={q ?? ''}
      search={(q, page) =>
        void navigate({
          search: { q: q || undefined, page: page > 1 ? page : undefined },
          replace: true,
        })
      }
    />
  )
}
