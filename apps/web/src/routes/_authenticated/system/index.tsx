import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_authenticated/system/')({
  beforeLoad: () => {
    throw redirect({ to: '/system/users', replace: true })
  },
})
