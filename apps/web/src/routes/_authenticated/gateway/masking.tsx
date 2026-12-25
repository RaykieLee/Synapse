import { createFileRoute } from '@tanstack/react-router'
import { GatewaySection } from '@/modules/gateway/GatewaySection'

export const Route = createFileRoute('/_authenticated/gateway/masking')({
  component: GatewayMaskingRoute,
})

function GatewayMaskingRoute() {
  return <GatewaySection section="masking" />
}
