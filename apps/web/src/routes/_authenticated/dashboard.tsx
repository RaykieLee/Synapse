import { createFileRoute } from '@tanstack/react-router'
import { DashboardPage } from '@/modules/platform/dashboard/dashboard-page'

export const Route = createFileRoute('/_authenticated/dashboard')({
  component: DashboardPage,
})
