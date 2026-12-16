import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { ChatPage } from '@/modules/agentscope/chat/chat-page'
import { useAuthStore } from '@/stores/auth-store'

interface ChatSearch {
  sessionId?: string
  agentId?: string
}

export const Route = createFileRoute('/_authenticated/w/$workspaceId/chat')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  validateSearch: (search: Record<string, unknown>): ChatSearch => ({
    sessionId:
      typeof search.sessionId === 'string' && search.sessionId.trim()
        ? search.sessionId.trim()
        : undefined,
    agentId:
      typeof search.agentId === 'string' && search.agentId.trim()
        ? search.agentId.trim()
        : undefined,
  }),
  component: ChatRoute,
})

function ChatRoute() {
  const { workspaceId } = Route.useParams()
  const { sessionId, agentId } = Route.useSearch()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <ChatPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
      sessionId={sessionId}
      initialAgentId={agentId}
    />
  )
}
