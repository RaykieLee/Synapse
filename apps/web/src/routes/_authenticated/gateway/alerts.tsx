import { createFileRoute } from '@tanstack/react-router'
import { GatewaySection } from '@/modules/gateway/GatewaySection'

export const Route = createFileRoute('/_authenticated/gateway/alerts')({
  component: GatewayAlertsRoute,
})

function GatewayAlertsRoute() {
  return <GatewaySection section="alerts" />
}
