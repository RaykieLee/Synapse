import { createFileRoute } from '@tanstack/react-router'
import { MailTemplatesPage } from '@/modules/platform/mail/mail-templates-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/mail/templates'
)({
  component: MailTemplatesRoute,
})

function MailTemplatesRoute() {
  return <MailTemplatesPage />
}
