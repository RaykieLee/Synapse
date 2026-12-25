import { createFileRoute } from '@tanstack/react-router'
import { PlaceholderRoutePage } from '@/modules/platform/shell/placeholder-route-page'

const LOG_ROUTES: Record<
  string,
  { titleKey: string; permissionCode?: string }
> = {
  '': { titleKey: 'menu.logs' },
  login: {
    titleKey: 'menu.loginLogs',
    permissionCode: 'system:login-log:list',
  },
  operation: {
    titleKey: 'menu.operationLogs',
    permissionCode: 'system:operation-log:list',
  },
}

export const Route = createFileRoute('/_authenticated/logs/$')({
  component: LogsSplatRoute,
})

function LogsSplatRoute() {
  const { _splat } = Route.useParams()
  const key = (_splat ?? '').replace(/^\/+|\/+$/g, '')
  const meta = LOG_ROUTES[key] ?? LOG_ROUTES['']
  return (
    <PlaceholderRoutePage
      titleKey={meta.titleKey}
      permissionCode={meta.permissionCode}
      scopeLabel='Tenant Scope'
      waveLabel='Wave 3'
    />
  )
}
