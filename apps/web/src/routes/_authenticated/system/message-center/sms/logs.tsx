import { createFileRoute } from '@tanstack/react-router'
import { SmsLogsPage } from '@/modules/platform/sms/sms-logs-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/sms/logs'
)({
  component: SmsLogsRoute,
})

function SmsLogsRoute() {
  return <SmsLogsPage />
}
