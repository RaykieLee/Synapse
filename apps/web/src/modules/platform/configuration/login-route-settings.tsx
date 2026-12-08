import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getOidcLoginConnections } from '@/modules/platform/api/auth'
import {
  listSettings,
  updateSetting,
} from '@/modules/platform/api/configuration'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import { AlertCircle, Loader2, LogIn } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  AUTOMATIC_OIDC_SELECTION,
  createWorkspaceSupervisionPath,
  LOGIN_ROUTE_SETTING_KEY,
  readLoginRoutePreferences,
  supervisionPathSelection,
  type LoginRoutePreferences,
} from '../auth/login-preferences'
import { ErrorBox, panelClass } from '../tenants/tenant-shared'
import { getConfigurationErrorMessage } from './configuration-helpers'

export function LoginRouteSettings() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  const canUpdate = useHasPermission('system:setting:update')
  const [draft, setDraft] = useState<{
    settingValue: string
    preferences: LoginRoutePreferences
  } | null>(null)

  const settingsKey = synapseQueryKey(
    actorId,
    tenantId,
    null,
    'platform-settings',
    { group: 'login', page: 1, page_size: 100 }
  )
  const settingsQuery = useQuery({
    queryKey: settingsKey,
    queryFn: () => listSettings({ group: 'login', page: 1, page_size: 100 }),
    enabled: Boolean(actorId),
  })
  const connectionsQuery = useQuery({
    queryKey: ['synapse', 'public', 'oidc-login-connections'],
    queryFn: getOidcLoginConnections,
    retry: false,
    staleTime: 60_000,
  })
  const workspacesQuery = useQuery({
    queryKey: synapseQueryKey(actorId, tenantId, null, 'workspaces', {
      include_archived: false,
    }),
    queryFn: () => listWorkspaces({ page: 1, page_size: 100 }),
    enabled: Boolean(actorId),
  })

  const setting = settingsQuery.data?.items.find(
    (item) => item.key === LOGIN_ROUTE_SETTING_KEY
  )
  const savedPreferences = readLoginRoutePreferences(
    setting ? [setting] : undefined,
  )
  const settingValue = setting?.value ?? ''
  const currentDraft =
    draft && draft.settingValue === settingValue ? draft.preferences : null
  const preferences = currentDraft ?? savedPreferences
  const updateDraft = (patch: Partial<LoginRoutePreferences>) => {
    if (!setting) return
    setDraft({
      settingValue,
      preferences: { ...preferences, ...patch },
    })
  }

  const mutation = useMutation({
    mutationFn: () => {
      if (!setting || !currentDraft) {
        throw new Error('LOGIN_ROUTE_SETTING_UNAVAILABLE')
      }
      return updateSetting(setting.key, {
        value: JSON.stringify(currentDraft),
      })
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: settingsKey }),
        queryClient.invalidateQueries({
          queryKey: ['synapse', 'public', 'login-route-settings'],
        }),
      ])
      setDraft(null)
      toast.success(t('configuration.loginRoute.saveSuccess'))
    },
  })

  const workspaces = (workspacesQuery.data?.items ?? []).filter(
    (workspace) => workspace.status === 'active'
  )
  const canConfigureLogin =
    canUpdate && Boolean(actorId && tenantId) && !mutation.isPending
  const selectedWorkspace = supervisionPathSelection(
    preferences.post_login_path
  )

  const setDefaultConnection = (code: string) =>
    updateDraft({
      oidc_connection_code: code === AUTOMATIC_OIDC_SELECTION ? '' : code,
    })

  const setDefaultPage = (path: string) =>
    updateDraft({ post_login_path: path })

  if (settingsQuery.isPending || workspacesQuery.isPending) {
    return (
      <section className={`${panelClass} space-y-3 p-4 sm:p-5`}>
        <Skeleton className='h-6 w-44' />
        <Skeleton className='h-5 w-72' />
        <Skeleton className='h-10 w-full' />
      </section>
    )
  }

  if (settingsQuery.isError) {
    return (
      <ErrorBox
        message={getConfigurationErrorMessage(settingsQuery.error, t)}
      />
    )
  }

  if (!setting) {
    return (
      <Alert variant='destructive' role='alert'>
        <AlertCircle aria-hidden='true' className='size-4' />
        <AlertDescription>
          {t('configuration.loginRoute.uninitialized')}
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <section className={`${panelClass} space-y-5 p-4 sm:p-5`}>
      <div className='space-y-1'>
        <h2 className='flex items-center gap-2 text-lg font-semibold'>
          <LogIn className='size-5 text-primary' aria-hidden='true' />
          {t('configuration.loginRoute.title')}
        </h2>
        <p className='text-sm text-muted-foreground'>
          {t('configuration.loginRoute.description')}
        </p>
      </div>

      {settingsQuery.data.items.some((item) => item.key === setting.key) && (
        <>
          <div className='grid gap-4 md:grid-cols-2'>
            <div className='min-w-0 space-y-2'>
              <Label htmlFor='default-login-connection'>
                {t('configuration.loginRoute.connection')}
              </Label>
              <Select
                value={
                  preferences.oidc_connection_code || AUTOMATIC_OIDC_SELECTION
                }
                onValueChange={setDefaultConnection}
                disabled={!canConfigureLogin || connectionsQuery.isError}
              >
                <SelectTrigger id='default-login-connection'>
                  <SelectValue
                    placeholder={t(
                      'configuration.loginRoute.connectionPlaceholder'
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTOMATIC_OIDC_SELECTION}>
                    {t('configuration.loginRoute.connectionAutomatic')}
                  </SelectItem>
                  {(connectionsQuery.data ?? []).map((connection) => (
                    <SelectItem key={connection.code} value={connection.code}>
                      {connection.name} · {connection.tenant_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {connectionsQuery.isError && (
                <p className='text-xs text-destructive' role='alert'>
                  {t('configuration.loginRoute.connectionFailed')}
                </p>
              )}
              {connectionsQuery.data?.length === 0 && (
                <p className='text-xs text-muted-foreground' role='status'>
                  {t('configuration.loginRoute.connectionEmpty')}
                </p>
              )}
            </div>

            <div className='min-w-0 space-y-2'>
              <Label htmlFor='default-post-login-page'>
                {t('configuration.loginRoute.landingPage')}
              </Label>
              <Select
                value={preferences.post_login_path}
                onValueChange={setDefaultPage}
                disabled={!canConfigureLogin}
              >
                <SelectTrigger id='default-post-login-page'>
                  <SelectValue
                    placeholder={t(
                      'configuration.loginRoute.landingPlaceholder'
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='/dashboard'>
                    {t('configuration.loginRoute.platformDashboard')}
                  </SelectItem>
                  {workspaces.flatMap((workspace) => [
                    <SelectItem
                      key={`${workspace.id}-board`}
                      value={createWorkspaceSupervisionPath(
                        workspace.id,
                        'board'
                      )}
                    >
                      {workspace.name} · {t('supervision.view.board')}
                    </SelectItem>,
                    <SelectItem
                      key={`${workspace.id}-panel`}
                      value={createWorkspaceSupervisionPath(
                        workspace.id,
                        'panel'
                      )}
                    >
                      {workspace.name} · {t('supervision.view.panel')}
                    </SelectItem>,
                  ])}
                </SelectContent>
              </Select>
              {selectedWorkspace &&
                !workspaces.some(
                  (workspace) => workspace.id === selectedWorkspace.workspaceId
                ) && (
                  <p className='text-xs text-amber-700' role='status'>
                    {t('configuration.loginRoute.landingUnavailable')}
                  </p>
                )}
            </div>
          </div>

          <div className='flex flex-wrap items-center justify-between gap-4 rounded-lg border px-3 py-3'>
            <div className='space-y-0.5'>
              <Label htmlFor='auto-oidc-redirect'>
                {t('configuration.loginRoute.autoRedirect')}
              </Label>
              <p className='text-xs text-muted-foreground'>
                {t('configuration.loginRoute.autoRedirectDescription')}
              </p>
            </div>
            <Switch
              id='auto-oidc-redirect'
              checked={preferences.auto_redirect_oidc}
              onCheckedChange={(checked) =>
                updateDraft({ auto_redirect_oidc: checked })
              }
              disabled={!canConfigureLogin}
            />
          </div>

          {mutation.error && (
            <ErrorBox
              message={getConfigurationErrorMessage(mutation.error, t)}
            />
          )}

          <div className='flex flex-wrap items-center justify-between gap-3'>
            <p className='text-xs text-muted-foreground'>
              {t('configuration.loginRoute.connectionCount', {
                count: connectionsQuery.data?.length ?? 0,
                workspaces: workspaces.length,
              })}
            </p>
            <Button
              type='button'
              onClick={() => mutation.mutate()}
              disabled={
                !canConfigureLogin ||
                !currentDraft ||
                mutation.isPending ||
                connectionsQuery.isError ||
                Boolean(
                  preferences.oidc_connection_code &&
                  !connectionsQuery.data?.some(
                    (item) => item.code === preferences.oidc_connection_code
                  )
                )
              }
            >
              {mutation.isPending && (
                <Loader2
                  className='me-2 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              {t('configuration.loginRoute.save')}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
