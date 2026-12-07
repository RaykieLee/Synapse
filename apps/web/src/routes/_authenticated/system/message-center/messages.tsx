import { createFileRoute } from '@tanstack/react-router'
import { PersonalMessagesPage } from '@/modules/platform/notices/personal-messages-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/messages'
)({
  component: MessagesRoute,
})

function MessagesRoute() {
  return <PersonalMessagesPage />
}
