import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/sign-in')({
  beforeLoad: ({ location }) => {
    const params = new URLSearchParams(location.searchStr)
    throw redirect({
      to: '/auth/login',
      search: {
        redirect: params.get('redirect') ?? undefined,
        reason: params.get('reason') ?? undefined,
      },
      replace: true,
    })
  },
})
