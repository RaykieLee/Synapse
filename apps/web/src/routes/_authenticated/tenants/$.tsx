import { createFileRoute } from '@tanstack/react-router'
import { PlaceholderRoutePage } from '@/modules/platform/shell/placeholder-route-page'

const TENANT_ROUTES: Record<
  string,
  { titleKey: string; permissionCode: string }
> = {
  '': {
    titleKey: 'menu.systemTenantCenter',
    permissionCode: 'platform:tenant:list',
  },
  list: {
    titleKey: 'menu.systemTenants',
    permissionCode: 'platform:tenant:list',
  },
  plans: {
    titleKey: 'menu.systemTenantPlans',
    permissionCode: 'platform:plan:list',
  },
  templates: {
    titleKey: 'menu.systemTenantTemplates',
    permissionCode: 'platform:template:list',
  },
  modules: {
    titleKey: 'menu.systemModules',
    permissionCode: 'platform:module:list',
  },
}

export const Route = createFileRoute('/_authenticated/tenants/$')({
  component: TenantsSplatRoute,
})

function TenantsSplatRoute() {
  const { _splat } = Route.useParams()
  const key = (_splat ?? '').replace(/^\/+|\/+$/g, '')
  const meta = TENANT_ROUTES[key] ?? TENANT_ROUTES['']
  return (
    <PlaceholderRoutePage
      titleKey={meta.titleKey}
      permissionCode={meta.permissionCode}
      scopeLabel='Platform Governance'
      waveLabel='Wave 2'
    />
  )
}
