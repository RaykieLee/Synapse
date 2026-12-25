import { createFileRoute } from '@tanstack/react-router'
import { SmsTemplatesPage } from '@/modules/platform/sms/sms-templates-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/sms/templates'
)({
  component: SmsTemplatesRoute,
})

function SmsTemplatesRoute() {
  return <SmsTemplatesPage />
}
