import { createFileRoute } from '@tanstack/react-router'
import { NotFoundError } from '@/modules/platform/errors/error-pages'

export const Route = createFileRoute('/(errors)/404')({
  component: NotFoundError,
})
