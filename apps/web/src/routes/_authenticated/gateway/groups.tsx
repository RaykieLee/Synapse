import { createFileRoute } from '@tanstack/react-router'
import { GatewaySection } from '@/modules/gateway/GatewaySection'

export const Route = createFileRoute('/_authenticated/gateway/groups')({
  component: GatewayGroupsRoute,
})

function GatewayGroupsRoute() {
  return <GatewaySection section="groups" />
}
