import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  Blocks,
  CheckCircle2,
  FolderTree,
  Loader2,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  MenuPublic,
  TenantMenuSyncResult,
  TenantPlanCreate,
  TenantPlanPublic,
  TenantPlanUpdate,
} from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import {
  DataTableSkeletonRows,
  SortableTableHead,
  sortRows,
  type TableSortState,
} from '@/components/data-table'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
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
import { Textarea } from '@/components/ui/textarea'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  listPlanModules,
  updatePlanModuleEntitlement,
} from '@/modules/platform/api/modules'
import {
  createTenantPlan,
  deleteTenantPlan,
  getTenantPlanMenus,
  listAllMenus,
  listTenantPlans,
  syncTenantPlanMenus,
  updateTenantPlan,
  updateTenantPlanMenus,
} from '@/modules/platform/api/tenants'
import {
  formatBytes,
  getGovernanceErrorMessage,
  invalidateActorAccessCaches,
  mergeTenantPlansSearch,
  type TenantPlansSearchParams,
} from './tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  FacetFilter,
  PageHeader,
  panelClass,
  SuperuserGuard,
  TablePager,
} from './tenant-shared'

interface PlanMenuTreeNode {
  menu: MenuPublic
  children: PlanMenuTreeNode[]
}

function buildPlanMenuTree(menus: MenuPublic[]): PlanMenuTreeNode[] {
  const nonPlatform = menus.filter(
    (m) => !m.permission_code?.startsWith('platform:'),
  )
  const validIds = new Set(nonPlatform.map((m) => m.id))
  const byParent = new Map<string | null, MenuPublic[]>()

  for (const menu of nonPlatform) {
    const parentKey =
      menu.parent_id && validIds.has(menu.parent_id) ? menu.parent_id : null
    const list = byParent.get(parentKey)
    if (list) {
      list.push(menu)
    } else {
      byParent.set(parentKey, [menu])
    }
  }

  const visited = new Set<string>()
  const buildNodes = (parentId: string | null): PlanMenuTreeNode[] => {
    const items = [...(byParent.get(parentId) ?? [])].sort((a, b) => {
      const sortDiff = (a.sort ?? 0) - (b.sort ?? 0)
      if (sortDiff !== 0) return sortDiff
      return a.title.localeCompare(b.title)
    })
    const result: PlanMenuTreeNode[] = []
    for (const item of items) {
      if (visited.has(item.id)) continue
      visited.add(item.id)
      const children = buildNodes(item.id)
      if (item.type === 'directory' && children.length === 0) {
        continue
      }
      result.push({ menu: item, children })
    }
    return result
  }

  return buildNodes(null)
}

function filterPlanMenuTree(
  nodes: PlanMenuTreeNode[],
  keyword: string,
  translate: (text: string) => string = (text) => text,
): PlanMenuTreeNode[] {
  const q = keyword.trim().toLowerCase()
  if (!q) return nodes
  const out: PlanMenuTreeNode[] = []
  for (const node of nodes) {
    const matchesSelf =
      node.menu.title.toLowerCase().includes(q) ||
      translate(node.menu.title).toLowerCase().includes(q) ||
      (node.menu.permission_code ?? '').toLowerCase().includes(q) ||
      (node.menu.route_path ?? '').toLowerCase().includes(q)
    const filteredChildren = filterPlanMenuTree(node.children, keyword, translate)
    if (matchesSelf || filteredChildren.length > 0) {
      out.push({
        menu: node.menu,
        children: matchesSelf ? node.children : filteredChildren,
      })
    }
  }
  return out
}

function collectSubtreeIds(node: PlanMenuTreeNode): string[] {
  const ids = [node.menu.id]
  for (const child of node.children) {
    ids.push(...collectSubtreeIds(child))
  }
  return ids
}

function collectDescendantTargets(node: PlanMenuTreeNode): string[] {
  if (node.children.length === 0) return [node.menu.id]
  const ids: string[] = []
  for (const child of node.children) {
    ids.push(...collectDescendantTargets(child))
  }
  return ids
}

function buildTreeIndex(nodes: PlanMenuTreeNode[]): {
  nodeMap: Map<string, PlanMenuTreeNode>
  parentMap: Map<string, string | null>
  validIds: Set<string>
} {
  const nodeMap = new Map<string, PlanMenuTreeNode>()
  const parentMap = new Map<string, string | null>()
  const validIds = new Set<string>()
  const walk = (list: PlanMenuTreeNode[], parentId: string | null) => {
    for (const node of list) {
      nodeMap.set(node.menu.id, node)
      parentMap.set(node.menu.id, parentId)
      validIds.add(node.menu.id)
      walk(node.children, node.menu.id)
    }
  }
  walk(nodes, null)
  return { nodeMap, parentMap, validIds }
}

export function TenantPlansPage({
  search,
}: {
  search: TenantPlansSearchParams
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
    (next: Partial<TenantPlansSearchParams>) => {
      void navigate({
        to: '/tenants/plans',
        search: (prev) =>
          mergeTenantPlansSearch(prev as TenantPlansSearchParams, next),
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
  const [formState, setFormState] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    plan?: TenantPlanPublic | null
  }>({ open: false, mode: 'create', plan: null })
  const [menusTarget, setMenusTarget] = useState<TenantPlanPublic | null>(null)
  const [modulesTarget, setModulesTarget] = useState<TenantPlanPublic | null>(
    null,
  )
  const [deleteTarget, setDeleteTarget] = useState<TenantPlanPublic | null>(
    null,
  )
  const [syncConfirmPlan, setSyncConfirmPlan] =
    useState<TenantPlanPublic | null>(null)
  const [syncBanner, setSyncBanner] = useState<{
    planName: string
    result: TenantMenuSyncResult
  } | null>(null)

  const plansQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-plans',
      search,
    ),
    queryFn: () =>
      listTenantPlans({
        page: search.page ?? 1,
        page_size: search.page_size ?? 20,
        keyword: search.keyword,
        is_active: search.is_active,
        published: search.published,
        type: search.type,
      }),
    enabled: isSuperuser,
  })

  const syncMenusMutation = useMutation({
    mutationFn: async (plan: TenantPlanPublic) => ({
      plan,
      result: await syncTenantPlanMenus(plan.id),
    }),
    onSuccess: async ({ plan, result }) => {
      setSyncBanner({ planName: plan.name, result })
      setSyncConfirmPlan(null)
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, currentTenantId, null, 'menus-me'),
      })
      toast.success(
        t('tenants.plans.syncBanner', {
          name: plan.name,
          success: result.success_count ?? 0,
          skipped: result.skipped_count ?? 0,
          failed: result.failed_count ?? 0,
        }),
      )
    },
    onError: (err) => toast.error(getGovernanceErrorMessage(err, t)),
  })

  const deletePlanMutation = useMutation({
    mutationFn: (planId: string) => deleteTenantPlan(planId),
    onSuccess: async () => {
      const deletedName = deleteTarget?.name ?? ''
      setDeleteTarget(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(actorId, 'global', null, 'platform-plans'),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-plans-simple',
          ),
        }),
      ])
      toast.success(t('tenants.plans.deletedToast', { name: deletedName }))
    },
    onError: (err) => toast.error(getGovernanceErrorMessage(err, t)),
  })

  const total = plansQuery.data?.total ?? 0
  const rows = useMemo(
    () =>
      sortRows(plansQuery.data?.items ?? [], sorting, (row, key) => {
        if (key === 'name') return row.name
        if (key === 'order_num') return row.order_num ?? 0
        if (key === 'price') return row.price ?? 0
        return ''
      }),
    [plansQuery.data?.items, sorting],
  )

  const hasFilters = Boolean(
    search.keyword ||
      search.is_active !== undefined ||
      search.published !== undefined ||
      search.type !== undefined,
  )

  return (
    <SuperuserGuard>
      <div className='space-y-6'>
        <PageHeader
          title={t('tenants.plans.title')}
          description={t('tenants.plans.desc')}
          actions={
            <Button
              type='button'
              onClick={() =>
                setFormState({ open: true, mode: 'create', plan: null })
              }
            >
              <Plus className='size-4' aria-hidden='true' />
              {t('tenants.plans.createButton')}
            </Button>
          }
        />

        {syncBanner && (
          <Alert>
            <CheckCircle2 className='size-4 text-emerald-600' aria-hidden='true' />
            <AlertDescription className='flex items-center justify-between gap-3'>
              <span>
                {t('tenants.plans.syncBanner', {
                  name: syncBanner.planName,
                  success: syncBanner.result.success_count ?? 0,
                  skipped: syncBanner.result.skipped_count ?? 0,
                  failed: syncBanner.result.failed_count ?? 0,
                })}
              </span>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='size-6'
                onClick={() => setSyncBanner(null)}
                aria-label={t('common.close')}
              >
                <X className='size-3.5' />
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <section className={cn(panelClass, 'p-4 sm:p-5')}>
          <div className='space-y-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <div className='relative w-full sm:w-64'>
                <Search
                  className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground'
                  aria-hidden='true'
                />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t('tenants.plans.searchPlaceholder')}
                  aria-label={t('tenants.plans.searchPlaceholder')}
                  className='h-8 pl-8'
                />
              </div>

              <FacetFilter
                title={t('tenants.plans.filterActive')}
                value={
                  search.is_active === undefined ? '' : String(search.is_active)
                }
                options={[
                  { value: 'true', label: t('tenants.common.enabled') },
                  { value: 'false', label: t('tenants.common.disabled') },
                ]}
                onChange={(val) =>
                  updateSearch({
                    is_active:
                      val === '' ? undefined : val === 'true',
                    page: 1,
                  })
                }
              />

              <FacetFilter
                title={t('tenants.plans.filterPublished')}
                value={
                  search.published === undefined ? '' : String(search.published)
                }
                options={[
                  { value: '1', label: t('tenants.plans.published') },
                  { value: '0', label: t('tenants.plans.draft') },
                ]}
                onChange={(val) =>
                  updateSearch({
                    published:
                      val === '' ? undefined : (Number(val) as 0 | 1),
                    page: 1,
                  })
                }
              />

              <FacetFilter
                title={t('tenants.plans.filterType')}
                value={search.type === undefined ? '' : String(search.type)}
                options={[
                  { value: '0', label: t('tenants.plans.standard') },
                  { value: '1', label: t('tenants.plans.custom') },
                ]}
                onChange={(val) =>
                  updateSearch({
                    type: val === '' ? undefined : (Number(val) as 0 | 1),
                    page: 1,
                  })
                }
              />

              {hasFilters && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-8 px-2 text-xs'
                  onClick={() => {
                    setSearchInput('')
                    updateSearch({
                      keyword: undefined,
                      is_active: undefined,
                      published: undefined,
                      type: undefined,
                      page: 1,
                    })
                  }}
                >
                  <X className='size-3.5' aria-hidden='true' />
                  {t('tenants.table.resetFilters')}
                </Button>
              )}
            </div>

            {plansQuery.isError && (
              <ErrorBox
                message={getGovernanceErrorMessage(plansQuery.error, t)}
              />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableTableHead
                      label={t('tenants.plans.colPlan')}
                      sortKey='name'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('tenants.plans.colQuotas')}</TableHead>
                    <TableHead>{t('tenants.plans.colMenusModules')}</TableHead>
                    <SortableTableHead
                      label={t('tenants.plans.colPriceOrder')}
                      sortKey='order_num'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('tenants.list.colStatus')}</TableHead>
                    <TableHead className='text-end'>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {plansQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={6} rowCount={5} />
                  ) : total > 0 && rows.length === 0 && page > 1 ? (
                    <TableRow>
                      <TableCell colSpan={6} className='p-6'>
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
                      </TableCell>
                    </TableRow>
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className='p-6'>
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
                                onClick={() => {
                                  setSearchInput('')
                                  updateSearch({
                                    keyword: undefined,
                                    is_active: undefined,
                                    published: undefined,
                                    type: undefined,
                                    page: 1,
                                  })
                                }}
                              >
                                {t('tenants.table.resetFilters')}
                              </Button>
                            ) : undefined
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((plan) => {
                      const isLocked = Boolean(plan.is_default)
                      const modulesList = plan.enabled_modules ?? []
                      return (
                        <TableRow key={plan.id}>
                          <TableCell className='min-w-48'>
                            <div className='space-y-1'>
                              <div className='flex flex-wrap items-center gap-1.5'>
                                <span className='font-medium'>{plan.name}</span>
                                {plan.is_default && (
                                  <Badge
                                    variant='secondary'
                                    className='h-5 px-1.5 text-[10px]'
                                  >
                                    {t('common.default')}
                                  </Badge>
                                )}
                                <Badge
                                  variant={
                                    plan.published === 1
                                      ? 'outline'
                                      : 'secondary'
                                  }
                                  className='h-5 px-1.5 text-[10px]'
                                >
                                  {plan.published === 1
                                    ? t('tenants.plans.published')
                                    : t('tenants.plans.draft')}
                                </Badge>
                                <Badge
                                  variant='outline'
                                  className='h-5 px-1.5 text-[10px] font-normal'
                                >
                                  {plan.type === 1
                                    ? t('tenants.plans.custom')
                                    : t('tenants.plans.standard')}
                                </Badge>
                              </div>
                              <p className='font-mono text-xs text-muted-foreground'>
                                {plan.code}
                              </p>
                            </div>
                          </TableCell>

                          <TableCell className='text-xs'>
                            <div className='space-y-0.5 tabular-nums'>
                              <p>
                                {t('tenants.usage.members')}:{' '}
                                <span className='font-medium'>
                                  {plan.max_members ??
                                    t('tenants.common.unlimited')}
                                </span>
                              </p>
                              <p>
                                {t('tenants.usage.files')}:{' '}
                                <span className='font-medium'>
                                  {plan.max_file_assets ??
                                    t('tenants.common.unlimited')}
                                </span>
                              </p>
                              <p>
                                {t('tenants.usage.storage')}:{' '}
                                <span className='font-medium'>
                                  {plan.max_storage_bytes != null
                                    ? formatBytes(plan.max_storage_bytes)
                                    : t('tenants.common.unlimited')}
                                </span>
                              </p>
                            </div>
                          </TableCell>

                          <TableCell className='min-w-44'>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <Badge variant='secondary' className='text-xs'>
                                {t('tenants.plans.menusCount', {
                                  count: plan.menu_count ?? 0,
                                })}
                              </Badge>
                              {(modulesList.length > 0
                                ? modulesList
                                : ['platform']
                              ).map((mod) => (
                                <Badge
                                  key={mod}
                                  variant='outline'
                                  className='font-mono text-[11px]'
                                >
                                  {mod}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>

                          <TableCell className='text-xs tabular-nums'>
                            <p className='font-medium'>
                              ¥{Number(plan.price ?? 0).toLocaleString()}
                            </p>
                            <p className='text-muted-foreground'>
                              #{plan.order_num ?? 0}
                            </p>
                          </TableCell>

                          <TableCell>
                            <Badge
                              variant={
                                plan.is_active !== false
                                  ? 'outline'
                                  : 'secondary'
                              }
                              className={cn(
                                plan.is_active !== false
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                  : '',
                              )}
                            >
                              {plan.is_active !== false
                                ? t('tenants.common.enabled')
                                : t('tenants.common.disabled')}
                            </Badge>
                          </TableCell>

                          <TableCell className='text-end'>
                            <div className='inline-flex items-center justify-end gap-1'>
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                onClick={() => setMenusTarget(plan)}
                              >
                                <FolderTree
                                  className='me-1 size-3.5'
                                  aria-hidden='true'
                                />
                                {isLocked
                                  ? t('tenants.plans.actionViewMenus')
                                  : t('tenants.plans.actionMenus')}
                              </Button>

                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                onClick={() => setModulesTarget(plan)}
                              >
                                <Blocks
                                  className='me-1 size-3.5'
                                  aria-hidden='true'
                                />
                                {t('tenants.plans.actionModules')}
                              </Button>

                              {isLocked && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className='inline-flex size-8 items-center justify-center text-muted-foreground'>
                                      <Lock
                                        className='size-3.5'
                                        aria-label={t(
                                          'tenants.plans.defaultLockedHint',
                                        )}
                                      />
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent className='max-w-xs'>
                                    {t('tenants.plans.defaultLockedHint')}
                                  </TooltipContent>
                                </Tooltip>
                              )}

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
                                        plan,
                                      })
                                    }
                                  >
                                    <Pencil
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.common.edit')}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={syncMenusMutation.isPending}
                                    onClick={() => syncMenusMutation.mutate(plan)}
                                  >
                                    <RefreshCw
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.plans.actionSync')}
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    disabled={isLocked}
                                    className='text-destructive focus:text-destructive'
                                    onClick={() => setDeleteTarget(plan)}
                                  >
                                    <Trash2
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.common.delete')}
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
              disabled={plansQuery.isFetching}
              onPageChange={(nextPage) => updateSearch({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateSearch({ page_size: nextSize, page: 1 })
              }
            />
          </div>
        </section>

        <PlanFormDialog
          open={formState.open}
          mode={formState.mode}
          plan={formState.plan}
          onOpenChange={(open) =>
            setFormState((prev) => ({ ...prev, open }))
          }
        />

        <PlanMenusDialog
          plan={menusTarget}
          onClose={() => setMenusTarget(null)}
          onSaved={(savedPlan) => {
            setMenusTarget(null)
            setSyncConfirmPlan(savedPlan)
          }}
        />

        <PlanModulesDialog
          plan={modulesTarget}
          onClose={() => setModulesTarget(null)}
        />

        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('tenants.plans.deleteConfirmTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('tenants.plans.deleteConfirmDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
                disabled={deletePlanMutation.isPending}
                onClick={() => {
                  if (deleteTarget) {
                    deletePlanMutation.mutate(deleteTarget.id)
                  }
                }}
              >
                {deletePlanMutation.isPending
                  ? t('tenants.common.deleting')
                  : t('tenants.common.delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog
          open={Boolean(syncConfirmPlan)}
          onOpenChange={(open) => {
            if (!open) setSyncConfirmPlan(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('tenants.plans.actionSync')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('tenants.plans.menusSavedSyncHint')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.close')}</AlertDialogCancel>
              <AlertDialogAction
                disabled={syncMenusMutation.isPending}
                onClick={() => {
                  if (syncConfirmPlan) {
                    syncMenusMutation.mutate(syncConfirmPlan)
                  }
                }}
              >
                {t('tenants.plans.syncNow')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </SuperuserGuard>
  )
}

function PlanFormDialog({
  open,
  mode,
  plan,
  onOpenChange,
}: {
  open: boolean
  mode: 'create' | 'edit'
  plan?: TenantPlanPublic | null
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create'
              ? t('tenants.plans.createTitle')
              : t('tenants.plans.editTitle')}
          </DialogTitle>
          <DialogDescription>{t('tenants.plans.formDesc')}</DialogDescription>
        </DialogHeader>
        {open && (
          <PlanFormBody
            key={`${mode}-${plan?.id ?? 'new'}`}
            mode={mode}
            plan={plan}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PlanFormBody({
  mode,
  plan,
  onClose,
}: {
  mode: 'create' | 'edit'
  plan?: TenantPlanPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)

  const [code, setCode] = useState(mode === 'edit' ? (plan?.code ?? '') : '')
  const [name, setName] = useState(mode === 'edit' ? (plan?.name ?? '') : '')
  const [description, setDescription] = useState(
    mode === 'edit' ? (plan?.description ?? '') : '',
  )
  const [maxMembers, setMaxMembers] = useState(
    mode === 'edit' && plan?.max_members != null
      ? String(plan.max_members)
      : '',
  )
  const [maxFiles, setMaxFiles] = useState(
    mode === 'edit' && plan?.max_file_assets != null
      ? String(plan.max_file_assets)
      : '',
  )
  const [maxStorageMb, setMaxStorageMb] = useState(
    mode === 'edit' && plan?.max_storage_bytes != null
      ? String(Math.round(plan.max_storage_bytes / (1024 * 1024)))
      : '',
  )
  const [price, setPrice] = useState(
    mode === 'edit' && plan?.price != null ? String(plan.price) : '0',
  )
  const [orderNum, setOrderNum] = useState(
    mode === 'edit' && plan?.order_num != null ? String(plan.order_num) : '0',
  )
  const [type, setType] = useState<'0' | '1'>(
    mode === 'edit' && plan?.type === 1 ? '1' : '0',
  )
  const [published, setPublished] = useState<'0' | '1'>(
    mode === 'edit' && plan?.published === 0 ? '0' : '1',
  )
  const [isActive, setIsActive] = useState(
    mode === 'edit' ? plan?.is_active !== false : true,
  )
  const [isDefault, setIsDefault] = useState(
    mode === 'edit' ? Boolean(plan?.is_default) : false,
  )
  const [remark, setRemark] = useState(
    mode === 'edit' ? (plan?.remark ?? '') : '',
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: async () => {
      const trimmedCode = code.trim()
      const trimmedName = name.trim()
      const parseNullableInt = (raw: string): number | null => {
        const s = raw.trim()
        if (!s) return null
        const n = Number(s)
        return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
      }
      const storageMbRaw = maxStorageMb.trim()
      const storageBytes =
        storageMbRaw === ''
          ? null
          : Math.round(Math.max(0, Number(storageMbRaw)) * 1024 * 1024)

      if (mode === 'create') {
        const payload: TenantPlanCreate = {
          code: trimmedCode,
          name: trimmedName,
          description: description.trim() || null,
          max_members: parseNullableInt(maxMembers),
          max_file_assets: parseNullableInt(maxFiles),
          max_storage_bytes: Number.isNaN(storageBytes) ? null : storageBytes,
          price: Number(price) || 0,
          order_num: Number(orderNum) || 0,
          type: Number(type),
          published: Number(published),
          is_active: isActive,
          is_default: isDefault,
          remark: remark.trim() || null,
        }
        return createTenantPlan(payload)
      }
      const payload: TenantPlanUpdate = {
        code: trimmedCode,
        name: trimmedName,
        description: description.trim() || null,
        max_members: parseNullableInt(maxMembers),
        max_file_assets: parseNullableInt(maxFiles),
        max_storage_bytes: Number.isNaN(storageBytes) ? null : storageBytes,
        price: Number(price) || 0,
        order_num: Number(orderNum) || 0,
        type: Number(type),
        published: Number(published),
        is_active: isActive,
        is_default: isDefault,
        remark: remark.trim() || null,
      }
      return updateTenantPlan(plan!.id, payload)
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(actorId, 'global', null, 'platform-plans'),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-plans-simple',
          ),
        }),
      ])
      toast.success(
        mode === 'create'
          ? t('tenants.plans.createdToast', { name: saved.name })
          : t('tenants.plans.updatedToast', { name: saved.name }),
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getGovernanceErrorMessage(err, t)),
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setErrorMsg(null)
        saveMutation.mutate()
      }}
      className='space-y-4'
    >
      {errorMsg && <ErrorBox message={errorMsg} />}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='plan-code'>{t('tenants.plans.colPlan')} Code *</Label>
          <Input
            id='plan-code'
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder='pro-2026'
            className='font-mono'
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='plan-name'>{t('tenants.plans.colPlan')} Name *</Label>
          <Input
            id='plan-name'
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder='Pro Plan'
          />
        </div>
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='plan-desc'>{t('tenants.form.description')}</Label>
        <Textarea
          id='plan-desc'
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className='rounded-lg border p-3'>
        <p className='mb-3 text-xs font-medium text-muted-foreground'>
          {t('tenants.plans.quotasGroup')}
        </p>
        <div className='grid gap-3 sm:grid-cols-3'>
          <div className='space-y-1.5'>
            <Label htmlFor='plan-max-members' className='text-xs'>
              {t('tenants.plans.maxMembers')}
            </Label>
            <Input
              id='plan-max-members'
              type='number'
              min={0}
              value={maxMembers}
              onChange={(e) => setMaxMembers(e.target.value)}
              placeholder={t('tenants.common.unlimited')}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='plan-max-files' className='text-xs'>
              {t('tenants.plans.maxFiles')}
            </Label>
            <Input
              id='plan-max-files'
              type='number'
              min={0}
              value={maxFiles}
              onChange={(e) => setMaxFiles(e.target.value)}
              placeholder={t('tenants.common.unlimited')}
            />
          </div>
          <div className='space-y-1.5'>
            <Label htmlFor='plan-max-storage' className='text-xs'>
              {t('tenants.plans.maxStorageMb')}
            </Label>
            <Input
              id='plan-max-storage'
              type='number'
              min={0}
              value={maxStorageMb}
              onChange={(e) => setMaxStorageMb(e.target.value)}
              placeholder={t('tenants.common.unlimited')}
            />
          </div>
        </div>
      </div>

      <div className='grid gap-4 sm:grid-cols-4'>
        <div className='space-y-1.5'>
          <Label htmlFor='plan-price'>{t('tenants.plans.price')}</Label>
          <Input
            id='plan-price'
            type='number'
            min={0}
            step='0.01'
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='plan-order'>{t('tenants.plans.orderNum')}</Label>
          <Input
            id='plan-order'
            type='number'
            value={orderNum}
            onChange={(e) => setOrderNum(e.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label>{t('tenants.plans.filterType')}</Label>
          <Select
            value={type}
            onValueChange={(v) => setType(v as '0' | '1')}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='0'>{t('tenants.plans.standard')}</SelectItem>
              <SelectItem value='1'>{t('tenants.plans.custom')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1.5'>
          <Label>{t('tenants.plans.filterPublished')}</Label>
          <Select
            value={published}
            onValueChange={(v) => setPublished(v as '0' | '1')}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='1'>{t('tenants.plans.published')}</SelectItem>
              <SelectItem value='0'>{t('tenants.plans.draft')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
          <Label htmlFor='plan-active' className='text-sm font-normal'>
            {t('tenants.plans.isActive')}
          </Label>
          <Switch
            id='plan-active'
            checked={isActive}
            onCheckedChange={setIsActive}
          />
        </div>
        <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
          <Label htmlFor='plan-default' className='text-sm font-normal'>
            {t('tenants.plans.isDefault')}
          </Label>
          <Switch
            id='plan-default'
            checked={isDefault}
            onCheckedChange={setIsDefault}
          />
        </div>
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='plan-remark'>{t('tenants.plans.remark')}</Label>
        <Input
          id='plan-remark'
          value={remark}
          onChange={(e) => setRemark(e.target.value)}
        />
      </div>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type='submit' disabled={saveMutation.isPending}>
          {saveMutation.isPending && (
            <Loader2 className='me-1.5 size-4 animate-spin' aria-hidden='true' />
          )}
          {t('common.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

function PlanMenusDialog({
  plan,
  onClose,
  onSaved,
}: {
  plan: TenantPlanPublic | null
  onClose: () => void
  onSaved: (plan: TenantPlanPublic) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog
      open={Boolean(plan)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className='max-h-[90vh] sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{t('tenants.plans.menusTitle')}</DialogTitle>
          <DialogDescription>
            {t('tenants.plans.menusDesc', { name: plan?.name ?? '' })}
          </DialogDescription>
        </DialogHeader>
        {plan && (
          <PlanMenusBody
            key={plan.id}
            plan={plan}
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PlanMenusBody({
  plan,
  onClose,
  onSaved,
}: {
  plan: TenantPlanPublic
  onClose: () => void
  onSaved: (plan: TenantPlanPublic) => void
}) {
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const isReadOnly = Boolean(plan.is_default)

  const [filterText, setFilterText] = useState('')
  const [draftIds, setDraftIds] = useState<string[] | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const allMenusQuery = useQuery({
    queryKey: synapseQueryKey(actorId, 'global', null, 'platform-all-menus'),
    queryFn: listAllMenus,
    staleTime: 60_000,
  })

  const planMenusQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-plan-menus',
      plan.id,
    ),
    queryFn: () => getTenantPlanMenus(plan.id),
  })

  const tree = useMemo(
    () => buildPlanMenuTree(allMenusQuery.data?.items ?? []),
    [allMenusQuery.data],
  )
  const { nodeMap, parentMap, validIds } = useMemo(
    () => buildTreeIndex(tree),
    [tree],
  )
  const filteredTree = useMemo(
    () => filterPlanMenuTree(tree, filterText, t),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t only changes with locale
    [tree, filterText, locale],
  )

  const selectedSet = useMemo(() => {
    const source = draftIds ?? planMenusQuery.data ?? []
    return new Set(source.filter((id) => validIds.has(id)))
  }, [draftIds, planMenusQuery.data, validIds])

  const toggleNode = (node: PlanMenuTreeNode, nextChecked: boolean) => {
    if (isReadOnly) return
    const next = new Set(selectedSet)
    const subtreeIds = collectSubtreeIds(node)

    if (nextChecked) {
      for (const id of subtreeIds) next.add(id)
      let pId = parentMap.get(node.menu.id) ?? null
      while (pId) {
        next.add(pId)
        pId = parentMap.get(pId) ?? null
      }
    } else {
      for (const id of subtreeIds) next.delete(id)
      let pId = parentMap.get(node.menu.id) ?? null
      while (pId) {
        const parentNode = nodeMap.get(pId)
        if (parentNode && parentNode.menu.type === 'directory') {
          const hasCheckedChild = parentNode.children.some((ch) =>
            next.has(ch.menu.id),
          )
          if (!hasCheckedChild) {
            next.delete(pId)
          }
        }
        pId = parentMap.get(pId) ?? null
      }
    }
    setDraftIds(Array.from(next))
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      updateTenantPlanMenus(plan.id, {
        menu_ids: Array.from(selectedSet),
      }),
    onSuccess: async (savedIds) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(actorId, 'global', null, 'platform-plans'),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-plan-menus',
            plan.id,
          ),
        }),
      ])
      toast.success(
        t('tenants.plans.menusSavedToast', { count: savedIds.length }),
      )
      onSaved(plan)
    },
    onError: (err) => setErrorMsg(getGovernanceErrorMessage(err, t)),
  })

  const renderTreeNodes = (nodes: PlanMenuTreeNode[], depth: number) =>
    nodes.map((node) => {
      const targets = collectDescendantTargets(node)
      const checkedCount = targets.filter((id) => selectedSet.has(id)).length
      const checkState: boolean | 'indeterminate' =
        checkedCount === targets.length && targets.length > 0
          ? true
          : checkedCount > 0
            ? 'indeterminate'
            : false

      return (
        <div key={node.menu.id}>
          <div
            className='flex items-center justify-between gap-2 rounded-md py-1.5 pr-2 hover:bg-muted/50'
            style={{ paddingInlineStart: `${depth * 20 + 8}px` }}
          >
            <div className='flex min-w-0 items-center gap-2'>
              <Checkbox
                id={`plan-menu-${node.menu.id}`}
                checked={checkState}
                disabled={isReadOnly}
                className='data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary/25'
                onCheckedChange={(checked) =>
                  toggleNode(node, checked === true)
                }
              />
              <Label
                htmlFor={`plan-menu-${node.menu.id}`}
                className='cursor-pointer truncate text-sm font-normal'
              >
                {t(node.menu.title)}
              </Label>
            </div>
            <div className='flex shrink-0 items-center gap-1.5'>
              {node.menu.type && (
                <Badge variant='outline' className='h-5 text-[10px] font-normal'>
                  {node.menu.type}
                </Badge>
              )}
              {node.menu.permission_code && (
                <span className='hidden font-mono text-[11px] text-muted-foreground sm:inline'>
                  {node.menu.permission_code}
                </span>
              )}
            </div>
          </div>
          {node.children.length > 0 && renderTreeNodes(node.children, depth + 1)}
        </div>
      )
    })

  const loading = allMenusQuery.isLoading || planMenusQuery.isLoading
  const queryError = allMenusQuery.error ?? planMenusQuery.error

  return (
    <div className='space-y-4'>
      {isReadOnly && (
        <Alert>
          <Lock className='size-4' aria-hidden='true' />
          <AlertDescription>
            {t('tenants.plans.menusReadOnlyHint')}
          </AlertDescription>
        </Alert>
      )}
      {errorMsg && <ErrorBox message={errorMsg} />}
      {queryError && (
        <ErrorBox message={getGovernanceErrorMessage(queryError, t)} />
      )}

      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='relative flex-1 sm:max-w-xs'>
          <Search
            className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground'
            aria-hidden='true'
          />
          <Input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={t('tenants.plans.filterMenusPlaceholder')}
            className='h-8 pl-8'
          />
        </div>
        <Badge variant='secondary'>
          {t('tenants.plans.selectedMenusCount', { count: selectedSet.size })}
        </Badge>
      </div>

      <ScrollArea className='h-80 rounded-lg border p-2'>
        {loading ? (
          <div className='flex h-64 items-center justify-center text-sm text-muted-foreground'>
            <Loader2 className='me-2 size-4 animate-spin' aria-hidden='true' />
            {t('common.loading')}
          </div>
        ) : filteredTree.length === 0 ? (
          <div className='flex h-64 items-center justify-center text-sm text-muted-foreground'>
            {t('tenants.plans.noMenusMatch')}
          </div>
        ) : (
          <div className='space-y-0.5'>{renderTreeNodes(filteredTree, 0)}</div>
        )}
      </ScrollArea>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.close')}
        </Button>
        {!isReadOnly && (
          <Button
            type='button'
            disabled={loading || saveMutation.isPending}
            onClick={() => {
              setErrorMsg(null)
              saveMutation.mutate()
            }}
          >
            {saveMutation.isPending && (
              <Loader2 className='me-1.5 size-4 animate-spin' aria-hidden='true' />
            )}
            {t('common.save')}
          </Button>
        )}
      </DialogFooter>
    </div>
  )
}

function PlanModulesDialog({
  plan,
  onClose,
}: {
  plan: TenantPlanPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const planModulesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-plan-modules',
      plan?.id ?? '',
    ),
    queryFn: () => listPlanModules(plan!.id),
    enabled: Boolean(plan),
  })

  const toggleMutation = useMutation({
    mutationFn: ({
      moduleCode,
      isEnabled,
    }: {
      moduleCode: string
      isEnabled: boolean
    }) =>
      updatePlanModuleEntitlement(plan!.id, moduleCode, {
        is_enabled: isEnabled,
      }),
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-plan-modules',
            plan?.id ?? '',
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(actorId, 'global', null, 'platform-plans'),
        }),
        invalidateActorAccessCaches(queryClient, actorId, currentTenantId),
      ])
      toast.success(
        t('tenants.plans.moduleToggledToast', { code: res.module_code }),
      )
    },
    onError: (err) => setErrorMsg(getGovernanceErrorMessage(err, t)),
  })

  const modules = planModulesQuery.data ?? []

  return (
    <Dialog
      open={Boolean(plan)}
      onOpenChange={(open) => {
        if (!open) {
          setErrorMsg(null)
          onClose()
        }
      }}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('tenants.plans.modulesTitle')}</DialogTitle>
          <DialogDescription>
            {t('tenants.plans.modulesDesc', { name: plan?.name ?? '' })}
          </DialogDescription>
        </DialogHeader>

        {errorMsg && <ErrorBox message={errorMsg} />}
        {planModulesQuery.isError && (
          <ErrorBox
            message={getGovernanceErrorMessage(planModulesQuery.error, t)}
          />
        )}

        <div className='space-y-3'>
          {planModulesQuery.isLoading ? (
            <div className='flex h-32 items-center justify-center text-sm text-muted-foreground'>
              <Loader2 className='me-2 size-4 animate-spin' aria-hidden='true' />
              {t('common.loading')}
            </div>
          ) : modules.length === 0 ? (
            <EmptyState title={t('tenants.plans.noModules')} />
          ) : (
            modules.map((mod) => {
              const locked =
                Boolean(mod.is_locked) || mod.module_code === 'platform'
              return (
                <div
                  key={mod.module_code}
                  className='flex items-center justify-between rounded-lg border px-4 py-3'
                >
                  <div className='flex items-center gap-2'>
                    <span className='font-mono text-sm font-medium'>
                      {mod.module_code}
                    </span>
                    {locked && (
                      <Badge variant='secondary' className='gap-1 text-xs'>
                        <Lock className='size-3' aria-hidden='true' />
                        {t('tenants.plans.coreLocked')}
                      </Badge>
                    )}
                  </div>
                  <Switch
                    checked={locked ? true : mod.is_enabled}
                    disabled={locked || toggleMutation.isPending}
                    aria-label={mod.module_code}
                    onCheckedChange={(checked) => {
                      setErrorMsg(null)
                      toggleMutation.mutate({
                        moduleCode: mod.module_code,
                        isEnabled: checked,
                      })
                    }}
                  />
                </div>
              )
            })
          )}
        </div>

        <DialogFooter>
          <Button type='button' variant='outline' onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
