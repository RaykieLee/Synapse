import { createFileRoute } from '@tanstack/react-router'
import { PlaceholderRoutePage } from '@/modules/platform/shell/placeholder-route-page'

export const Route = createFileRoute('/_authenticated/workspaces/')({
  component: () => (
    <PlaceholderRoutePage
      titleKey='menu.workspaces'
      permissionCode='workspace:list'
      scopeLabel='Tenant Scope'
      waveLabel='Wave 2'
    />
  ),
})
