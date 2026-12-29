import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { BotPage } from '@/modules/agentscope/bot-page'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/bot')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  component: BotRoute,
})

function BotRoute() {
  const { workspaceId } = Route.useParams()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <BotPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
    />
  )
}
