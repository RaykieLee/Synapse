import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/reset-password')({
  beforeLoad: ({ location }) => {
    const token = new URLSearchParams(location.searchStr).get('token')
    throw redirect({
      to: '/auth/reset-password',
      search: { token: token ?? undefined },
      replace: true,
    })
  },
})
