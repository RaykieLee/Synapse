import { createFileRoute } from '@tanstack/react-router'
import { MaintenanceError } from '@/modules/platform/errors/error-pages'

export const Route = createFileRoute('/(errors)/503')({
  component: MaintenanceError,
})
