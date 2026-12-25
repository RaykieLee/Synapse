import { createFileRoute } from '@tanstack/react-router'
import { PlaceholderRoutePage } from '@/modules/platform/shell/placeholder-route-page'

export const Route = createFileRoute('/_authenticated/integrations/$')({
  component: () => (
    <PlaceholderRoutePage
      titleKey='menu.oauth2'
      scopeLabel='Tenant Scope'
      waveLabel='Wave 3–4'
    />
  ),
})
