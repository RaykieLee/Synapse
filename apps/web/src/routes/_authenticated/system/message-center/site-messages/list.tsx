import { createFileRoute } from '@tanstack/react-router'
import { SiteMessageListPage } from '@/modules/platform/notices/site-message-list-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/site-messages/list'
)({
  component: SiteMessageListRoute,
})

function SiteMessageListRoute() {
  return <SiteMessageListPage />
}
