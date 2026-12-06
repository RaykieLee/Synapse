import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_authenticated/gateway/')({
  beforeLoad: () => {
    throw redirect({ to: '/gateway/providers' })
  },
})
