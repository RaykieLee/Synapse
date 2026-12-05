import { createFileRoute } from '@tanstack/react-router'
import { ForgotPasswordPage } from '@/modules/platform/auth/forgot-password-page'

export const Route = createFileRoute('/auth/forgot-password')({
  component: ForgotPasswordPage,
})
