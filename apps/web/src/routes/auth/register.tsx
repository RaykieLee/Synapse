import { createFileRoute, redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import { RegisterPage } from '@/modules/platform/auth/register-page'

export const Route = createFileRoute('/auth/register')({
  beforeLoad: () => {
    if (useAuthStore.getState().accessToken) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: RegisterPage,
})
