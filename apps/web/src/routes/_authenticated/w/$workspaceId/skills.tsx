import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { SkillsPage } from '@/modules/agentscope/skills-page'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/skills')({
  beforeLoad: () => {
    if (!isModuleEnabled('agentscope')) throw notFound()
  },
  component: SkillsRoute,
})

function SkillsRoute() {
  const { workspaceId } = Route.useParams()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <SkillsPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
    />
  )
}
