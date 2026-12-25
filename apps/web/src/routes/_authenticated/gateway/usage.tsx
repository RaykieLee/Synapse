import { createFileRoute } from '@tanstack/react-router'
import { GatewaySection } from '@/modules/gateway/GatewaySection'

export const Route = createFileRoute('/_authenticated/gateway/usage')({
  component: GatewayUsageRoute,
})

function GatewayUsageRoute() {
  return <GatewaySection section="usage" />
}
