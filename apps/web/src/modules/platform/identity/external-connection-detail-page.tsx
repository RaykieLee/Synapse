import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import {
  createSyncRun,
  getSocialClient,
  getSyncRun,
  listSyncRunItems,
  listSyncRuns,
  retrySyncRun,
  testSocialClient,
  type IdentityTestResult,
  type SyncRun,
  type SyncRunItem,
} from '@/modules/platform/api/identity'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  ErrorBox,
  PageHeader,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Clock3,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  formatIdentityTimestamp,
  getIdentityErrorMessage,
  identityDetailKey,
  identityRunKey,
  identityRunsKey,
  isActiveSyncStatus,
  newIdempotencyKey,
} from './identity-helpers'

type DetailTab = 'overview' | 'login' | 'sync' | 'runs'
const RUN_PAGE_SIZE = 10
const ITEM_PAGE_SIZE = 20

function getDisplayStatus(status: string, t: (key: string) => string) {
  const key = `identity.sync.status.${status}`
  const translated = t(key)
  return translated === key ? status : translated
}

function statusVariant(
  status: string
): 'outline' | 'secondary' | 'destructive' {
  if (status === 'failed' || status === 'conflict') return 'destructive'
  if (status === 'running' || status === 'queued' || status === 'pending')
    return 'secondary'
  return 'outline'
}

function parseStats(
  stats: Record<string, unknown> | null | undefined,
  key: string
): number {
  if (!stats) return 0
  const plural = `${key}s`
  const value = stats[key] ?? stats[plural]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function runSummary(run: SyncRun) {
  const stats = run.stats_json ?? {}
  return {
    objects: parseStats(stats, 'objects'),
    applied: parseStats(stats, 'applied'),
    pending: parseStats(stats, 'pending'),
    skipped: parseStats(stats, 'skipped'),
    failed: parseStats(stats, 'failed'),
    created: parseStats(stats, 'created'),
    updated: parseStats(stats, 'updated'),
    disabled: parseStats(stats, 'disabled'),
    conflicts: parseStats(stats, 'conflicts'),
  }
}

function isPreviewReady(run: SyncRun | undefined): boolean {
  return Boolean(
    run && run.mode === 'preview' && run.status === 'preview_ready'
  )
}

export function ExternalConnectionDetailPage({
  connectionId,
}: {
  connectionId: string
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const queryClient = useQueryClient()
  const actorId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  const tenants = useContextStore((state) => state.tenants)
  const canList = useHasPermission('system:social-client:list')
  const canUpdate = useHasPermission('system:social-client:update')
  const canSync = useHasPermission('system:social-client:sync')
  const selectedTab = (
    ['overview', 'login', 'sync', 'runs'].includes(String(search.tab))
      ? search.tab
      : 'overview'
  ) as DetailTab
  const [runPage, setRunPage] = useState(1)
  const [itemsPage, setItemsPage] = useState(1)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [testResults, setTestResults] = useState<IdentityTestResult | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  const [unknownSubmission, setUnknownSubmission] = useState<
    SyncRun['mode'] | null
  >(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [confirmApply, setConfirmApply] = useState(false)

  const connectionQuery = useQuery({
    queryKey: identityDetailKey(actorId, tenantId, connectionId),
    queryFn: () => getSocialClient(connectionId),
    enabled: canList && Boolean(connectionId),
    retry: false,
  })
  const client = connectionQuery.data

  const runsQuery = useQuery({
    queryKey: identityRunsKey(actorId, tenantId, connectionId, runPage),
    queryFn: () =>
      listSyncRuns(connectionId, { page: runPage, page_size: RUN_PAGE_SIZE }),
    enabled: canList && Boolean(client),
    retry: false,
  })

  const activeRunFromList = runsQuery.data?.items.find((run) =>
    isActiveSyncStatus(run.status)
  )
  const selectedRunIdEffective =
    selectedRunId ??
    activeRunFromList?.id ??
    runsQuery.data?.items[0]?.id ??
    null
  const runQuery = useQuery({
    queryKey: identityRunKey(
      actorId,
      tenantId,
      connectionId,
      selectedRunIdEffective ?? ''
    ),
    queryFn: () => getSyncRun(connectionId, selectedRunIdEffective!),
    enabled: Boolean(selectedRunIdEffective),
    retry: false,
    refetchInterval: (query) =>
      query.state.data && isActiveSyncStatus(query.state.data.status)
        ? 2500
        : false,
  })
  const selectedRun = runQuery.data
  const previewReady = isPreviewReady(selectedRun)
  const isActiveRun = Boolean(
    activeRunFromList || (selectedRun && isActiveSyncStatus(selectedRun.status))
  )
  const runItemsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      null,
      'external-identity-run-items',
      connectionId,
      selectedRunIdEffective,
      itemsPage
    ),
    queryFn: () =>
      listSyncRunItems(connectionId, selectedRunIdEffective!, {
        page: itemsPage,
        page_size: ITEM_PAGE_SIZE,
      }),
    enabled:
      Boolean(selectedRunIdEffective) &&
      ((selectedRun?.mode === 'preview' && isPreviewReady(selectedRun)) ||
        selectedTab === 'runs'),
    retry: false,
  })

  const listKey = identityRunsKey(actorId, tenantId, connectionId, runPage)
  const testMutation = useMutation({
    mutationFn: (capability: 'login' | 'sync') =>
      testSocialClient(connectionId, capability),
    onSuccess: setTestResults,
    onError: (reason) => setError(getIdentityErrorMessage(reason, t)),
  })

  const createRunMutation = useMutation({
    mutationFn: (variables: {
      connectionId: string
      body: {
        mode: 'preview' | 'apply'
        idempotency_key: string
        preview_id?: string
      }
    }) => createSyncRun(variables.connectionId, variables.body),
    onSuccess: async (run) => {
      setSelectedRunId(run.id)
      setUnknownSubmission(null)
      setError(null)
      setItemsPage(1)
      setRunPage(1)
      await queryClient.invalidateQueries({ queryKey: listKey })
      if (run.mode === 'apply') {
        toast.message(t('identity.sync.accepted'))
      }
    },
    onError: async (_reason, variables) => {
      setUnknownSubmission(variables.body.mode)
      setError(t('identity.sync.unknown'))
      await queryClient.invalidateQueries({ queryKey: listKey })
      const refreshed = await runsQuery.refetch()
      const newer =
        refreshed.data?.items.filter(
          (run) =>
            run.mode === variables.body.mode &&
            startedAt !== null &&
            Date.parse(run.created_at) >= startedAt - 5000
        ) ?? []
      if (newer.length === 1) {
        setSelectedRunId(newer[0].id)
        setUnknownSubmission(null)
        setError(null)
      }
    },
  })

  const retryMutation = useMutation({
    mutationFn: ({
      runId,
      idempotencyKey,
    }: {
      runId: string
      idempotencyKey: string
    }) => retrySyncRun(connectionId, runId, idempotencyKey),
    onSuccess: async (run) => {
      setSelectedRunId(run.id)
      setError(null)
      setRunPage(1)
      await queryClient.invalidateQueries({ queryKey: listKey })
    },
    onError: (reason) => setError(getIdentityErrorMessage(reason, t)),
  })

  const updateTab = useCallback(
    (value: string) => {
      const tab = value as DetailTab
      void navigate({
        search: (previous: Record<string, unknown>) =>
          ({ ...previous, tab: tab === 'overview' ? undefined : tab }) as never,
        replace: true,
      } as never)
    },
    [navigate]
  )

  const selectedRunStatus = selectedRun?.status
  useEffect(() => {
    if (selectedRunStatus && !isActiveSyncStatus(selectedRunStatus)) {
      void queryClient.invalidateQueries({
        queryKey: identityRunsKey(actorId, tenantId, connectionId, runPage),
      })
    }
  }, [actorId, tenantId, connectionId, runPage, queryClient, selectedRunStatus])

  if (
    selectedRun &&
    unknownSubmission &&
    selectedRun.mode === unknownSubmission &&
    startedAt !== null &&
    Date.parse(selectedRun.created_at) >= startedAt - 5000
  ) {
    setUnknownSubmission(null)
    setError(null)
  }

  const tenantName = tenants.find(
    (membership) => membership.tenant.id === tenantId
  )?.tenant.name
  const currentPreviewItems: SyncRunItem[] = runItemsQuery.data?.items ?? []
  const runPages = Math.max(
    1,
    Math.ceil((runsQuery.data?.total ?? 0) / RUN_PAGE_SIZE)
  )
  const itemPages = Math.max(
    1,
    Math.ceil((runItemsQuery.data?.total ?? 0) / ITEM_PAGE_SIZE)
  )
  const summary = selectedRun ? runSummary(selectedRun) : null

  const beginSync = (mode: 'preview' | 'apply', previewId?: string) => {
    if (
      !client ||
      createRunMutation.isPending ||
      unknownSubmission ||
      isActiveRun
    )
      return
    const idempotencyKey = newIdempotencyKey()
    setStartedAt(Date.now())
    setError(null)
    createRunMutation.mutate({
      connectionId: client.id,
      body: {
        mode,
        idempotency_key: idempotencyKey,
        ...(previewId ? { preview_id: previewId } : {}),
      },
    })
  }

  const refreshRuns = async () => {
    await Promise.all([runsQuery.refetch(), connectionQuery.refetch()])
    if (selectedRunIdEffective) await runQuery.refetch()
  }

  const testResult = (capability: 'login' | 'sync') => {
    const result = testResults?.[capability]
    if (result && typeof result === 'object' && 'ok' in result)
      return result as { ok: boolean; code: string; message: string }
    if (
      testResults &&
      'ok' in testResults &&
      typeof testResults.ok === 'boolean'
    )
      return testResults as { ok: boolean; code: string; message: string }
    return undefined
  }

  const backLink = (
    <Button asChild variant='ghost' className='-ms-3 w-fit'>
      <Link to={'/system/social/clients' as never}>
        <ArrowLeft className='me-1 size-4' aria-hidden='true' />
        {t('identity.detail.back')}
      </Link>
    </Button>
  )

  if (connectionQuery.isLoading) {
    return (
      <div className='space-y-4' role='status' aria-label={t('common.loading')}>
        <div className='h-10 w-48 animate-pulse rounded bg-muted' />
        <div className='h-28 animate-pulse rounded-xl bg-muted' />
        <div className='h-72 animate-pulse rounded-xl bg-muted' />
      </div>
    )
  }
  if (connectionQuery.isError || !client) {
    return (
      <div className='space-y-4'>
        {backLink}
        <ErrorBox
          message={
            connectionQuery.error
              ? getIdentityErrorMessage(
                  connectionQuery.error,
                  t,
                  'identity.detail.loadFailed'
                )
              : t('identity.detail.notFound')
          }
        />
        <Button
          variant='outline'
          onClick={() => void connectionQuery.refetch()}
        >
          {t('common.retry')}
        </Button>
      </div>
    )
  }

  return (
    <div className='space-y-5'>
      {backLink}
      <PageHeader
        showScopeBadge={false}
        title={client.name}
        description={`${t('identity.connections.code')}: ${client.code || '—'} · ${tenantName || tenantId || '—'}`}
        actions={
          <Badge variant={client.is_active ? 'outline' : 'secondary'}>
            {client.is_active
              ? t('identity.connections.enabled')
              : t('identity.connections.disabled')}
          </Badge>
        }
      />
      {error && <ErrorBox message={error} />}

      <Tabs value={selectedTab} onValueChange={updateTab} className='space-y-4'>
        <TabsList className='grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4'>
          <TabsTrigger value='overview'>
            {t('identity.detail.tabs.overview')}
          </TabsTrigger>
          <TabsTrigger value='login'>
            {t('identity.detail.tabs.login')}
          </TabsTrigger>
          <TabsTrigger value='sync'>
            {t('identity.detail.tabs.sync')}
          </TabsTrigger>
          <TabsTrigger value='runs'>
            {t('identity.detail.tabs.runs')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value='overview' className='space-y-4'>
          <div className='grid gap-4 lg:grid-cols-2'>
            <InfoCard
              title={t('identity.overview.tenant')}
              description={tenantName || tenantId || '—'}
            >
              <p className='text-sm text-muted-foreground'>
                {t('identity.detail.sourceNote')}
              </p>
              <p className='font-mono text-xs break-all'>
                {client.issuer || '—'}
              </p>
            </InfoCard>
            <InfoCard title={t('identity.overview.tests')}>
              <CapabilitySummary
                enabled={client.is_active && client.login_enabled}
                label={t('identity.overview.login')}
                result={testResult('login')}
              />
              <CapabilitySummary
                enabled={client.is_active && client.sync_enabled}
                label={t('identity.overview.sync')}
                result={testResult('sync')}
              />
              <div className='flex flex-wrap gap-2 pt-2'>
                {canUpdate && (
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={testMutation.isPending || !client.login_enabled}
                    onClick={() => testMutation.mutate('login')}
                  >
                    {t('identity.connections.testLogin')}
                  </Button>
                )}
                {canSync && (
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={testMutation.isPending || !client.sync_enabled}
                    onClick={() => testMutation.mutate('sync')}
                  >
                    {t('identity.connections.testSync')}
                  </Button>
                )}
              </div>
            </InfoCard>
            <InfoCard
              title={t('identity.overview.lastRun')}
              description={
                selectedRun
                  ? getDisplayStatus(selectedRun.status, t)
                  : t('identity.sync.empty')
              }
            >
              {selectedRun && (
                <p className='text-sm text-muted-foreground'>
                  {formatIdentityTimestamp(selectedRun.created_at)}
                </p>
              )}
              <Button
                variant='outline'
                size='sm'
                onClick={() => updateTab('runs')}
              >
                {t('identity.detail.tabs.runs')}
              </Button>
            </InfoCard>
            <InfoCard
              title={t('identity.overview.lastSuccess')}
              description={
                client.last_sync_status === 'succeeded'
                  ? formatIdentityTimestamp(client.last_sync_at)
                  : t('identity.connections.neverSynced')
              }
            >
              <div className='flex flex-wrap gap-2'>
                <EnabledLabel
                  label={t('identity.overview.login')}
                  value={client.login_enabled}
                  t={t}
                />
                <EnabledLabel
                  label={t('identity.overview.sync')}
                  value={client.sync_enabled}
                  t={t}
                />
              </div>
            </InfoCard>
          </div>
          <p className='rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground'>
            {t('identity.detail.scopeNote')}
          </p>
        </TabsContent>

        <TabsContent value='login'>
          <section className={`${panelClass} space-y-4 p-4 sm:p-5`}>
            <SectionHeading
              title={t('identity.detail.tabs.login')}
              note={t('identity.detail.sourceNote')}
            />
            <DefinitionGrid
              values={[
                [t('identity.form.issuer'), client.issuer],
                [t('identity.form.discovery'), client.discovery_url],
                [t('identity.form.clientId'), client.client_id],
                [t('identity.form.redirect'), client.redirect_uri],
                [t('identity.form.frontendUrl'), client.frontend_login_url],
                [t('identity.form.scopes'), client.scopes],
                [t('identity.form.requiredSource'), client.required_source],
                [
                  t('identity.form.clientSecret'),
                  client.client_secret
                    ? t('identity.form.secretConfigured')
                    : t('identity.connections.disabled'),
                ],
                [
                  t('identity.form.loginEnabled'),
                  client.login_enabled
                    ? t('identity.connections.enabled')
                    : t('identity.connections.disabled'),
                ],
                [
                  t('identity.form.autoProvision'),
                  client.auto_provision
                    ? t('identity.connections.enabled')
                    : t('identity.connections.disabled'),
                ],
              ]}
            />
            {client.redirect_uri && (
              <a
                href={client.redirect_uri}
                target='_blank'
                rel='noreferrer'
                className='inline-flex items-center gap-1 text-sm break-all text-primary underline underline-offset-4'
              >
                <ExternalLink className='size-3.5' aria-hidden='true' />
                {client.redirect_uri}
              </a>
            )}
            <ClaimMapping mapping={client.claim_mapping} />
          </section>
        </TabsContent>

        <TabsContent value='sync' className='space-y-4'>
          <section className={`${panelClass} space-y-4 p-4 sm:p-5`}>
            <SectionHeading
              title={t('identity.detail.tabs.sync')}
              note={t('identity.detail.sourceNote')}
            />
            <DefinitionGrid
              values={[
                [
                  t('identity.form.syncClientId'),
                  client.sync_use_login_credentials
                    ? t('identity.form.reuseLogin')
                    : client.sync_client_id,
                ],
                [
                  t('identity.form.syncClientSecret'),
                  client.sync_use_login_credentials
                    ? t('identity.form.reuseLogin')
                    : client.sync_client_secret
                      ? t('identity.form.secretConfigured')
                      : t('identity.connections.disabled'),
                ],
                [
                  t('identity.form.syncEnabled'),
                  client.sync_enabled
                    ? t('identity.connections.enabled')
                    : t('identity.connections.disabled'),
                ],
                [
                  t('identity.form.syncScheduleEnabled'),
                  client.sync_schedule_enabled
                    ? t('identity.connections.enabled')
                    : t('identity.connections.disabled'),
                ],
                [
                  t('identity.form.syncInterval'),
                  `${client.sync_interval_seconds}`,
                ],
                [
                  t('identity.connections.lastSuccess'),
                  client.last_sync_status === 'succeeded'
                    ? formatIdentityTimestamp(client.last_sync_at)
                    : t('identity.connections.neverSynced'),
                ],
              ]}
            />
            <p className='rounded-md bg-muted/40 p-3 text-sm text-muted-foreground'>
              {t('identity.sync.previewNotReady')}
            </p>
            <p className='text-sm text-muted-foreground'>
              {t('identity.sync.upstreamNote')}
            </p>
            {!canSync && (
              <p className='text-sm text-muted-foreground'>
                {t('identity.errors.forbidden')}
              </p>
            )}
            {canSync && !client.sync_enabled && (
              <p className='text-sm text-muted-foreground'>
                {t('identity.connections.disabled')}
              </p>
            )}
            {canSync && (
              <div className='flex flex-col gap-2 sm:flex-row sm:flex-wrap'>
                <Button
                  disabled={
                    !client.sync_enabled ||
                    createRunMutation.isPending ||
                    unknownSubmission !== null ||
                    isActiveRun
                  }
                  onClick={() => beginSync('preview')}
                >
                  {createRunMutation.isPending &&
                  createRunMutation.variables?.body.mode === 'preview' ? (
                    <Loader2
                      className='me-2 size-4 animate-spin'
                      aria-hidden='true'
                    />
                  ) : null}
                  {createRunMutation.isPending &&
                  createRunMutation.variables?.body.mode === 'preview'
                    ? t('identity.sync.previewing')
                    : t('identity.sync.preview')}
                </Button>
                {previewReady && (
                  <Button
                    variant='destructive'
                    disabled={
                      !client.sync_enabled ||
                      createRunMutation.isPending ||
                      unknownSubmission !== null ||
                      isActiveRun
                    }
                    onClick={() => setConfirmApply(true)}
                  >
                    {t('identity.sync.apply')}
                  </Button>
                )}
                {isActiveRun && (
                  <Button variant='outline' onClick={() => updateTab('runs')}>
                    <Clock3 className='me-1 size-4' aria-hidden='true' />
                    {t('identity.sync.activeRun')} ·{' '}
                    {selectedRun?.id.slice(0, 8)}
                  </Button>
                )}
                {unknownSubmission && (
                  <Button variant='outline' onClick={() => void refreshRuns()}>
                    <RefreshCw className='me-1 size-4' aria-hidden='true' />
                    {t('common.refresh')}
                  </Button>
                )}
              </div>
            )}
            {selectedRun?.mode === 'preview' && summary && (
              <div
                className='space-y-4 rounded-lg border p-3 sm:p-4'
                aria-live='polite'
              >
                <div className='flex flex-wrap items-start justify-between gap-2'>
                  <div>
                    <h3 className='font-semibold'>
                      {t('identity.sync.items')}
                    </h3>
                    <p className='text-sm text-muted-foreground'>
                      {t('identity.sync.run')} {selectedRun.id} ·{' '}
                      {getDisplayStatus(selectedRun.status, t)}
                    </p>
                  </div>
                  <Badge variant={statusVariant(selectedRun.status)}>
                    {getDisplayStatus(selectedRun.status, t)}
                  </Badge>
                </div>
                <StatsSummary summary={summary} t={t} />
                {selectedRun.status !== 'preview_ready' && (
                  <p role='status' className='text-sm text-muted-foreground'>
                    {selectedRun.status === 'failed'
                      ? selectedRun.error_code || t('identity.errors.generic')
                      : t('identity.sync.previewing')}
                  </p>
                )}
                {previewReady && (
                  <SyncItemsTable
                    items={currentPreviewItems}
                    loading={runItemsQuery.isLoading}
                    error={runItemsQuery.isError}
                    t={t}
                  />
                )}
                {previewReady &&
                  runItemsQuery.data &&
                  runItemsQuery.data.total > ITEM_PAGE_SIZE && (
                    <PageControls
                      page={itemsPage}
                      pages={itemPages}
                      onPage={setItemsPage}
                      t={t}
                    />
                  )}
              </div>
            )}
          </section>
        </TabsContent>

        <TabsContent value='runs' className='space-y-4'>
          <section className={`${panelClass} space-y-4 p-4 sm:p-5`}>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <SectionHeading title={t('identity.detail.tabs.runs')} />
              <Button
                variant='outline'
                size='sm'
                onClick={() => void refreshRuns()}
                disabled={runsQuery.isFetching}
              >
                <RefreshCw
                  className={`me-1 size-4 ${runsQuery.isFetching ? 'animate-spin' : ''}`}
                  aria-hidden='true'
                />
                {t('common.refresh')}
              </Button>
            </div>
            {runsQuery.isError && (
              <div className='space-y-2'>
                <ErrorBox message={t('identity.sync.loadFailed')} />
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => void runsQuery.refetch()}
                >
                  {t('common.retry')}
                </Button>
              </div>
            )}
            {runsQuery.isLoading ? (
              <div className='space-y-2' role='status'>
                {[0, 1, 2].map((item) => (
                  <div
                    key={item}
                    className='h-16 animate-pulse rounded bg-muted'
                  />
                ))}
              </div>
            ) : !runsQuery.isError &&
              (runsQuery.data?.items.length ?? 0) === 0 ? (
              <div className='rounded-lg border p-4 text-sm text-muted-foreground'>
                {t('identity.sync.empty')}
              </div>
            ) : null}
            <div className='space-y-2'>
              {(runsQuery.data?.items ?? []).map((run) => (
                <button
                  key={run.id}
                  type='button'
                  className={`grid w-full gap-2 rounded-lg border p-3 text-start hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[1fr_auto_auto] sm:items-center ${selectedRunIdEffective === run.id ? 'border-primary' : ''}`}
                  aria-pressed={selectedRunIdEffective === run.id}
                  onClick={() => {
                    setSelectedRunId(run.id)
                    setItemsPage(1)
                    setUnknownSubmission(null)
                    setError(null)
                  }}
                >
                  <span className='min-w-0'>
                    <span className='block truncate font-mono text-xs'>
                      {run.id}
                    </span>
                    <span className='text-xs text-muted-foreground'>
                      {formatIdentityTimestamp(run.created_at)} ·{' '}
                      {run.stage
                        ? t(`identity.sync.stage.${run.stage}`)
                        : t('identity.sync.stage.completed')}
                    </span>
                  </span>
                  <span className='flex flex-wrap gap-1'>
                    <Badge variant='secondary'>
                      {t(`identity.sync.mode.${run.mode}`) ===
                      `identity.sync.mode.${run.mode}`
                        ? run.mode
                        : t(`identity.sync.mode.${run.mode}`)}
                    </Badge>
                    <Badge variant={statusVariant(run.status)}>
                      {getDisplayStatus(run.status, t)}
                    </Badge>
                  </span>
                  <span className='text-xs text-muted-foreground'>
                    {run.attempts ?? 0} {t('identity.sync.attempts')}
                  </span>
                </button>
              ))}
            </div>
            {runsQuery.data && runsQuery.data.total > RUN_PAGE_SIZE && (
              <PageControls
                page={runPage}
                pages={runPages}
                onPage={setRunPage}
                t={t}
              />
            )}
          </section>
          {selectedRun && (
            <section
              className={`${panelClass} space-y-4 p-4 sm:p-5`}
              aria-live='polite'
            >
              <div className='flex flex-wrap items-start justify-between gap-2'>
                <div>
                  <h2 className='font-semibold'>
                    {t('identity.sync.run')} {selectedRun.id}
                  </h2>
                  <p className='text-sm text-muted-foreground'>
                    {formatIdentityTimestamp(
                      selectedRun.started_at || selectedRun.created_at
                    )}{' '}
                    ·{' '}
                    {selectedRun.completed_at
                      ? formatIdentityTimestamp(selectedRun.completed_at)
                      : getDisplayStatus(selectedRun.status, t)}
                  </p>
                </div>
                <Badge variant={statusVariant(selectedRun.status)}>
                  {getDisplayStatus(selectedRun.status, t)}
                </Badge>
              </div>
              {summary && <StatsSummary summary={summary} t={t} />}
              {selectedRun.error_code && (
                <p
                  role='status'
                  className='rounded-md bg-destructive/5 p-3 text-sm text-destructive'
                >
                  {t(`identity.errors.${selectedRun.error_code}`) ===
                  `identity.errors.${selectedRun.error_code}`
                    ? selectedRun.error_code
                    : t(`identity.errors.${selectedRun.error_code}`)}
                </p>
              )}
              {(selectedRun.status === 'failed' ||
                selectedRun.status === 'partial' ||
                selectedRun.status === 'partially_succeeded') &&
                canSync && (
                  <Button
                    variant='outline'
                    disabled={retryMutation.isPending}
                    onClick={() =>
                      retryMutation.mutate({
                        runId: selectedRun.id,
                        idempotencyKey: newIdempotencyKey(),
                      })
                    }
                  >
                    {retryMutation.isPending && (
                      <Loader2
                        className='me-2 size-4 animate-spin'
                        aria-hidden='true'
                      />
                    )}
                    {t('identity.sync.retry')}
                  </Button>
                )}
              <SyncItemsTable
                items={runItemsQuery.data?.items ?? []}
                loading={runItemsQuery.isLoading}
                error={runItemsQuery.isError}
                t={t}
              />
              {runItemsQuery.data &&
                runItemsQuery.data.total > ITEM_PAGE_SIZE && (
                  <PageControls
                    page={itemsPage}
                    pages={itemPages}
                    onPage={setItemsPage}
                    t={t}
                  />
                )}
            </section>
          )}
        </TabsContent>
      </Tabs>

      <AlertDialog open={confirmApply} onOpenChange={setConfirmApply}>
        <AlertDialogContent className='max-h-[90vh] overflow-y-auto'>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('identity.sync.confirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('identity.sync.confirmDesc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {summary && <StatsSummary summary={summary} t={t} />}
          <div className='rounded-md bg-muted/40 p-3 text-sm'>
            <p className='font-medium'>{client.name}</p>
            <p className='text-muted-foreground'>{tenantName || tenantId}</p>
            <p className='font-mono text-xs text-muted-foreground'>
              {selectedRun?.preview_id || selectedRun?.id}
            </p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={createRunMutation.isPending}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={
                !previewReady ||
                !canSync ||
                createRunMutation.isPending ||
                unknownSubmission !== null
              }
              onClick={(event) => {
                event.preventDefault()
                setConfirmApply(false)
                if (selectedRun) beginSync('apply', selectedRun.id)
              }}
            >
              {createRunMutation.isPending && (
                <Loader2
                  className='me-2 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              {t('identity.sync.apply')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function InfoCard({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <Card>
      <CardHeader className='pb-3'>
        <CardTitle className='text-base'>{title}</CardTitle>
        {description && (
          <CardDescription className='break-all'>{description}</CardDescription>
        )}
      </CardHeader>
      {children && <CardContent className='space-y-3'>{children}</CardContent>}
    </Card>
  )
}

function SectionHeading({ title, note }: { title: string; note?: string }) {
  return (
    <div>
      <h2 className='font-semibold'>{title}</h2>
      {note && <p className='mt-1 text-sm text-muted-foreground'>{note}</p>}
    </div>
  )
}

function DefinitionGrid({
  values,
}: {
  values: Array<[string, string | null | undefined]>
}) {
  return (
    <dl className='grid gap-x-6 gap-y-4 sm:grid-cols-2'>
      {values.map(([label, value]) => (
        <div key={label} className='min-w-0'>
          <dt className='text-xs text-muted-foreground'>{label}</dt>
          <dd className='mt-1 text-sm break-all'>{value || '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

function ClaimMapping({ mapping }: { mapping: Record<string, unknown> }) {
  const { t } = useI18n()
  const entries = useMemo(() => Object.entries(mapping ?? {}), [mapping])
  return (
    <section className='space-y-2'>
      <h3 className='text-sm font-medium'>{t('identity.form.claimMapping')}</h3>
      {entries.length ? (
        <dl className='grid gap-2 sm:grid-cols-2'>
          {entries.map(([key, value]) => (
            <div key={key} className='rounded-md border p-2'>
              <dt className='font-mono text-xs text-muted-foreground'>{key}</dt>
              <dd className='text-sm break-all'>
                {typeof value === 'string' ? value : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className='text-sm text-muted-foreground'>—</p>
      )}
    </section>
  )
}

function CapabilitySummary({
  enabled,
  label,
  result,
}: {
  enabled: boolean
  label: string
  result?: { ok: boolean; code: string; message: string }
}) {
  const { t } = useI18n()
  return (
    <div className='flex flex-wrap items-start justify-between gap-2 border-b pb-2 last:border-0'>
      <span className='text-sm'>
        {label}:{' '}
        {enabled
          ? t('identity.connections.enabled')
          : t('identity.connections.disabled')}
      </span>
      {result && (
        <span
          className={`inline-flex items-center gap-1 text-xs ${result.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-destructive'}`}
          role='status'
        >
          {result.ok ? (
            <CheckCircle2 className='size-4' aria-hidden='true' />
          ) : (
            <CircleAlert className='size-4' aria-hidden='true' />
          )}
          {result.message || result.code}
        </span>
      )}
    </div>
  )
}

function EnabledLabel({
  label,
  value,
  t,
}: {
  label: string
  value: boolean
  t: (key: string) => string
}) {
  return (
    <Badge variant={value ? 'outline' : 'secondary'}>
      {label}:{' '}
      {value
        ? t('identity.connections.enabled')
        : t('identity.connections.disabled')}
    </Badge>
  )
}

function StatsSummary({
  summary,
  t,
}: {
  summary: ReturnType<typeof runSummary>
  t: (key: string) => string
}) {
  const labels: Array<[keyof typeof summary, string]> = [
    ['objects', 'objects'],
    ['created', 'created'],
    ['updated', 'updated'],
    ['disabled', 'disabled'],
    ['conflicts', 'conflicts'],
    ['applied', 'applied'],
    ['pending', 'pending'],
    ['skipped', 'skipped'],
    ['failed', 'failed'],
  ]
  return (
    <dl className='grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6'>
      {labels.map(([key, label]) => (
        <div key={key} className='rounded-md bg-muted/40 p-2'>
          <dt className='text-xs text-muted-foreground'>
            {t(`identity.sync.stats.${label}`)}
          </dt>
          <dd className='mt-1 text-lg font-semibold tabular-nums'>
            {summary[key]}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function SyncItemsTable({
  items,
  loading,
  error,
  t,
}: {
  items: SyncRunItem[]
  loading: boolean
  error: boolean
  t: (key: string) => string
}) {
  if (error) return <ErrorBox message={t('identity.sync.loadFailed')} />
  if (loading)
    return (
      <div className='space-y-2' role='status'>
        {[0, 1, 2].map((index) => (
          <div key={index} className='h-10 animate-pulse rounded bg-muted' />
        ))}
      </div>
    )
  if (items.length === 0)
    return (
      <p className='rounded-md bg-muted/30 p-3 text-sm text-muted-foreground'>
        {t('identity.sync.previewNotReady')}
      </p>
    )
  return (
    <div className='overflow-x-auto rounded-lg border'>
      <table className='w-full min-w-[680px] text-sm'>
        <thead className='bg-muted/40'>
          <tr>
            <th className='p-2 text-start font-medium'>
              {t('identity.sync.item.type')}
            </th>
            <th className='p-2 text-start font-medium'>
              {t('identity.sync.item.external')}
            </th>
            <th className='p-2 text-start font-medium'>
              {t('identity.sync.item.action')}
            </th>
            <th className='p-2 text-start font-medium'>
              {t('identity.sync.item.status')}
            </th>
            <th className='p-2 text-start font-medium'>
              {t('identity.sync.item.reason')}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr
              key={`${item.object_type}:${item.external_id}:${index}`}
              className='border-t'
            >
              <td className='p-2'>{item.object_type}</td>
              <td className='max-w-64 p-2'>
                <div className='truncate font-medium'>
                  {item.display_name || item.external_id}
                </div>
                <div className='truncate font-mono text-xs text-muted-foreground'>
                  {item.external_id}
                </div>
              </td>
              <td className='p-2'>{item.action}</td>
              <td className='p-2'>
                <Badge variant={statusVariant(item.status)}>
                  {item.status}
                </Badge>
              </td>
              <td className='max-w-64 p-2 text-muted-foreground'>
                {item.reason_code === 'EMAIL_MISSING'
                  ? t('identity.sync.item.emailMissing')
                  : item.reason_code || item.message || '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function PageControls({
  page,
  pages,
  onPage,
  t,
}: {
  page: number
  pages: number
  onPage: (page: number) => void
  t: (key: string, params?: Record<string, string | number>) => string
}) {
  return (
    <nav
      className='flex flex-wrap items-center justify-between gap-2'
      aria-label={t('identity.sync.items')}
    >
      <p className='text-sm text-muted-foreground'>
        {t('identity.connections.page', { page, pages })}
      </p>
      <div className='flex gap-2'>
        <Button
          variant='outline'
          size='sm'
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ArrowLeft className='me-1 size-4' aria-hidden='true' />
          {t('identity.connections.previous')}
        </Button>
        <Button
          variant='outline'
          size='sm'
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          {t('identity.connections.next')}
          <ArrowRight className='ms-1 size-4' aria-hidden='true' />
        </Button>
      </div>
    </nav>
  )
}
