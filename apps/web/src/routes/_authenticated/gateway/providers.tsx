import { createFileRoute } from '@tanstack/react-router'
import { GatewaySection } from '@/modules/gateway/GatewaySection'

export const Route = createFileRoute('/_authenticated/gateway/providers')({
  component: GatewayProvidersRoute,
})

function GatewayProvidersRoute() {
  return <GatewaySection section="providers" />
}
