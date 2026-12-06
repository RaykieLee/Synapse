import { createFileRoute } from '@tanstack/react-router'
import { UnauthorizedError } from '@/modules/platform/errors/error-pages'

export const Route = createFileRoute('/(errors)/401')({
  component: UnauthorizedError,
})
