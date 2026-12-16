import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { SessionsPage } from '@/modules/agentscope/sessions-page'
import { useAuthStore } from '@/stores/auth-store'

interface SessionsSearch {
  q?: string
  page?: number
  page_size?: 10 | 20 | 50
}

function toOptionalPage(raw: unknown): number | undefined {
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 1) return undefined
  return Math.min(10000, Math.floor(num))
}

function toOptionalPageSize(raw: unknown): 10 | 20 | 50 | undefined {
  const num = Number(raw)
  if (num === 10 || num === 20 || num === 50) return num
  return undefined
}

export const Route = createFileRoute('/_authenticated/w/$workspaceId/sessions')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  validateSearch: (search: Record<string, unknown>): SessionsSearch => ({
    q: typeof search.q === 'string' && search.q.trim() ? search.q.trim() : undefined,
    page: toOptionalPage(search.page),
    page_size: toOptionalPageSize(search.page_size),
  }),
  component: SessionsRoute,
})

function SessionsRoute() {
  const { workspaceId } = Route.useParams()
  const { q, page, page_size } = Route.useSearch()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <SessionsPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
      searchQuery={q ?? ''}
      page={page ?? 1}
      pageSize={page_size ?? 20}
    />
  )
}
