import { createFileRoute } from '@tanstack/react-router'
import { PlaceholderRoutePage } from '@/modules/platform/shell/placeholder-route-page'

const INFRA_ROUTES: Record<
  string,
  { titleKey: string; permissionCode?: string }
> = {
  '': { titleKey: 'menu.infrastructure' },
  settings: {
    titleKey: 'menu.systemSettings',
    permissionCode: 'system:setting:list',
  },
  'files/channels': {
    titleKey: 'menu.fileChannels',
    permissionCode: 'system:file:channel:list',
  },
  'files/config': {
    titleKey: 'menu.fileConfig',
    permissionCode: 'system:file:config:list',
  },
  'files/list': {
    titleKey: 'menu.fileList',
    permissionCode: 'system:file:list',
  },
}

export const Route = createFileRoute('/_authenticated/infra/$')({
  component: InfraSplatRoute,
})

function InfraSplatRoute() {
  const { _splat } = Route.useParams()
  const key = (_splat ?? '').replace(/^\/+|\/+$/g, '')
  const meta = INFRA_ROUTES[key] ?? INFRA_ROUTES['']
  return (
    <PlaceholderRoutePage
      titleKey={meta.titleKey}
      permissionCode={meta.permissionCode}
      scopeLabel='Tenant Scope'
      waveLabel='Wave 3'
    />
  )
}
