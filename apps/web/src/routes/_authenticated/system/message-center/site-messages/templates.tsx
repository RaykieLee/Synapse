import { createFileRoute } from '@tanstack/react-router'
import { SiteMessageTemplatesPage } from '@/modules/platform/notices/site-message-templates-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/site-messages/templates'
)({
  component: SiteMessageTemplatesRoute,
})

function SiteMessageTemplatesRoute() {
  return <SiteMessageTemplatesPage />
}
