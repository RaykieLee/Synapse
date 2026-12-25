import { createFileRoute } from '@tanstack/react-router'
import { SmsChannelsPage } from '@/modules/platform/sms/sms-channels-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/sms/channels'
)({
  component: SmsChannelsRoute,
})

function SmsChannelsRoute() {
  return <SmsChannelsPage />
}
