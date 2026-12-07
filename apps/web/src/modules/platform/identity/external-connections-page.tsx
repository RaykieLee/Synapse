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
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTableSkeletonRows } from '@/components/data-table'
import { ConnectionFormDialog } from './connection-form-dialog'
import {
  buildConnectionPayload,
  CapabilityBadge,
  type ConnectionDraft,
  getTestCheckResult,
  resolveConnectionFormError,
  SOURCE_TYPE_PRESETS,
  SyncStatusBadge,
} from './connection-shared'
import {
  formatIdentityTimestamp,
  getIdentityErrorMessage,
  identityDetailKey,
  identityListKey,
  identityListPrefixKey,
  mergeIdentitySearch,
  type IdentitySearchParams,
} from './identity-helpers'

const PAGE_SIZE = 10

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

  const invalidateList = async (connectionId?: string) => {
    await queryClient.invalidateQueries({
      queryKey: identityListPrefixKey(actorId, tenantId),
    })
    if (connectionId) {
      await queryClient.invalidateQueries({
        queryKey: identityDetailKey(actorId, tenantId, connectionId),
      })
    }
  }

  const saveMutation = useMutation({
    mutationFn: async (input: {
      draft: ConnectionDraft
      client: SocialClient | null
    }) => {
      const body = buildConnectionPayload(input.draft, input.client)
      if (input.client) return updateSocialClient(input.client.id, body)
      return createSocialClient({
        ...body,
        agent_id: null,
        client_secret: input.draft.client_secret.trim() || null,
        sync_client_secret: input.draft.sync_client_secret.trim() || null,
      } as SocialClientInput)
    },
    onSuccess: async (saved, variables) => {
      await invalidateList(saved.id)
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
      setActionError(resolveConnectionFormError(error, t))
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
      const check =
        variables.capability === 'all'
          ? undefined
          : getTestCheckResult(result, variables.capability)
      if (check) {
        if (check.ok) toast.success(t('identity.connections.testPassed'))
        else toast.error(t('identity.connections.testFailed'))
      }
    },
    onError: (error) => setActionError(getIdentityErrorMessage(error, t)),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteSocialClient,
    onSuccess: async () => {
      setDeleteTarget(null)
      await invalidateList()
      toast.success(t('identity.connections.deleted'))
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
    onSuccess: async (updated) => {
      await invalidateList(updated.id)
      toast.success(t('identity.connections.saved'))
    },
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
  const typeOptions = useMemo(() => {
    const set = new Set<string>(SOURCE_TYPE_PRESETS)
    for (const client of rows) {
      if (client.social_type) set.add(client.social_type)
    }
    if (search.social_type) set.add(search.social_type)
    return [...set]
  }, [rows, search.social_type])

  const tenantName = tenants.find(
    (membership) => membership.tenant.id === tenantId
  )?.tenant.name

  const clearFilters = () => {
    setKeyword('')
    updateSearch({
      keyword: undefined,
      social_type: undefined,
      login_enabled: undefined,
      sync_enabled: undefined,
      last_sync_status: undefined,
      page: 1,
    })
  }

  const runTest = (client: SocialClient, capability: IdentityCapability) => {
    setActionError(null)
    testMutation.mutate({ connectionId: client.id, capability })
  }

  const renderTestChips = (client: SocialClient) => {
    const loginCheck = getTestCheckResult(testResults[client.id], 'login')
    const syncCheck = getTestCheckResult(testResults[client.id], 'sync')
    if (!loginCheck && !syncCheck) return null
    return (
      <div className='mt-1.5 flex flex-wrap gap-1.5' role='status'>
        {loginCheck && (
          <TestStatusPill
            label={t('identity.connections.login')}
            result={loginCheck}
          />
        )}
        {syncCheck && (
          <TestStatusPill
            label={t('identity.connections.directorySync')}
            result={syncCheck}
          />
        )}
      </div>
    )
  }

  return (
    <PermissionGuard permission='system:social-client:list'>
      <div className='space-y-6'>
        <PageHeader
          showScopeBadge={false}
          title={t('identity.connections.title')}
          description={
            <>
              {t('identity.connections.description')}{' '}
              <span className='font-medium text-foreground'>
                ({t('identity.connections.tenantScope')}:{' '}
                {tenantName || tenantId || '—'})
              </span>
            </>
          }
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

        <section className={cn(panelClass, 'p-4 sm:p-5')}>
          <div className='space-y-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <div className='relative w-full sm:w-64'>
                <Search
                  className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground'
                  aria-hidden='true'
                />
                <Input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder={t('identity.connections.search')}
                  aria-label={t('identity.connections.search')}
                  className='h-8 ps-8'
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
                  className='h-8 w-full sm:w-40'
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
                  className='h-8 w-full sm:w-36'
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
                  className='h-8 w-full sm:w-36'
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
                  className='h-8 w-full sm:w-40'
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

              {hasFilters && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-8 px-2 text-xs'
                  onClick={clearFilters}
                >
                  <X className='me-1 size-3.5' aria-hidden='true' />
                  {t('identity.connections.clearFilters')}
                </Button>
              )}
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
                    <TableHead className='text-end'>
                      {t('identity.connections.actions')}
                    </TableHead>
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
                                onClick={clearFilters}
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
                        <TableCell className='min-w-48'>
                          <div className='flex items-center gap-2'>
                            <span className='font-medium'>{client.name}</span>
                            {!client.is_active && (
                              <Badge
                                variant='secondary'
                                className='text-[10px]'
                              >
                                {t('identity.connections.disabled')}
                              </Badge>
                            )}
                          </div>
                          <div className='font-mono text-xs text-muted-foreground'>
                            {client.code || '—'}
                          </div>
                        </TableCell>
                        <TableCell className='max-w-60'>
                          <div className='truncate text-sm'>
                            {client.issuer || client.social_type}
                          </div>
                          <div className='text-xs text-muted-foreground'>
                            {client.protocol.toUpperCase()} ·{' '}
                            {client.social_type}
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
                        <TableCell className='min-w-44'>
                          <div className='space-y-1'>
                            {client.last_sync_status && (
                              <SyncStatusBadge
                                status={client.last_sync_status}
                              />
                            )}
                            <div className='text-xs text-muted-foreground'>
                              {client.last_sync_at
                                ? formatIdentityTimestamp(client.last_sync_at)
                                : t('identity.connections.neverSynced')}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className='text-end'>
                          <div className='inline-flex items-center justify-end gap-1'>
                            <Button asChild size='sm' variant='outline'>
                              <Link
                                to='/system/social/clients/$connectionId'
                                params={{ connectionId: client.id }}
                              >
                                {t('identity.connections.open')}
                              </Link>
                            </Button>
                            {canUpdate && (
                              <Button
                                type='button'
                                size='icon'
                                variant='ghost'
                                className='size-8'
                                aria-label={t('identity.connections.edit')}
                                title={t('identity.connections.edit')}
                                onClick={() => {
                                  setActionError(null)
                                  setDialog({ open: true, client })
                                }}
                              >
                                <Pencil className='size-4' aria-hidden='true' />
                              </Button>
                            )}
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  type='button'
                                  size='icon'
                                  variant='ghost'
                                  className='size-8'
                                  aria-label={t(
                                    'identity.connections.moreActions'
                                  )}
                                >
                                  <MoreHorizontal
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align='end'>
                                <DropdownMenuItem
                                  disabled={
                                    !canUpdate ||
                                    !client.login_enabled ||
                                    testMutation.isPending
                                  }
                                  onClick={() => runTest(client, 'login')}
                                >
                                  {t('identity.connections.testLogin')}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  disabled={
                                    !canSync ||
                                    !client.sync_enabled ||
                                    testMutation.isPending
                                  }
                                  onClick={() => runTest(client, 'sync')}
                                >
                                  {t('identity.connections.testSync')}
                                </DropdownMenuItem>
                                {canUpdate && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      disabled={toggleMutation.isPending}
                                      onClick={() =>
                                        toggleMutation.mutate({
                                          client,
                                          isActive: !client.is_active,
                                        })
                                      }
                                    >
                                      <Power
                                        className='me-2 size-3.5'
                                        aria-hidden='true'
                                      />
                                      {client.is_active
                                        ? t(
                                            'identity.connections.disableAction'
                                          )
                                        : t(
                                            'identity.connections.enableAction'
                                          )}
                                    </DropdownMenuItem>
                                  </>
                                )}
                                {canDelete && (
                                  <DropdownMenuItem
                                    className='text-destructive focus:text-destructive'
                                    onClick={() => setDeleteTarget(client)}
                                  >
                                    <Trash2
                                      className='me-2 size-3.5'
                                      aria-hidden='true'
                                    />
                                    {t('identity.connections.delete')}
                                  </DropdownMenuItem>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                          {renderTestChips(client)}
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
                    <div className='mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                      {client.last_sync_status && (
                        <SyncStatusBadge status={client.last_sync_status} />
                      )}
                      <span>
                        {client.last_sync_at
                          ? formatIdentityTimestamp(client.last_sync_at)
                          : t('identity.connections.neverSynced')}
                      </span>
                    </div>
                    {renderTestChips(client)}
                    <div className='mt-3 flex flex-wrap gap-2'>
                      <Button asChild size='sm' variant='outline'>
                        <Link
                          to='/system/social/clients/$connectionId'
                          params={{ connectionId: client.id }}
                        >
                          {t('identity.connections.open')}
                        </Link>
                      </Button>
                      {canUpdate && (
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={
                            !client.login_enabled || testMutation.isPending
                          }
                          onClick={() => runTest(client, 'login')}
                        >
                          {t('identity.connections.testLogin')}
                        </Button>
                      )}
                      {canSync && (
                        <Button
                          size='sm'
                          variant='outline'
                          disabled={
                            !client.sync_enabled || testMutation.isPending
                          }
                          onClick={() => runTest(client, 'sync')}
                        >
                          {t('identity.connections.testSync')}
                        </Button>
                      )}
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
                          onClick={clearFilters}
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
                {deleteMutation.isPending && (
                  <Loader2
                    className='me-2 size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {t('identity.connections.confirmDelete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PermissionGuard>
  )
}

function TestStatusPill({
  label,
  result,
}: {
  label: string
  result: { ok: boolean; code: string }
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]',
        result.ok
          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
          : 'bg-destructive/10 text-destructive'
      )}
    >
      {result.ok ? (
        <CheckCircle2 className='size-3 shrink-0' aria-hidden='true' />
      ) : (
        <CircleAlert className='size-3 shrink-0' aria-hidden='true' />
      )}
      <span>
        {label}: {result.code}
      </span>
    </span>
  )
}
