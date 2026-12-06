import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_authenticated/tenants/')({
  beforeLoad: () => {
    throw redirect({ to: '/tenants/list', replace: true })
  },
})
