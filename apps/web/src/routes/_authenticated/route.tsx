import { createFileRoute, redirect } from '@tanstack/react-router'
import { isSafeRedirectPath } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import { AppShell } from '@/modules/platform/shell/app-shell'

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: ({ location }) => {
    const token = useAuthStore.getState().accessToken
    if (!token) {
      const candidate = `${location.pathname}${location.searchStr}`
      throw redirect({
        to: '/auth/login',
        search: {
          redirect: isSafeRedirectPath(candidate) ? candidate : undefined,
          reason: undefined,
        },
      })
    }
  },
  component: AppShell,
})
