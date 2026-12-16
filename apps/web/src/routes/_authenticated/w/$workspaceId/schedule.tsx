import { createFileRoute, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { SchedulesPage } from '@/modules/agentscope/schedules-page'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/w/$workspaceId/schedule')(
  {
    beforeLoad: () => {
      if (!isModuleEnabled('agentscope')) throw notFound()
    },
    component: ScheduleRoute,
  },
)

function ScheduleRoute() {
  const { workspaceId } = Route.useParams()
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return (
    <SchedulesPage
      key={`${tenantId}/${workspaceId}/${userId}`}
      workspaceId={workspaceId}
    />
  )
}
