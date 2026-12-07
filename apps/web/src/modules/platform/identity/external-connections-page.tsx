import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  createSocialClient,
  deleteSocialClient,
  listSocialClients,
  testSocialClient,
  updateSocialClient,
  type IdentityCapability,
  type IdentityCheckResult,
  type IdentityTestResult,
  type SocialClient,
  type SocialClientInput,
} from '@/modules/platform/api/identity'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  EmptyState,
  ErrorBox,
  PageHeader,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { useI18n } from '@/lib/i18n'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTableSkeletonRows } from '@/components/data-table'
import {
  formatIdentityTimestamp,
  getIdentityErrorMessage,
  identityListKey,
  mergeIdentitySearch,
  type IdentitySearchParams,
} from './identity-helpers'

interface ConnectionDraft {
  name: string
  code: string
  social_type: string
  client_id: string
  client_secret: string
  issuer: string
  discovery_url: string
  redirect_uri: string
  frontend_login_url: string
  scopes: string
  claim_mapping: string
  required_source: string
  login_enabled: boolean
  auto_provision: boolean
  is_active: boolean
  sync_client_id: string
  sync_client_secret: string
  sync_use_login_credentials: boolean
  sync_enabled: boolean
  sync_schedule_enabled: boolean
  sync_interval_seconds: string
  remark: string
  current_password?: string
}

const PAGE_SIZE = 10

function emptyDraft(): ConnectionDraft {
  return {
    name: '',
    code: '',
    social_type: 'keycloak',
    client_id: '',
    client_secret: '',
    issuer: '',
    discovery_url: '',
    redirect_uri: '',
    frontend_login_url: '',
    scopes: 'openid profile email',
    claim_mapping: '{}',
    required_source: '',
    login_enabled: false,
    auto_provision: false,
    is_active: true,
    sync_client_id: '',
    sync_client_secret: '',
    sync_use_login_credentials: true,
    sync_enabled: false,
    sync_schedule_enabled: false,
    sync_interval_seconds: '900',
    remark: '',
  }
}

function toDraft(client?: SocialClient): ConnectionDraft {
  if (!client) return emptyDraft()
  return {
    name: client.name,
    code: client.code ?? '',
    social_type: client.social_type,
    client_id: client.client_id,
    client_secret: '',
    issuer: client.issuer ?? '',
    discovery_url: client.discovery_url ?? '',
    redirect_uri: client.redirect_uri ?? '',
    frontend_login_url: client.frontend_login_url ?? '',
    scopes: client.scopes,
    claim_mapping: JSON.stringify(client.claim_mapping ?? {}, null, 2),
    required_source: client.required_source ?? '',
    login_enabled: client.login_enabled,
    auto_provision: client.auto_provision,
    is_active: client.is_active,
    sync_client_id: client.sync_client_id ?? '',
    sync_client_secret: '',
    sync_use_login_credentials: client.sync_use_login_credentials,
    sync_enabled: client.sync_enabled,
    sync_schedule_enabled: client.sync_schedule_enabled,
    sync_interval_seconds: String(client.sync_interval_seconds ?? 900),
    remark: client.remark ?? '',
  }
}

function getResult(
  result: IdentityTestResult | undefined,
  capability: 'login' | 'sync'
): IdentityCheckResult | undefined {
  if (!result) return undefined
  const nested = result[capability]
  if (nested && typeof nested === 'object' && 'ok' in nested) {
    return nested as IdentityCheckResult
  }
  if ('ok' in result && typeof result.ok === 'boolean') {
    return result as unknown as IdentityCheckResult
  }
  return undefined
}

function CapabilityBadge({
  enabled,
  label,
}: {
  enabled: boolean
  label: string
}) {
  const { t } = useI18n()
  return (
    <Badge
      variant={enabled ? 'outline' : 'secondary'}
      className={
        enabled
          ? 'border-emerald-200 text-emerald-700 dark:border-emerald-900 dark:text-emerald-300'
          : ''
      }
    >
      <span aria-hidden='true'>{enabled ? '●' : '○'}</span>
      <span>
        {label}:{' '}
        {enabled
          ? t('identity.connections.enabled')
          : t('identity.connections.disabled')}
      </span>
    </Badge>
  )
}

export function ExternalConnectionsPage({
  search,
}: {
  search: IdentitySearchParams
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  const tenants = useContextStore((state) => state.tenants)
  const canList = useHasPermission('system:social-client:list')
  const canCreate = useHasPermission('system:social-client:create')
  const canUpdate = useHasPermission('system:social-client:update')
  const canDelete = useHasPermission('system:social-client:delete')
  const canSync = useHasPermission('system:social-client:sync')
  const [keyword, setKeyword] = useState(search.keyword ?? '')
  const [dialog, setDialog] = useState<{
    open: boolean
    client: SocialClient | null
  }>({ open: false, client: null })
  const [deleteTarget, setDeleteTarget] = useState<SocialClient | null>(null)
  const [testResults, setTestResults] = useState<
    Record<string, IdentityTestResult>
  >({})
  const [actionError, setActionError] = useState<string | null>(null)

  const [previousKeyword, setPreviousKeyword] = useState(search.keyword ?? '')
  if ((search.keyword ?? '') !== previousKeyword) {
    setPreviousKeyword(search.keyword ?? '')
    setKeyword(search.keyword ?? '')
  }

  const updateSearch = useCallback(
    (next: Partial<IdentitySearchParams>) => {
      void navigate({
        search: (previous: Record<string, unknown>) =>
          mergeIdentitySearch(previous as IdentitySearchParams, next) as never,
        replace: true,
      } as never)
    },
    [navigate]
  )

  useEffect(() => {
    const trimmed = keyword.trim()
    if (trimmed === (search.keyword ?? '')) return
    const timer = window.setTimeout(() => {
      updateSearch({ keyword: trimmed || undefined, page: 1 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [keyword, search.keyword, updateSearch])

  const page = search.page ?? 1
  const pageSize = search.page_size ?? PAGE_SIZE
  const listQuery = useQuery({
    queryKey: identityListKey(actorId, tenantId, search),
    queryFn: () =>
      listSocialClients({
        page: search.page ?? 1,
        page_size: search.page_size ?? PAGE_SIZE,
        keyword: search.keyword,
        social_type: search.social_type,
        login_enabled:
          search.login_enabled === 'enabled'
            ? true
            : search.login_enabled === 'disabled'
              ? false
              : undefined,
        sync_enabled:
          search.sync_enabled === 'enabled'
            ? true
            : search.sync_enabled === 'disabled'
              ? false
              : undefined,
        last_sync_status: search.last_sync_status,
      }),
    enabled: canList,
    retry: false,
  })

  const invalidateList = async () =>
    queryClient.invalidateQueries({
      queryKey: identityListKey(actorId, tenantId, {}),
    })

  const saveMutation = useMutation({
    mutationFn: async (input: {
      draft: ConnectionDraft
      client: SocialClient | null
    }) => {
      const { draft, client } = input
      let mapping: unknown
      try {
        mapping = JSON.parse(draft.claim_mapping || '{}')
      } catch {
        throw new Error('CLAIM_MAPPING_INVALID')
      }
      if (!mapping || Array.isArray(mapping) || typeof mapping !== 'object') {
        throw new Error('CLAIM_MAPPING_INVALID')
      }
      const interval = Number(draft.sync_interval_seconds)
      if (!Number.isInteger(interval) || interval < 60 || interval > 86400) {
        throw new Error('SYNC_INTERVAL_INVALID')
      }
      if (
        draft.sync_enabled &&
        !draft.sync_use_login_credentials &&
        (!draft.sync_client_id.trim() ||
          (!client?.sync_client_secret && !draft.sync_client_secret.trim()))
      ) {
        throw new Error('SYNC_SECRET_REQUIRED')
      }
      if (
        draft.login_enabled &&
        !draft.client_secret.trim() &&
        !client?.client_secret
      ) {
        throw new Error('LOGIN_SECRET_REQUIRED')
      }
      const body: Partial<SocialClientInput> = {
        name: draft.name.trim(),
        code: draft.code.trim(),
        social_type: draft.social_type.trim(),
        protocol: 'oidc',
        user_type: 'admin',
        client_id: draft.client_id.trim(),
        is_active: draft.is_active,
        remark: draft.remark.trim() || null,
        issuer: draft.issuer.trim() || null,
        discovery_url: draft.discovery_url.trim() || null,
        redirect_uri: draft.redirect_uri.trim() || null,
        frontend_login_url: draft.frontend_login_url.trim() || null,
        scopes: draft.scopes.trim(),
        login_enabled: draft.login_enabled,
        auto_provision: draft.auto_provision,
        required_source: draft.required_source.trim() || null,
        claim_mapping: mapping as Record<string, unknown>,
        sync_client_id: draft.sync_use_login_credentials
          ? null
          : draft.sync_client_id.trim() || null,
        sync_use_login_credentials: draft.sync_use_login_credentials,
        sync_enabled: draft.sync_enabled,
        sync_schedule_enabled: draft.sync_schedule_enabled,
        sync_interval_seconds: interval,
      }
      if (draft.client_secret.trim()) {
        body.client_secret = draft.client_secret.trim()
      }
      if (
        draft.sync_client_secret.trim() &&
        !draft.sync_use_login_credentials
      ) {
        body.sync_client_secret = draft.sync_client_secret.trim()
      }
      if (
        client &&
        (draft.client_secret.trim() || draft.sync_client_secret.trim())
      ) {
        if (!draft.current_password?.trim()) {
          throw new Error('CURRENT_PASSWORD_REQUIRED')
        }
        body.current_password = draft.current_password.trim()
      }
      if (client) return updateSocialClient(client.id, body)
      return createSocialClient({
        ...body,
        agent_id: null,
        client_secret: draft.client_secret.trim() || null,
        sync_client_secret: draft.sync_client_secret.trim() || null,
      } as SocialClientInput)
    },
    onSuccess: async (_, variables) => {
      await invalidateList()
      toast.success(
        t(
          variables.client
            ? 'identity.connections.saved'
            : 'identity.connections.created'
        )
      )
      setDialog({ open: false, client: null })
      setActionError(null)
    },
    onError: (error) => {
      if (error instanceof Error) {
        if (error.message === 'CLAIM_MAPPING_INVALID') {
          setActionError(t('identity.form.jsonInvalid'))
          return
        }
        if (error.message === 'CURRENT_PASSWORD_REQUIRED') {
          setActionError(t('identity.form.secretPasswordRequired'))
          return
        }
        if (error.message === 'SYNC_SECRET_REQUIRED') {
          setActionError(t('identity.form.syncSecretRequired'))
          return
        }
        if (error.message === 'LOGIN_SECRET_REQUIRED') {
          setActionError(t('identity.form.loginSecretRequired'))
          return
        }
      }
      setActionError(getIdentityErrorMessage(error, t))
    },
  })

  const testMutation = useMutation({
    mutationFn: ({
      connectionId,
      capability,
    }: {
      connectionId: string
      capability: IdentityCapability
    }) => testSocialClient(connectionId, capability),
    onSuccess: (result, variables) => {
      setTestResults((previous) => ({
        ...previous,
        [variables.connectionId]: {
          ...previous[variables.connectionId],
          ...result,
        },
      }))
    },
    onError: (error) => setActionError(getIdentityErrorMessage(error, t)),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteSocialClient,
    onSuccess: async () => {
      setDeleteTarget(null)
      await invalidateList()
      toast.success(t('identity.connections.saved'))
    },
    onError: (error) => setActionError(getIdentityErrorMessage(error, t)),
  })

  const toggleMutation = useMutation({
    mutationFn: ({
      client,
      isActive,
    }: {
      client: SocialClient
      isActive: boolean
    }) => updateSocialClient(client.id, { is_active: isActive }),
    onSuccess: invalidateList,
    onError: (error) => setActionError(getIdentityErrorMessage(error, t)),
  })

  const rows = useMemo(() => listQuery.data?.items ?? [], [listQuery.data])
  const pages = Math.max(1, Math.ceil((listQuery.data?.total ?? 0) / pageSize))
  const hasFilters = Boolean(
    search.keyword ||
    search.social_type ||
    search.login_enabled ||
    search.sync_enabled ||
    search.last_sync_status
  )
  const typeOptions = useMemo(
    () => [
      ...new Set(rows.map((client) => client.social_type).filter(Boolean)),
    ],
    [rows]
  )
  const tenantName = tenants.find(
    (membership) => membership.tenant.id === tenantId
  )?.tenant.name

  const runTest = (client: SocialClient, capability: IdentityCapability) => {
    setActionError(null)
    testMutation.mutate({ connectionId: client.id, capability })
  }

  const renderTests = (client: SocialClient) => (
    <div className='flex flex-wrap items-center gap-2'>
      {(['login', 'sync'] as const).map((capability) => {
        const result = getResult(testResults[client.id], capability)
        const allowed = capability === 'login' ? canUpdate : canSync
        return (
          <span key={capability} className='inline-flex items-center gap-1'>
            <Button
              type='button'
              size='sm'
              variant='outline'
              disabled={
                !allowed ||
                testMutation.isPending ||
                (capability === 'login'
                  ? !client.login_enabled
                  : !client.sync_enabled)
              }
              title={!allowed ? t('identity.errors.forbidden') : undefined}
              onClick={() => runTest(client, capability)}
            >
              {testMutation.isPending &&
              testMutation.variables?.connectionId === client.id &&
              testMutation.variables.capability === capability ? (
                <Loader2
                  className='me-1 size-3.5 animate-spin'
                  aria-hidden='true'
                />
              ) : null}
              {capability === 'login'
                ? t('identity.connections.testLogin')
                : t('identity.connections.testSync')}
            </Button>
            {result && (
              <span
                className={
                  result.ok
                    ? 'text-xs text-emerald-700 dark:text-emerald-300'
                    : 'text-xs text-destructive'
                }
                role='status'
              >
                {result.ok ? (
                  <CheckCircle2
                    className='size-4'
                    aria-label={t('identity.connections.testPassed')}
                  />
                ) : (
                  <CircleAlert
                    className='size-4'
                    aria-label={t('identity.connections.testFailed')}
                  />
                )}
                <span className='sr-only'>
                  {result.ok
                    ? t('identity.connections.testPassed')
                    : t('identity.connections.testFailed')}{' '}
                  {result.code}
                </span>
              </span>
            )}
          </span>
        )
      })}
    </div>
  )

  return (
    <PermissionGuard permission='system:social-client:list'>
      <div className='space-y-6'>
        <PageHeader
          showScopeBadge={false}
          title={t('identity.connections.title')}
          description={t('identity.connections.description')}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => {
                  setActionError(null)
                  setDialog({ open: true, client: null })
                }}
              >
                <Plus className='me-1.5 size-4' aria-hidden='true' />
                {t('identity.connections.create')}
              </Button>
            ) : undefined
          }
        />

        <section
          className={panelClass}
          aria-label={t('identity.connections.tenantScope')}
        >
          <div className='flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between'>
            <p className='text-sm font-medium'>
              {t('identity.connections.tenantScope')}
            </p>
            <p className='text-sm text-muted-foreground'>
              {tenantName || tenantId || '—'}
            </p>
          </div>
        </section>

        <section className={panelClass}>
          <div className='space-y-4 p-4 sm:p-5'>
            <div className='grid gap-3 sm:grid-cols-2 xl:grid-cols-5'>
              <div className='relative sm:col-span-2 xl:col-span-1'>
                <Search
                  className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground'
                  aria-hidden='true'
                />
                <Input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder={t('identity.connections.search')}
                  aria-label={t('identity.connections.search')}
                  className='ps-9'
                />
              </div>
              <Select
                value={search.social_type ?? 'all'}
                onValueChange={(value) =>
                  updateSearch({
                    social_type: value === 'all' ? undefined : value,
                    page: 1,
                  })
                }
              >
                <SelectTrigger
                  aria-label={t('identity.connections.sourceType')}
                >
                  <SelectValue
                    placeholder={t('identity.connections.sourceType')}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {t('identity.connections.allTypes')}
                  </SelectItem>
                  {typeOptions.map((type) => (
                    <SelectItem key={type} value={type}>
                      {type}
                    </SelectItem>
                  ))}
                  {search.social_type &&
                    !typeOptions.includes(search.social_type) && (
                      <SelectItem value={search.social_type}>
                        {search.social_type}
                      </SelectItem>
                    )}
                </SelectContent>
              </Select>
              <Select
                value={search.login_enabled ?? 'all'}
                onValueChange={(value) =>
                  updateSearch({
                    login_enabled:
                      value === 'all'
                        ? undefined
                        : (value as IdentitySearchParams['login_enabled']),
                    page: 1,
                  })
                }
              >
                <SelectTrigger
                  aria-label={t('identity.connections.loginFilter')}
                >
                  <SelectValue
                    placeholder={t('identity.connections.loginFilter')}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {t('identity.connections.loginFilter')}
                  </SelectItem>
                  <SelectItem value='enabled'>
                    {t('identity.connections.enabled')}
                  </SelectItem>
                  <SelectItem value='disabled'>
                    {t('identity.connections.disabled')}
                  </SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={search.sync_enabled ?? 'all'}
                onValueChange={(value) =>
                  updateSearch({
                    sync_enabled:
                      value === 'all'
                        ? undefined
                        : (value as IdentitySearchParams['sync_enabled']),
                    page: 1,
                  })
                }
              >
                <SelectTrigger
                  aria-label={t('identity.connections.syncFilter')}
                >
                  <SelectValue
                    placeholder={t('identity.connections.syncFilter')}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {t('identity.connections.syncFilter')}
                  </SelectItem>
                  <SelectItem value='enabled'>
                    {t('identity.connections.enabled')}
                  </SelectItem>
                  <SelectItem value='disabled'>
                    {t('identity.connections.disabled')}
                  </SelectItem>
                </SelectContent>
              </Select>
              <Select
                value={search.last_sync_status ?? 'all'}
                onValueChange={(value) =>
                  updateSearch({
                    last_sync_status: value === 'all' ? undefined : value,
                    page: 1,
                  })
                }
              >
                <SelectTrigger
                  aria-label={t('identity.connections.syncStatus')}
                >
                  <SelectValue
                    placeholder={t('identity.connections.syncStatus')}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {t('identity.connections.syncStatus')}
                  </SelectItem>
                  {['succeeded', 'partial', 'failed'].map((status) => (
                    <SelectItem key={status} value={status}>
                      {t(`identity.sync.status.${status}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {actionError && <ErrorBox message={actionError} />}
            {listQuery.isError && (
              <div className='space-y-2'>
                <ErrorBox message={t('identity.connections.loadFailed')} />
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => void listQuery.refetch()}
                >
                  {t('common.retry')}
                </Button>
              </div>
            )}

            <div className='hidden overflow-x-auto rounded-lg border md:block'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('identity.connections.name')}</TableHead>
                    <TableHead>{t('identity.connections.issuer')}</TableHead>
                    <TableHead>{t('identity.connections.login')}</TableHead>
                    <TableHead>
                      {t('identity.connections.directorySync')}
                    </TableHead>
                    <TableHead>
                      {t('identity.connections.lastSuccess')}
                    </TableHead>
                    <TableHead>{t('identity.connections.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={6} rowCount={4} />
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className='p-5'>
                        <EmptyState
                          title={
                            hasFilters
                              ? t('identity.connections.noMatches')
                              : t('identity.connections.emptyTitle')
                          }
                          description={
                            !hasFilters
                              ? t('identity.connections.emptyDescription')
                              : undefined
                          }
                          action={
                            hasFilters ? (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                onClick={() =>
                                  updateSearch({
                                    keyword: undefined,
                                    social_type: undefined,
                                    login_enabled: undefined,
                                    sync_enabled: undefined,
                                    last_sync_status: undefined,
                                    page: 1,
                                  })
                                }
                              >
                                {t('identity.connections.clearFilters')}
                              </Button>
                            ) : undefined
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((client) => (
                      <TableRow key={client.id}>
                        <TableCell className='min-w-52'>
                          <div className='font-medium'>{client.name}</div>
                          <div className='font-mono text-xs text-muted-foreground'>
                            {client.code || '—'}
                          </div>
                        </TableCell>
                        <TableCell className='max-w-64'>
                          <div className='truncate text-sm'>
                            {client.issuer || client.social_type}
                          </div>
                          <div className='text-xs text-muted-foreground'>
                            {client.protocol.toUpperCase()}
                          </div>
                        </TableCell>
                        <TableCell>
                          <CapabilityBadge
                            enabled={client.is_active && client.login_enabled}
                            label={t('identity.connections.login')}
                          />
                        </TableCell>
                        <TableCell>
                          <CapabilityBadge
                            enabled={client.is_active && client.sync_enabled}
                            label={t('identity.connections.directorySync')}
                          />
                        </TableCell>
                        <TableCell className='min-w-40 text-sm text-muted-foreground'>
                          {client.last_sync_status && (
                            <div>
                              {t(
                                `identity.sync.status.${client.last_sync_status}`
                              )}
                            </div>
                          )}
                          <div>
                            {client.last_sync_status === 'succeeded'
                              ? formatIdentityTimestamp(client.last_sync_at)
                              : t('identity.connections.neverSynced')}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className='flex flex-wrap gap-1'>
                            <Button asChild size='sm' variant='outline'>
                              <Link
                                to={
                                  '/system/social/clients/$connectionId' as never
                                }
                                params={{ connectionId: client.id } as never}
                              >
                                {t('identity.connections.open')}
                              </Link>
                            </Button>
                            {renderTests(client)}
                            {canUpdate && (
                              <Button
                                type='button'
                                size='icon'
                                variant='ghost'
                                aria-label={t('identity.connections.edit')}
                                onClick={() => {
                                  setActionError(null)
                                  setDialog({ open: true, client })
                                }}
                              >
                                <Pencil className='size-4' aria-hidden='true' />
                              </Button>
                            )}
                            {canUpdate && (
                              <Button
                                type='button'
                                size='sm'
                                variant='ghost'
                                disabled={toggleMutation.isPending}
                                onClick={() =>
                                  toggleMutation.mutate({
                                    client,
                                    isActive: !client.is_active,
                                  })
                                }
                              >
                                {client.is_active
                                  ? t('identity.connections.disableAction')
                                  : t('identity.connections.enableAction')}
                              </Button>
                            )}
                            {canDelete && (
                              <Button
                                type='button'
                                size='icon'
                                variant='ghost'
                                className='text-destructive'
                                aria-label={t('identity.connections.delete')}
                                onClick={() => setDeleteTarget(client)}
                              >
                                <Trash2 className='size-4' aria-hidden='true' />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            <div className='grid gap-3 md:hidden'>
              {listQuery.isLoading ? (
                <div
                  className='space-y-3'
                  aria-label={t('identity.connections.loading')}
                >
                  {[0, 1, 2].map((item) => (
                    <div
                      key={item}
                      className='h-28 animate-pulse rounded-lg bg-muted'
                    />
                  ))}
                </div>
              ) : (
                rows.map((client) => (
                  <article key={client.id} className='rounded-lg border p-3'>
                    <div className='flex items-start justify-between gap-2'>
                      <div className='min-w-0'>
                        <h2 className='truncate font-medium'>{client.name}</h2>
                        <p className='truncate font-mono text-xs text-muted-foreground'>
                          {client.code || '—'}
                        </p>
                        <p className='mt-1 truncate text-xs text-muted-foreground'>
                          {client.issuer || client.social_type}
                        </p>
                      </div>
                      <Badge
                        variant={client.is_active ? 'outline' : 'secondary'}
                      >
                        {client.is_active
                          ? t('identity.connections.enabled')
                          : t('identity.connections.disabled')}
                      </Badge>
                    </div>
                    <div className='mt-3 flex flex-wrap gap-2'>
                      <CapabilityBadge
                        enabled={client.is_active && client.login_enabled}
                        label={t('identity.connections.login')}
                      />
                      <CapabilityBadge
                        enabled={client.is_active && client.sync_enabled}
                        label={t('identity.connections.directorySync')}
                      />
                    </div>
                    <p className='mt-2 text-xs text-muted-foreground'>
                      {t('identity.connections.lastSuccess')}:{' '}
                      {client.last_sync_status === 'succeeded'
                        ? formatIdentityTimestamp(client.last_sync_at)
                        : t('identity.connections.neverSynced')}
                    </p>
                    <div className='mt-3 flex flex-wrap gap-2'>
                      <Button asChild size='sm' variant='outline'>
                        <Link
                          to={'/system/social/clients/$connectionId' as never}
                          params={{ connectionId: client.id } as never}
                        >
                          {t('identity.connections.open')}
                        </Link>
                      </Button>
                      {renderTests(client)}
                      {canUpdate && (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() => {
                            setActionError(null)
                            setDialog({ open: true, client })
                          }}
                        >
                          <Pencil
                            className='me-1 size-3.5'
                            aria-hidden='true'
                          />
                          {t('identity.connections.edit')}
                        </Button>
                      )}
                      {canUpdate && (
                        <Button
                          size='sm'
                          variant='outline'
                          onClick={() =>
                            toggleMutation.mutate({
                              client,
                              isActive: !client.is_active,
                            })
                          }
                        >
                          {client.is_active
                            ? t('identity.connections.disableAction')
                            : t('identity.connections.enableAction')}
                        </Button>
                      )}
                      {canDelete && (
                        <Button
                          size='sm'
                          variant='outline'
                          className='text-destructive'
                          onClick={() => setDeleteTarget(client)}
                        >
                          <Trash2
                            className='me-1 size-3.5'
                            aria-hidden='true'
                          />
                          {t('identity.connections.delete')}
                        </Button>
                      )}
                    </div>
                  </article>
                ))
              )}
              {!listQuery.isLoading &&
                !listQuery.isError &&
                rows.length === 0 && (
                  <EmptyState
                    title={
                      hasFilters
                        ? t('identity.connections.noMatches')
                        : t('identity.connections.emptyTitle')
                    }
                    description={
                      !hasFilters
                        ? t('identity.connections.emptyDescription')
                        : undefined
                    }
                    action={
                      hasFilters ? (
                        <Button
                          variant='ghost'
                          size='sm'
                          onClick={() =>
                            updateSearch({
                              keyword: undefined,
                              social_type: undefined,
                              login_enabled: undefined,
                              sync_enabled: undefined,
                              last_sync_status: undefined,
                              page: 1,
                            })
                          }
                        >
                          {t('identity.connections.clearFilters')}
                        </Button>
                      ) : undefined
                    }
                  />
                )}
            </div>

            {listQuery.data && listQuery.data.total > 0 && (
              <nav
                className='flex flex-wrap items-center justify-between gap-2'
                aria-label={t('identity.connections.actions')}
              >
                <p className='text-sm text-muted-foreground'>
                  {t('identity.connections.page', { page, pages })}
                </p>
                <div className='flex gap-2'>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={page <= 1 || listQuery.isFetching}
                    onClick={() =>
                      updateSearch({ page: Math.max(1, page - 1) })
                    }
                  >
                    <ArrowLeft className='me-1 size-4' aria-hidden='true' />
                    {t('identity.connections.previous')}
                  </Button>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={page >= pages || listQuery.isFetching}
                    onClick={() => updateSearch({ page: page + 1 })}
                  >
                    {t('identity.connections.next')}
                    <ArrowRight className='ms-1 size-4' aria-hidden='true' />
                  </Button>
                </div>
              </nav>
            )}
          </div>
        </section>

        {dialog.open && (
          <ConnectionFormDialog
            open={dialog.open}
            client={dialog.client}
            error={actionError}
            saving={saveMutation.isPending}
            onOpenChange={(open) =>
              setDialog(open ? dialog : { open: false, client: null })
            }
            onSave={(draft) =>
              saveMutation.mutate({ draft, client: dialog.client })
            }
          />
        )}

        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => !open && setDeleteTarget(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('identity.connections.deleteConfirm', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('identity.connections.deleteImpact')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {actionError && <ErrorBox message={actionError} />}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='text-destructive-foreground bg-destructive hover:bg-destructive/90'
                disabled={deleteMutation.isPending}
                onClick={(event) => {
                  event.preventDefault()
                  if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
                }}
              >
                {deleteMutation.isPending ? (
                  <Loader2
                    className='me-2 size-4 animate-spin'
                    aria-hidden='true'
                  />
                ) : null}
                {t('identity.connections.confirmDelete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PermissionGuard>
  )
}

function ConnectionFormDialog({
  open,
  client,
  error,
  saving,
  onOpenChange,
  onSave,
}: {
  open: boolean
  client: SocialClient | null
  error: string | null
  saving: boolean
  onOpenChange: (open: boolean) => void
  onSave: (draft: ConnectionDraft) => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<ConnectionDraft>(() =>
    toDraft(client ?? undefined)
  )
  const [currentPassword, setCurrentPassword] = useState('')

  const update = <K extends keyof ConnectionDraft>(
    key: K,
    value: ConnectionDraft[K]
  ) => setDraft((previous) => ({ ...previous, [key]: value }))

  const hasExistingLoginSecret = Boolean(client?.client_secret)
  const hasExistingSyncSecret = Boolean(client?.sync_client_secret)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[92vh] overflow-y-auto sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>
            {t(
              client ? 'identity.form.editTitle' : 'identity.form.createTitle'
            )}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onSave({
              ...draft,
              current_password: currentPassword,
            } as ConnectionDraft)
          }}
          className='space-y-5'
        >
          {error && <ErrorBox message={error} />}
          <section className='space-y-4'>
            <h2 className='text-sm font-semibold'>
              {t('identity.detail.tabs.overview')}
            </h2>
            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-name'>
                  {t('identity.form.name')} *
                </Label>
                <Input
                  id='identity-name'
                  required
                  maxLength={100}
                  value={draft.name}
                  onChange={(event) => update('name', event.target.value)}
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-code'>
                  {t('identity.form.code')} *
                </Label>
                <Input
                  id='identity-code'
                  required
                  maxLength={64}
                  value={draft.code}
                  onChange={(event) => update('code', event.target.value)}
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-type'>
                  {t('identity.connections.sourceType')} *
                </Label>
                <Input
                  id='identity-type'
                  required
                  maxLength={50}
                  value={draft.social_type}
                  onChange={(event) =>
                    update('social_type', event.target.value)
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-client-id'>
                  {t('identity.form.clientId')} *
                </Label>
                <Input
                  id='identity-client-id'
                  required
                  maxLength={255}
                  value={draft.client_id}
                  onChange={(event) => update('client_id', event.target.value)}
                />
              </div>
            </div>
            <label
              className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
              htmlFor='identity-active'
            >
              <span>{t('identity.form.isActive')}</span>
              <Switch
                id='identity-active'
                checked={draft.is_active}
                onCheckedChange={(value) => update('is_active', value)}
              />
            </label>
          </section>

          <section className='space-y-4 rounded-lg border p-3 sm:p-4'>
            <div>
              <h2 className='text-sm font-semibold'>
                {t('identity.detail.tabs.login')}
              </h2>
              <p className='mt-1 text-xs text-muted-foreground'>
                {t('identity.detail.sourceNote')}
              </p>
            </div>
            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-issuer'>
                  {t('identity.form.issuer')}
                </Label>
                <Input
                  id='identity-issuer'
                  type='url'
                  value={draft.issuer}
                  onChange={(event) => update('issuer', event.target.value)}
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-discovery'>
                  {t('identity.form.discovery')}
                </Label>
                <Input
                  id='identity-discovery'
                  type='url'
                  value={draft.discovery_url}
                  onChange={(event) =>
                    update('discovery_url', event.target.value)
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-redirect'>
                  {t('identity.form.redirect')}
                </Label>
                <Input
                  id='identity-redirect'
                  type='url'
                  value={draft.redirect_uri}
                  onChange={(event) =>
                    update('redirect_uri', event.target.value)
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-frontend-url'>
                  {t('identity.form.frontendUrl')}
                </Label>
                <Input
                  id='identity-frontend-url'
                  type='url'
                  value={draft.frontend_login_url}
                  onChange={(event) =>
                    update('frontend_login_url', event.target.value)
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-scopes'>
                  {t('identity.form.scopes')}
                </Label>
                <Input
                  id='identity-scopes'
                  value={draft.scopes}
                  onChange={(event) => update('scopes', event.target.value)}
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-source'>
                  {t('identity.form.requiredSource')}
                </Label>
                <Input
                  id='identity-source'
                  maxLength={64}
                  value={draft.required_source}
                  onChange={(event) =>
                    update('required_source', event.target.value)
                  }
                />
              </div>
              <div className='space-y-1.5 sm:col-span-2'>
                <Label htmlFor='identity-claims'>
                  {t('identity.form.claimMapping')}
                </Label>
                <textarea
                  id='identity-claims'
                  rows={4}
                  value={draft.claim_mapping}
                  onChange={(event) =>
                    update('claim_mapping', event.target.value)
                  }
                  className='w-full rounded-md border bg-background px-3 py-2 font-mono text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring'
                  spellCheck={false}
                />
              </div>
              <div className='space-y-1.5 sm:col-span-2'>
                <Label htmlFor='identity-secret'>
                  {t('identity.form.clientSecret')}
                </Label>
                {hasExistingLoginSecret && (
                  <p className='text-xs text-muted-foreground'>
                    {t('identity.form.secretConfigured')}
                  </p>
                )}
                <Input
                  id='identity-secret'
                  type='password'
                  autoComplete='new-password'
                  placeholder={
                    hasExistingLoginSecret
                      ? t('identity.form.replaceSecret')
                      : undefined
                  }
                  value={draft.client_secret}
                  onChange={(event) =>
                    update('client_secret', event.target.value)
                  }
                />
              </div>
              <label
                className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                htmlFor='identity-login-enabled'
              >
                <span>{t('identity.form.loginEnabled')}</span>
                <Switch
                  id='identity-login-enabled'
                  checked={draft.login_enabled}
                  onCheckedChange={(value) => update('login_enabled', value)}
                />
              </label>
              <label
                className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                htmlFor='identity-provision'
              >
                <span>{t('identity.form.autoProvision')}</span>
                <Switch
                  id='identity-provision'
                  checked={draft.auto_provision}
                  onCheckedChange={(value) => update('auto_provision', value)}
                />
              </label>
            </div>
            <p className='rounded-md bg-muted/40 p-3 text-xs text-muted-foreground'>
              {t('identity.detail.scopeNote')}
            </p>
          </section>

          <section className='space-y-4 rounded-lg border p-3 sm:p-4'>
            <div>
              <h2 className='text-sm font-semibold'>
                {t('identity.detail.tabs.sync')}
              </h2>
              <p className='mt-1 text-xs text-muted-foreground'>
                {t('identity.detail.sourceNote')}
              </p>
            </div>
            <div className='grid gap-4 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-sync-client'>
                  {t('identity.form.syncClientId')}
                </Label>
                <Input
                  id='identity-sync-client'
                  value={draft.sync_client_id}
                  disabled={draft.sync_use_login_credentials}
                  onChange={(event) =>
                    update('sync_client_id', event.target.value)
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-sync-secret'>
                  {t('identity.form.syncClientSecret')}
                </Label>
                {hasExistingSyncSecret && (
                  <p className='text-xs text-muted-foreground'>
                    {t('identity.form.secretConfigured')}
                  </p>
                )}
                <Input
                  id='identity-sync-secret'
                  type='password'
                  autoComplete='new-password'
                  disabled={draft.sync_use_login_credentials}
                  placeholder={
                    hasExistingSyncSecret
                      ? t('identity.form.replaceSecret')
                      : undefined
                  }
                  value={draft.sync_client_secret}
                  onChange={(event) =>
                    update('sync_client_secret', event.target.value)
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='identity-sync-interval'>
                  {t('identity.form.syncInterval')}
                </Label>
                <Input
                  id='identity-sync-interval'
                  type='number'
                  min={60}
                  max={86400}
                  value={draft.sync_interval_seconds}
                  onChange={(event) =>
                    update('sync_interval_seconds', event.target.value)
                  }
                />
              </div>
              <div className='flex flex-col gap-3'>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-reuse-login'
                >
                  <span>{t('identity.form.reuseLogin')}</span>
                  <Switch
                    id='identity-reuse-login'
                    checked={draft.sync_use_login_credentials}
                    onCheckedChange={(value) =>
                      update('sync_use_login_credentials', value)
                    }
                  />
                </label>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-sync-enabled'
                >
                  <span>{t('identity.form.syncEnabled')}</span>
                  <Switch
                    id='identity-sync-enabled'
                    checked={draft.sync_enabled}
                    onCheckedChange={(value) => update('sync_enabled', value)}
                  />
                </label>
                <label
                  className='flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm'
                  htmlFor='identity-schedule-enabled'
                >
                  <span>{t('identity.form.syncScheduleEnabled')}</span>
                  <Switch
                    id='identity-schedule-enabled'
                    checked={draft.sync_schedule_enabled}
                    onCheckedChange={(value) =>
                      update('sync_schedule_enabled', value)
                    }
                  />
                </label>
              </div>
              {client &&
                (draft.client_secret.trim() ||
                  draft.sync_client_secret.trim()) && (
                  <div className='space-y-1.5 sm:col-span-2'>
                    <Label htmlFor='identity-current-password'>
                      {t('identity.form.currentPassword')} *
                    </Label>
                    <Input
                      id='identity-current-password'
                      type='password'
                      autoComplete='current-password'
                      value={currentPassword}
                      onChange={(event) =>
                        setCurrentPassword(event.target.value)
                      }
                    />
                  </div>
                )}
            </div>
          </section>

          <div className='space-y-1.5'>
            <Label htmlFor='identity-remark'>{t('identity.form.remark')}</Label>
            <Input
              id='identity-remark'
              maxLength={255}
              value={draft.remark}
              onChange={(event) => update('remark', event.target.value)}
            />
          </div>
          <div className='flex flex-col-reverse gap-2 sm:flex-row sm:justify-end'>
            <Button
              type='button'
              variant='outline'
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button type='submit' disabled={saving} aria-busy={saving}>
              {saving && (
                <Loader2
                  className='me-2 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              {saving ? t('identity.form.saving') : t('identity.form.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
