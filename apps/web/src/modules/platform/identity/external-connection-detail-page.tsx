import { useCallback, useEffect, useState } from 'react'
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
  updateSocialClient,
  type IdentityTestResult,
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
  Check,
  Clock3,
  Copy,
  Loader2,
  Pencil,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ConnectionFormDialog } from './connection-form-dialog'
import {
  buildConnectionPayload,
  CapabilityBadge,
  type ConnectionDraft,
  getTestCheckResult,
  resolveConnectionFormError,
  SyncStatusBadge,
} from './connection-shared'
import {
  CapabilitySummary,
  ClaimMappingCard,
  DefinitionGrid,
  getDisplayStatus,
  InfoCard,
  isPreviewReady,
  PageControls,
  runSummary,
  SectionHeading,
  StatsSummary,
  SyncItemsTable,
} from './connection-sync-components'
import {
  formatIdentityTimestamp,
  getIdentityErrorMessage,
  identityDetailKey,
  identityListPrefixKey,
  identityRunKey,
  identityRunsKey,
  identityRunsPrefixKey,
  isActiveSyncStatus,
  newIdempotencyKey,
} from './identity-helpers'

type DetailTab = 'overview' | 'login' | 'sync' | 'runs'
const RUN_PAGE_SIZE = 10
const ITEM_PAGE_SIZE = 20

export function ExternalConnectionDetailPage({
  connectionId,
}: {
  connectionId: string
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const search = useSearch({ strict: false }) as { tab?: string }
  const selectedTab: DetailTab =
    search.tab === 'login' || search.tab === 'sync' || search.tab === 'runs'
      ? search.tab
      : 'overview'

  const actorId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  const tenants = useContextStore((state) => state.tenants)
  const canUpdate = useHasPermission('system:social-client:update')
  const canSync = useHasPermission('system:social-client:sync')

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [runPage, setRunPage] = useState(1)
  const [itemsPage, setItemsPage] = useState(1)
  const [confirmApply, setConfirmApply] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [copiedCallback, setCopiedCallback] = useState(false)
  const [unknownSubmission, setUnknownSubmission] = useState<
    'preview' | 'apply' | null
  >(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [testResults, setTestResults] = useState<IdentityTestResult | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)

  const connectionQuery = useQuery({
    queryKey: identityDetailKey(actorId, tenantId, connectionId),
    queryFn: () => getSocialClient(connectionId),
    retry: false,
  })
  const client = connectionQuery.data

  const runsQuery = useQuery({
    queryKey: identityRunsKey(actorId, tenantId, connectionId, runPage),
    queryFn: () =>
      listSyncRuns(connectionId, { page: runPage, page_size: RUN_PAGE_SIZE }),
    enabled: Boolean(client),
    retry: false,
  })

  const selectedRunIdEffective =
    selectedRunId ?? runsQuery.data?.items[0]?.id ?? null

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
    refetchInterval: (query) => {
      const status = query.state.data?.status
      if (typeof document !== 'undefined' && document.hidden) return false
      return isActiveSyncStatus(status) ? 2000 : false
    },
  })
  const selectedRun = runQuery.data ?? runsQuery.data?.items[0]
  const isActiveRun = isActiveSyncStatus(selectedRun?.status)
  const previewReady = isPreviewReady(selectedRun)

  const runItemsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      null,
      'external-identity-run-items',
      connectionId,
      selectedRun?.id ?? '',
      itemsPage
    ),
    queryFn: () =>
      listSyncRunItems(connectionId, selectedRun!.id, {
        page: itemsPage,
        page_size: ITEM_PAGE_SIZE,
      }),
    enabled:
      Boolean(selectedRun?.id) &&
      !isActiveSyncStatus(selectedRun?.status) &&
      (selectedTab === 'runs' || (selectedTab === 'sync' && previewReady)),
    retry: false,
  })

  const runsPrefixKey = identityRunsPrefixKey(actorId, tenantId, connectionId)

  const editMutation = useMutation({
    mutationFn: (draft: ConnectionDraft) => {
      if (!client) throw new Error('NOT_FOUND')
      const body = buildConnectionPayload(draft, client)
      return updateSocialClient(client.id, body)
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: identityDetailKey(actorId, tenantId, connectionId),
        }),
        queryClient.invalidateQueries({
          queryKey: identityListPrefixKey(actorId, tenantId),
        }),
      ])
      toast.success(t('identity.connections.saved'))
      setEditOpen(false)
      setEditError(null)
    },
    onError: (reason) => {
      setEditError(resolveConnectionFormError(reason, t))
    },
  })

  const testMutation = useMutation({
    mutationFn: (capability: 'login' | 'sync') =>
      testSocialClient(connectionId, capability),
    onSuccess: (result, capability) => {
      setTestResults((previous) => ({ ...previous, ...result }))
      const check = getTestCheckResult(result, capability)
      if (check?.ok) toast.success(t('identity.connections.testPassed'))
      else if (check) toast.error(t('identity.connections.testFailed'))
    },
    onError: (reason) => setError(getIdentityErrorMessage(reason, t)),
  })

  const createRunMutation = useMutation({
    mutationFn: ({
      connectionId: id,
      body,
    }: {
      connectionId: string
      body: {
        mode: 'preview' | 'apply'
        idempotency_key: string
        preview_id?: string
      }
    }) => createSyncRun(id, body),
    onSuccess: async (run) => {
      setSelectedRunId(run.id)
      setItemsPage(1)
      setUnknownSubmission(null)
      setError(null)
      toast.success(t('identity.sync.accepted'))
      await queryClient.invalidateQueries({ queryKey: runsPrefixKey })
    },
    onError: async (_reason, variables) => {
      setUnknownSubmission(variables.body.mode)
      setError(t('identity.sync.unknown'))
      await queryClient.invalidateQueries({ queryKey: runsPrefixKey })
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
      await queryClient.invalidateQueries({ queryKey: runsPrefixKey })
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
        queryKey: identityRunsPrefixKey(actorId, tenantId, connectionId),
      })
    }
  }, [actorId, tenantId, connectionId, queryClient, selectedRunStatus])

  const recoveredUnknownRun = Boolean(
    selectedRun &&
    unknownSubmission &&
    selectedRun.mode === unknownSubmission &&
    startedAt !== null &&
    Date.parse(selectedRun.created_at) >= startedAt - 5000
  )
  const activeUnknownSubmission = recoveredUnknownRun ? null : unknownSubmission
  const displayedError = recoveredUnknownRun ? null : error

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
      activeUnknownSubmission ||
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

  const copyCallbackUrl = async () => {
    if (!client?.redirect_uri) return
    try {
      await navigator.clipboard.writeText(client.redirect_uri)
      setCopiedCallback(true)
      toast.success(t('identity.connections.copied'))
      window.setTimeout(() => setCopiedCallback(false), 2000)
    } catch {
      toast.error(t('identity.errors.generic'))
    }
  }

  const backLink = (
    <Button asChild variant='ghost' className='-ms-3 w-fit'>
      <Link to='/system/social/clients'>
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
          <div className='flex flex-wrap items-center gap-2'>
            <Badge variant={client.is_active ? 'outline' : 'secondary'}>
              {client.is_active
                ? t('identity.connections.enabled')
                : t('identity.connections.disabled')}
            </Badge>
            {canUpdate && (
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => {
                  setEditError(null)
                  setEditOpen(true)
                }}
              >
                <Pencil className='me-1.5 size-3.5' aria-hidden='true' />
                {t('identity.detail.editConnection')}
              </Button>
            )}
          </div>
        }
      />
      {displayedError && <ErrorBox message={displayedError} />}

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
                result={getTestCheckResult(testResults ?? undefined, 'login')}
              />
              <CapabilitySummary
                enabled={client.is_active && client.sync_enabled}
                label={t('identity.overview.sync')}
                result={getTestCheckResult(testResults ?? undefined, 'sync')}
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
                <CapabilityBadge
                  enabled={client.is_active && client.login_enabled}
                  label={t('identity.overview.login')}
                />
                <CapabilityBadge
                  enabled={client.is_active && client.sync_enabled}
                  label={t('identity.overview.sync')}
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
            <SectionHeading title={t('identity.detail.tabs.login')} />
            <DefinitionGrid
              values={[
                [t('identity.form.issuer'), client.issuer],
                [t('identity.form.discovery'), client.discovery_url],
                [t('identity.form.clientId'), client.client_id],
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
            <div className='rounded-md border bg-muted/20 p-3'>
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span className='text-xs text-muted-foreground'>
                  {t('identity.form.redirect')}
                </span>
                {client.redirect_uri && (
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-7 gap-1.5 text-xs'
                    onClick={() => void copyCallbackUrl()}
                  >
                    {copiedCallback ? (
                      <Check className='size-3.5 text-emerald-600' />
                    ) : (
                      <Copy className='size-3.5' />
                    )}
                    {copiedCallback
                      ? t('identity.connections.copied')
                      : t('identity.connections.copyCallback')}
                  </Button>
                )}
              </div>
              <p className='mt-1 font-mono text-xs break-all'>
                {client.redirect_uri || '—'}
              </p>
            </div>
            <ClaimMappingCard mapping={client.claim_mapping} />
          </section>
        </TabsContent>

        <TabsContent value='sync' className='space-y-4'>
          <section className={`${panelClass} space-y-4 p-4 sm:p-5`}>
            <SectionHeading title={t('identity.detail.tabs.sync')} />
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
            {!previewReady && (
              <p className='rounded-md bg-muted/40 p-3 text-sm text-muted-foreground'>
                {t('identity.sync.previewNotReady')}
              </p>
            )}
            <p className='text-xs text-muted-foreground'>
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
                    activeUnknownSubmission !== null ||
                    isActiveRun
                  }
                  onClick={() => beginSync('preview')}
                >
                  {createRunMutation.isPending &&
                    createRunMutation.variables?.body.mode === 'preview' && (
                      <Loader2
                        className='me-2 size-4 animate-spin'
                        aria-hidden='true'
                      />
                    )}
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
                      activeUnknownSubmission !== null ||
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
                {activeUnknownSubmission && (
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
                  <SyncStatusBadge status={selectedRun.status} />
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
                  className={`grid w-full gap-2 rounded-lg border p-3 text-start hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[1fr_auto_auto] sm:items-center ${selectedRunIdEffective === run.id ? 'border-primary bg-muted/20' : ''}`}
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
                  <span className='flex flex-wrap gap-1.5'>
                    <Badge variant='secondary'>
                      {t(`identity.sync.mode.${run.mode}`) ===
                      `identity.sync.mode.${run.mode}`
                        ? run.mode
                        : t(`identity.sync.mode.${run.mode}`)}
                    </Badge>
                    <SyncStatusBadge status={run.status} />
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
                <SyncStatusBadge status={selectedRun.status} />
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

      {editOpen && (
        <ConnectionFormDialog
          open={editOpen}
          client={client}
          error={editError}
          saving={editMutation.isPending}
          onOpenChange={setEditOpen}
          onSave={(draft) => editMutation.mutate(draft)}
        />
      )}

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
                activeUnknownSubmission !== null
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
