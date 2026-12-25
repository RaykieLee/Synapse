import { createFileRoute } from '@tanstack/react-router'
import { ForbiddenError } from '@/modules/platform/errors/error-pages'

export const Route = createFileRoute('/(errors)/403')({
  component: ForbiddenError,
})
