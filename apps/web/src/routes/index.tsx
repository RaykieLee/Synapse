import { createFileRoute } from '@tanstack/react-router'
import { LandingPage } from '@/modules/platform/landing/landing-page'

export const Route = createFileRoute('/')({
  component: LandingPage,
})
