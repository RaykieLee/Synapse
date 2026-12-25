import { createFileRoute } from '@tanstack/react-router'
import { OAuth2TokensPage } from '@/modules/platform/oauth2/oauth2-tokens-page'

export const Route = createFileRoute('/_authenticated/system/oauth2/tokens')({
  component: OAuth2TokensRoute,
})

function OAuth2TokensRoute() {
  return <OAuth2TokensPage />
}
