import { createFileRoute } from '@tanstack/react-router'
import { MailLogsPage } from '@/modules/platform/mail/mail-logs-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/mail/logs'
)({
  component: MailLogsRoute,
})

function MailLogsRoute() {
  return <MailLogsPage />
}
