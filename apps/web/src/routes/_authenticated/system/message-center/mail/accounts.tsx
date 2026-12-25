import { createFileRoute } from '@tanstack/react-router'
import { MailAccountsPage } from '@/modules/platform/mail/mail-accounts-page'

export const Route = createFileRoute(
  '/_authenticated/system/message-center/mail/accounts'
)({
  component: MailAccountsRoute,
})

function MailAccountsRoute() {
  return <MailAccountsPage />
}
