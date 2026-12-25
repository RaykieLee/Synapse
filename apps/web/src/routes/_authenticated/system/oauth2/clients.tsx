import { createFileRoute } from '@tanstack/react-router'
import { OAuth2ClientsPage } from '@/modules/platform/oauth2/oauth2-clients-page'

export const Route = createFileRoute('/_authenticated/system/oauth2/clients')({
  component: OAuth2ClientsRoute,
})

function OAuth2ClientsRoute() {
  return <OAuth2ClientsPage />
}
