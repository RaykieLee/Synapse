import { createFileRoute } from '@tanstack/react-router'
import { GatewaySection } from '@/modules/gateway/GatewaySection'

export const Route = createFileRoute('/_authenticated/gateway/keys')({
  component: GatewayKeysRoute,
})

function GatewayKeysRoute() {
  return <GatewaySection section="keys" />
}
