import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  Blocks,
  Eye,
  Filter,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type { TenantLifecycleStatus, TenantPublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { DataTableSkeletonRows, SortableTableHead, sortRows, type TableSortState } from '@/components/data-table'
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
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  listSimpleTenantPlans,
  listSimpleTenantTemplates,
  listTenants,
  syncTenantMenus,
} from '@/modules/platform/api/tenants'
import {
  SyncMenusPromptDialog,
  TenantFormDialog,
  TenantLifecycleDialog,
  TenantUsageDialog,
} from './tenant-dialogs'
import {
  dateStrToUtcIso,
  daysUntilIso,
  formatShortDate,
  getGovernanceErrorMessage,
  mergeTenantsListSearch,
  type TenantsListSearchParams,
} from './tenant-helpers'
import {
  ColumnVisibilityMenu,
  EmptyState,
  ErrorBox,
  FacetFilter,
  LifecycleBadge,
  PageHeader,
  panelClass,
  SuperuserGuard,
  TablePager,
} from './tenant-shared'

type TenantColumnKey = 'plan' | 'validity' | 'contact' | 'created_at'

export function TenantsListPage({
  search,
}: {
  search: TenantsListSearchParams
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const actorId = user?.id
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const isSuperuser = Boolean(user?.is_superuser)

  const page = search.page ?? 1
  const pageSize = search.page_size ?? 20
  const keyword = search.keyword ?? ''

  const [searchInput, setSearchInput] = useState(keyword)
  const [lastSyncedKeyword, setLastSyncedKeyword] = useState(keyword)
  if (keyword !== lastSyncedKeyword) {
    setLastSyncedKeyword(keyword)
    setSearchInput(keyword)
  }

  const updateSearch = useCallback(
    (next: Partial<TenantsListSearchParams>) => {
      void navigate({
        to: '/tenants/list',
        search: (prev) =>
          mergeTenantsListSearch(prev as TenantsListSearchParams, next),
        replace: true,
      })
    },
    [navigate],
  )

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === keyword) return
    const timer = window.setTimeout(() => {
      updateSearch({ keyword: trimmed || undefined, page: 1 })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, keyword, updateSearch])

  const [sorting, setSorting] = useState<TableSortState>(null)
  const [visibleColumns, setVisibleColumns] = useState<Set<TenantColumnKey>>(
    () => new Set(['plan', 'validity', 'contact', 'created_at']),
  )
  const [moreOpen, setMoreOpen] = useState(false)
  const [draftMore, setDraftMore] = useState({
    initialization_template_id: search.initialization_template_id ?? '',
    owner_name: search.owner_name ?? '',
    customer_source: search.customer_source ?? '',
    expires_before: search.expires_before ?? '',
  })

  const [formState, setFormState] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    tenant?: TenantPublic | null
  }>({ open: false, mode: 'create', tenant: null })
  const [usageTarget, setUsageTarget] = useState<TenantPublic | null>(null)
  const [lifecycleTarget, setLifecycleTarget] = useState<TenantPublic | null>(
    null,
  )
  const [syncPromptTarget, setSyncPromptTarget] = useState<TenantPublic | null>(
    null,
  )

  const plansQuery = useQuery({
    queryKey: synapseQueryKey(actorId, 'global', null, 'platform-plans-simple'),
    queryFn: listSimpleTenantPlans,
    enabled: isSuperuser,
    staleTime: 60_000,
  })

  const templatesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-templates-simple',
    ),
    queryFn: listSimpleTenantTemplates,
    enabled: isSuperuser,
    staleTime: 60_000,
  })

  const tenantsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-tenants',
      search,
    ),
    queryFn: () =>
      listTenants({
        page: search.page ?? 1,
        page_size: search.page_size ?? 20,
        keyword: search.keyword,
        lifecycle_status: search.lifecycle_status,
        plan_id: search.plan_id,
        initialization_template_id: search.initialization_template_id,
        owner_name: search.owner_name,
        customer_source: search.customer_source,
        expiring_in_days: search.expiring_in_days,
        expires_before: search.expires_before
          ? dateStrToUtcIso(search.expires_before)
          : undefined,
      }),
    enabled: isSuperuser,
  })

  const syncMenusMutation = useMutation({
    mutationFn: (tenantId: string) => syncTenantMenus(tenantId),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, currentTenantId, null, 'menus-me'),
      })
      toast.success(
        t('tenants.list.syncResult', {
          success: res.success_count ?? 1,
          skipped: res.skipped_count ?? 0,
          failed: res.failed_count ?? 0,
        }),
      )
    },
    onError: (err) => toast.error(getGovernanceErrorMessage(err, t)),
  })

  const plans = plansQuery.data ?? []
  const templates = templatesQuery.data ?? []
  const total = tenantsQuery.data?.total ?? 0
  const rows = useMemo(
    () =>
      sortRows(tenantsQuery.data?.items ?? [], sorting, (row, key) => {
        if (key === 'name') return row.name
        if (key === 'status') return row.lifecycle_status ?? 'formal'
        if (key === 'seats') return row.current_account_count ?? 0
        if (key === 'created_at') return row.created_at ?? ''
        return ''
      }),
    [tenantsQuery.data?.items, sorting],
  )

  const advancedCount = [
    search.initialization_template_id,
    search.owner_name,
    search.customer_source,
    search.expires_before,
  ].filter(Boolean).length

  const hasFilters = Boolean(
    keyword ||
      search.lifecycle_status ||
      search.plan_id ||
      search.expiring_in_days ||
      advancedCount,
  )

  const handleResetFilters = () => {
    setSearchInput('')
    updateSearch({
      keyword: undefined,
      lifecycle_status: undefined,
      plan_id: undefined,
      initialization_template_id: undefined,
      owner_name: undefined,
      customer_source: undefined,
      expiring_in_days: undefined,
      expires_before: undefined,
      page: 1,
    })
  }

  const toggleColumn = (key: TenantColumnKey) => {
    setVisibleColumns((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const columnCount = 3 + visibleColumns.size

  return (
    <SuperuserGuard>
      <div className='space-y-6'>
        <PageHeader
          title={t('tenants.list.title')}
          description={t('tenants.list.desc')}
          actions={
            <Button
              type='button'
              onClick={() =>
                setFormState({ open: true, mode: 'create', tenant: null })
              }
            >
              <Plus className='size-4' aria-hidden='true' />
              {t('tenants.list.createButton')}
            </Button>
          }
        />

        <section className={cn(panelClass, 'p-4 sm:p-5')}>
          <div className='space-y-4'>
            <div
              role='toolbar'
              aria-label={t('tenants.list.title')}
              className='flex flex-wrap items-center gap-2'
            >
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t('tenants.list.searchPlaceholder')}
                aria-label={t('tenants.list.searchPlaceholder')}
                className='h-8 w-full sm:w-64'
              />

              <FacetFilter<TenantLifecycleStatus>
                title={t('tenants.list.filterStatus')}
                value={search.lifecycle_status ?? ''}
                onChange={(v) =>
                  updateSearch({
                    lifecycle_status: v || undefined,
                    page: 1,
                  })
                }
                options={[
                  { value: 'formal', label: t('tenant.status.formal') },
                  { value: 'trial', label: t('tenant.status.trial') },
                  { value: 'frozen', label: t('tenant.status.frozen') },
                  { value: 'expired', label: t('tenant.status.expired') },
                  { value: 'archived', label: t('tenant.status.archived') },
                ]}
              />

              <FacetFilter<string>
                title={t('tenants.list.filterPlan')}
                value={search.plan_id ?? ''}
                onChange={(v) =>
                  updateSearch({ plan_id: v || undefined, page: 1 })
                }
                options={plans.map((p) => ({ value: p.id, label: p.name }))}
              />

              <FacetFilter<'7' | '30' | '90'>
                title={t('tenants.list.filterExpiring')}
                value={
                  search.expiring_in_days
                    ? (String(search.expiring_in_days) as '7' | '30' | '90')
                    : ''
                }
                onChange={(v) =>
                  updateSearch({
                    expiring_in_days: v
                      ? (Number(v) as 7 | 30 | 90)
                      : undefined,
                    page: 1,
                  })
                }
                options={[
                  { value: '7', label: t('tenants.list.expiring7') },
                  { value: '30', label: t('tenants.list.expiring30') },
                  { value: '90', label: t('tenants.list.expiring90') },
                ]}
              />

              <Popover
                open={moreOpen}
                onOpenChange={(open) => {
                  if (open) {
                    setDraftMore({
                      initialization_template_id:
                        search.initialization_template_id ?? '',
                      owner_name: search.owner_name ?? '',
                      customer_source: search.customer_source ?? '',
                      expires_before: search.expires_before ?? '',
                    })
                  }
                  setMoreOpen(open)
                }}
              >
                <PopoverTrigger asChild>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-8 border-dashed'
                  >
                    <Filter className='size-4' aria-hidden='true' />
                    <span>
                      {t('tenants.list.moreFilters')}
                      {advancedCount ? ` · ${advancedCount}` : ''}
                    </span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align='start'
                  className='w-80 max-w-[calc(100vw-2rem)] p-4'
                >
                  <div className='space-y-3'>
                    <div className='space-y-1'>
                      <Label className='text-xs'>
                        {t('tenants.list.filterTemplate')}
                      </Label>
                      <Select
                        value={draftMore.initialization_template_id || '__all__'}
                        onValueChange={(v) =>
                          setDraftMore((prev) => ({
                            ...prev,
                            initialization_template_id:
                              v === '__all__' ? '' : v,
                          }))
                        }
                      >
                        <SelectTrigger className='h-8'>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value='__all__'>
                            {t('tenants.table.all')}
                          </SelectItem>
                          {templates.map((tpl) => (
                            <SelectItem key={tpl.id} value={tpl.id}>
                              {tpl.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>
                        {t('tenants.list.filterOwner')}
                      </Label>
                      <Input
                        className='h-8'
                        value={draftMore.owner_name}
                        onChange={(e) =>
                          setDraftMore((prev) => ({
                            ...prev,
                            owner_name: e.target.value,
                          }))
                        }
                        placeholder={t('tenants.list.filterOwnerPlaceholder')}
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>
                        {t('tenants.list.filterSource')}
                      </Label>
                      <Input
                        className='h-8'
                        value={draftMore.customer_source}
                        onChange={(e) =>
                          setDraftMore((prev) => ({
                            ...prev,
                            customer_source: e.target.value,
                          }))
                        }
                        placeholder={t('tenants.list.filterSourcePlaceholder')}
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>
                        {t('tenants.list.filterExpiresBefore')}
                      </Label>
                      <Input
                        type='date'
                        className='h-8'
                        value={draftMore.expires_before}
                        onChange={(e) =>
                          setDraftMore((prev) => ({
                            ...prev,
                            expires_before: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className='flex justify-end gap-2 pt-1'>
                      <Button
                        type='button'
                        size='sm'
                        variant='ghost'
                        onClick={() => setMoreOpen(false)}
                      >
                        {t('common.cancel')}
                      </Button>
                      <Button
                        type='button'
                        size='sm'
                        onClick={() => {
                          updateSearch({
                            initialization_template_id:
                              draftMore.initialization_template_id || undefined,
                            owner_name:
                              draftMore.owner_name.trim() || undefined,
                            customer_source:
                              draftMore.customer_source.trim() || undefined,
                            expires_before:
                              draftMore.expires_before || undefined,
                            page: 1,
                          })
                          setMoreOpen(false)
                        }}
                      >
                        {t('tenants.list.applyFilters')}
                      </Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>

              {hasFilters && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-8 px-2'
                  onClick={handleResetFilters}
                >
                  {t('tenants.table.resetFilters')}
                  <X className='size-4' aria-hidden='true' />
                </Button>
              )}

              <ColumnVisibilityMenu<TenantColumnKey>
                visibleColumns={visibleColumns}
                onToggle={toggleColumn}
                columns={[
                  { key: 'plan', label: t('tenants.list.colPlanSeats') },
                  { key: 'validity', label: t('tenants.list.colValidity') },
                  { key: 'contact', label: t('tenants.list.colContact') },
                  { key: 'created_at', label: t('tenants.list.colCreatedAt') },
                ]}
              />
            </div>

            {tenantsQuery.isError && (
              <div className='space-y-2'>
                <ErrorBox
                  message={getGovernanceErrorMessage(tenantsQuery.error, t)}
                />
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => void tenantsQuery.refetch()}
                >
                  <RefreshCw className='me-1 size-3.5' aria-hidden='true' />
                  {t('common.retry')}
                </Button>
              </div>
            )}

            <div className='overflow-x-auto rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableTableHead
                      label={t('tenants.list.colTenant')}
                      sortKey='name'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <SortableTableHead
                      label={t('tenants.list.colStatus')}
                      sortKey='status'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    {visibleColumns.has('plan') && (
                      <SortableTableHead
                        label={t('tenants.list.colPlanSeats')}
                        sortKey='seats'
                        sorting={sorting}
                        onSortingChange={setSorting}
                      />
                    )}
                    {visibleColumns.has('validity') && (
                      <TableHead>{t('tenants.list.colValidity')}</TableHead>
                    )}
                    {visibleColumns.has('contact') && (
                      <TableHead>{t('tenants.list.colContact')}</TableHead>
                    )}
                    {visibleColumns.has('created_at') && (
                      <SortableTableHead
                        label={t('tenants.list.colCreatedAt')}
                        sortKey='created_at'
                        sorting={sorting}
                        onSortingChange={setSorting}
                      />
                    )}
                    <TableHead className='text-end'>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tenantsQuery.isLoading ? (
                    <DataTableSkeletonRows
                      columnCount={columnCount}
                      rowCount={6}
                    />
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={columnCount}>
                        {page > 1 && total > 0 ? (
                          <EmptyState
                            title={t('tenants.table.outOfRange')}
                            action={
                              <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                onClick={() => updateSearch({ page: 1 })}
                              >
                                {t('tenants.table.goFirstPage')}
                              </Button>
                            }
                          />
                        ) : (
                          <EmptyState
                            title={
                              hasFilters
                                ? t('tenants.table.emptyFiltered')
                                : t('tenants.table.emptyData')
                            }
                            action={
                              hasFilters ? (
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  onClick={handleResetFilters}
                                >
                                  {t('tenants.table.resetFilters')}
                                </Button>
                              ) : undefined
                            }
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((tenant) => {
                      const expiryIso =
                        tenant.service_expires_at ?? tenant.trial_ends_at
                      const remainingDays = daysUntilIso(expiryIso)
                      const isLocked = Boolean(tenant.is_default)

                      return (
                        <TableRow key={tenant.id}>
                          <TableCell className='min-w-44'>
                            <div className='space-y-0.5'>
                              <div className='flex flex-wrap items-center gap-1.5'>
                                <button
                                  type='button'
                                  onClick={() => setUsageTarget(tenant)}
                                  className='font-medium hover:underline'
                                >
                                  {tenant.name}
                                </button>
                                {tenant.is_default && (
                                  <Badge
                                    variant='secondary'
                                    className='h-5 px-1.5 text-[10px]'
                                  >
                                    {t('common.default')}
                                  </Badge>
                                )}
                              </div>
                              <p className='font-mono text-xs text-muted-foreground'>
                                {tenant.code}
                              </p>
                            </div>
                          </TableCell>

                          <TableCell>
                            <div className='space-y-1'>
                              <LifecycleBadge status={tenant.lifecycle_status} />
                              {tenant.lifecycle_status === 'frozen' &&
                                tenant.frozen_reason && (
                                  <p
                                    className='max-w-44 truncate text-xs text-muted-foreground'
                                    title={tenant.frozen_reason}
                                  >
                                    {tenant.frozen_reason}
                                  </p>
                                )}
                            </div>
                          </TableCell>

                          {visibleColumns.has('plan') && (
                            <TableCell>
                              <div className='space-y-0.5 text-sm'>
                                <p className='font-medium'>
                                  {tenant.plan_name ?? '—'}
                                </p>
                                <p className='text-xs text-muted-foreground tabular-nums'>
                                  {t('tenants.list.seatsCount', {
                                    count: tenant.current_account_count ?? 0,
                                  })}
                                </p>
                              </div>
                            </TableCell>
                          )}

                          {visibleColumns.has('validity') && (
                            <TableCell>
                              <div className='space-y-1 text-xs'>
                                <p className='tabular-nums'>
                                  {formatShortDate(tenant.effective_at)} ~{' '}
                                  {expiryIso
                                    ? formatShortDate(expiryIso)
                                    : t('tenants.common.unlimited')}
                                </p>
                                {remainingDays != null &&
                                  remainingDays >= 0 &&
                                  remainingDays <= 30 && (
                                    <Badge
                                      variant='outline'
                                      className='border-amber-300 bg-amber-50 text-[10px] text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                    >
                                      {t('tenants.list.expiringSoon', {
                                        days: remainingDays,
                                      })}
                                    </Badge>
                                  )}
                              </div>
                            </TableCell>
                          )}

                          {visibleColumns.has('contact') && (
                            <TableCell>
                              <div className='space-y-0.5 text-xs'>
                                <p>{tenant.contact_name || '—'}</p>
                                <p className='text-muted-foreground'>
                                  {tenant.owner_name ||
                                    tenant.contact_mobile ||
                                    '—'}
                                </p>
                              </div>
                            </TableCell>
                          )}

                          {visibleColumns.has('created_at') && (
                            <TableCell className='text-xs text-muted-foreground tabular-nums'>
                              {formatShortDate(tenant.created_at)}
                            </TableCell>
                          )}

                          <TableCell className='text-end'>
                            <div className='inline-flex items-center justify-end gap-1'>
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                onClick={() => setUsageTarget(tenant)}
                              >
                                <Eye className='me-1 size-3.5' aria-hidden='true' />
                                {t('tenants.list.actionUsage')}
                              </Button>

                              {isLocked ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className='inline-flex size-8 items-center justify-center text-muted-foreground'>
                                      <Lock
                                        className='size-3.5'
                                        aria-label={t(
                                          'tenants.list.defaultLockedHint',
                                        )}
                                      />
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {t('tenants.list.defaultLockedHint')}
                                  </TooltipContent>
                                </Tooltip>
                              ) : null}

                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    type='button'
                                    variant='ghost'
                                    size='icon'
                                    className='size-8'
                                    aria-label={t('tenants.table.actions')}
                                  >
                                    <MoreHorizontal
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align='end'>
                                  <DropdownMenuItem
                                    disabled={isLocked}
                                    onClick={() =>
                                      setFormState({
                                        open: true,
                                        mode: 'edit',
                                        tenant,
                                      })
                                    }
                                  >
                                    <Pencil className='size-4' aria-hidden='true' />
                                    {t('tenants.common.edit')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={isLocked}
                                    onClick={() => setLifecycleTarget(tenant)}
                                  >
                                    <ShieldCheck
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.list.actionLifecycle')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={isLocked}
                                    onClick={() =>
                                      syncMenusMutation.mutate(tenant.id)
                                    }
                                  >
                                    <RefreshCw
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.list.actionSyncMenus')}
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem asChild>
                                    <Link
                                      to='/tenants/modules'
                                      search={{
                                        tab: 'tenants',
                                        tenant_id: tenant.id,
                                      }}
                                    >
                                      <Blocks
                                        className='size-4'
                                        aria-hidden='true'
                                      />
                                      {t('tenants.list.actionModules')}
                                    </Link>
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            <TablePager
              page={page}
              pageSize={pageSize}
              total={total}
              disabled={tenantsQuery.isFetching}
              onPageChange={(nextPage) => updateSearch({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateSearch({ page_size: nextSize, page: 1 })
              }
            />
          </div>
        </section>

        <TenantFormDialog
          open={formState.open}
          mode={formState.mode}
          tenant={formState.tenant}
          plans={plans}
          templates={templates}
          onOpenChange={(open) =>
            setFormState((prev) => ({ ...prev, open }))
          }
          onSyncSuggested={(updated) => setSyncPromptTarget(updated)}
        />

        <TenantLifecycleDialog
          open={Boolean(lifecycleTarget)}
          tenant={lifecycleTarget}
          onOpenChange={(open) => {
            if (!open) setLifecycleTarget(null)
          }}
        />

        <TenantUsageDialog
          open={Boolean(usageTarget)}
          tenant={usageTarget}
          onOpenChange={(open) => {
            if (!open) setUsageTarget(null)
          }}
        />

        <SyncMenusPromptDialog
          tenant={syncPromptTarget}
          onClose={() => setSyncPromptTarget(null)}
        />
      </div>
    </SuperuserGuard>
  )
}
