import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  FolderTree,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  DataScope,
  DepartmentPublic,
  RoleCreate,
  RolePublic,
  RoleUpdate,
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
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
  listActionCellClass,
  listActionHeaderClass,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  createRole,
  deleteRole,
  getRoleMenus,
  listAllDepartments,
  listRoles,
  updateRole,
  updateRoleMenus,
} from '@/modules/platform/api/rbac'
import { listAllMenus } from '@/modules/platform/api/tenants'
import {
  EmptyState,
  ErrorBox,
  PageHeader,
  panelClass,
  TablePager,
} from '@/modules/platform/tenants/tenant-shared'
import {
  buildDepartmentTree,
  buildRoleMenuIndex,
  buildRoleMenuTree,
  collectRoleMenuLeafTargets,
  collectRoleMenuSubtreeIds,
  computeRoleMenuPayloadIds,
  filterRoleMenuTree,
  flattenDepartmentOptions,
  getRbacErrorMessage,
  invalidateRbacCaches,
  mergeRolesSearch,
  type RoleMenuTreeNode,
  type RolesSearchParams,
} from './rbac-helpers'
import { PermissionGuard } from './rbac-shared'
import { useHasPermission } from './use-has-permission'

const DATA_SCOPE_VALUES: readonly DataScope[] = [
  'all',
  'department',
  'department_and_children',
  'self',
  'custom',
]

export function RolesPage({ search }: { search: RolesSearchParams }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:role:list')
  const canCreate = useHasPermission('system:role:create')
  const canUpdate = useHasPermission('system:role:update')
  const canDelete = useHasPermission('system:role:delete')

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
    (next: Partial<RolesSearchParams>) => {
      void navigate({
        to: '/system/roles',
        search: (prev) => mergeRolesSearch(prev as RolesSearchParams, next),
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
    role?: RolePublic | null
  }>({ open: false, mode: 'create', role: null })
  const [menusTarget, setMenusTarget] = useState<RolePublic | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RolePublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const rolesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'platform-roles',
      search,
    ),
    queryFn: () =>
      listRoles({
        page: search.page ?? 1,
        page_size: search.page_size ?? 20,
        keyword: search.keyword,
      }),
    enabled: canList,
    placeholderData: (prev) => prev,
  })

  const departmentsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'platform-departments',
    ),
    queryFn: listAllDepartments,
    enabled: canList && (canCreate || canUpdate),
    staleTime: 60_000,
    retry: false,
  })

  const deleteMutation = useMutation({
    mutationFn: (roleId: string) => deleteRole(roleId),
    onSuccess: async () => {
      const deletedName = deleteTarget?.name ?? ''
      setDeleteTarget(null)
      setDeleteError(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-roles',
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'rbac-all-roles',
          ),
        }),
        invalidateRbacCaches(queryClient, actorId, currentTenantId, {
          invalidateNav: true,
        }),
      ])
      toast.success(t('rbac.roles.deletedToast', { name: deletedName }))
    },
    onError: (err) => setDeleteError(getRbacErrorMessage(err, t)),
  })

  const total = rolesQuery.data?.total ?? 0
  const rows = useMemo(
    () =>
      sortRows(rolesQuery.data?.items ?? [], sorting, (row, key) => {
        if (key === 'name') return row.name
        if (key === 'sort') return row.sort ?? 0
        return ''
      }),
    [rolesQuery.data?.items, sorting],
  )

  const hasFilters = Boolean(search.keyword)

  return (
    <PermissionGuard permission='system:role:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('rbac.roles.title')}
          description={t('rbac.roles.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() =>
                  setFormState({ open: true, mode: 'create', role: null })
                }
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('rbac.roles.createButton')}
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
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t('rbac.roles.searchPlaceholder')}
                  aria-label={t('rbac.roles.searchPlaceholder')}
                  className='h-8 pl-8'
                />
              </div>

              {hasFilters && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-8 px-2 text-xs'
                  onClick={() => {
                    setSearchInput('')
                    updateSearch({ keyword: undefined, page: 1 })
                  }}
                >
                  <X className='size-3.5' aria-hidden='true' />
                  {t('tenants.table.resetFilters')}
                </Button>
              )}
            </div>

            {rolesQuery.isError && (
              <ErrorBox message={getRbacErrorMessage(rolesQuery.error, t)} />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableTableHead
                      label={t('rbac.roles.colRole')}
                      sortKey='name'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('rbac.roles.colDataScope')}</TableHead>
                    <SortableTableHead
                      label={t('rbac.roles.colSort')}
                      sortKey='sort'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('rbac.users.colStatus')}</TableHead>
                    <TableHead className={listActionHeaderClass}>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rolesQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={5} rowCount={5} />
                  ) : total > 0 && rows.length === 0 && page > 1 ? (
                    <TableRow>
                      <TableCell colSpan={5} className='p-6'>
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
                      <TableCell colSpan={5} className='p-6'>
                        <EmptyState
                          title={
                            hasFilters
                              ? t('tenants.table.emptyFiltered')
                              : t('tenants.table.emptyData')
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((role) => {
                      const isSystem = Boolean(role.is_system)
                      const scopeValue = role.data_scope ?? 'self'

                      return (
                        <TableRow key={role.id} className='group/row'>
                          <TableCell className='min-w-48'>
                            <div className='space-y-0.5'>
                              <div className='flex flex-wrap items-center gap-1.5'>
                                <span className='font-medium'>{role.name}</span>
                                {isSystem && (
                                  <Badge
                                    variant='secondary'
                                    className='h-5 px-1.5 text-[10px]'
                                  >
                                    {t('rbac.roles.systemBadge')}
                                  </Badge>
                                )}
                              </div>
                              <p className='font-mono text-xs text-muted-foreground'>
                                {role.code}
                              </p>
                              {role.description && (
                                <p className='max-w-xs truncate text-xs text-muted-foreground'>
                                  {role.description}
                                </p>
                              )}
                            </div>
                          </TableCell>

                          <TableCell>
                            <Badge variant='outline' className='font-normal'>
                              {t(`rbac.roles.dataScope.${scopeValue}`)}
                            </Badge>
                          </TableCell>

                          <TableCell className='text-xs text-muted-foreground tabular-nums'>
                            {role.sort ?? 0}
                          </TableCell>

                          <TableCell>
                            <Badge
                              variant={
                                role.is_active !== false
                                  ? 'outline'
                                  : 'secondary'
                              }
                              className={cn(
                                role.is_active !== false
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                  : '',
                              )}
                            >
                              {role.is_active !== false
                                ? t('tenants.common.enabled')
                                : t('tenants.common.disabled')}
                            </Badge>
                          </TableCell>

                          <TableCell className={listActionCellClass}>
                            <ListRowActions>
                              {(canUpdate || canDelete || isSystem) && (
                                <ListRowActionMenu
                                  label={t('tenants.table.actions')}
                                >
                                  {canUpdate && (
                                    <>
                                      <DropdownMenuItem
                                        onClick={() => setMenusTarget(role)}
                                      >
                                        <FolderTree
                                          className='size-4'
                                          aria-hidden='true'
                                        />
                                        {t('rbac.roles.actionMenus')}
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={() =>
                                          setFormState({
                                            open: true,
                                            mode: 'edit',
                                            role,
                                          })
                                        }
                                      >
                                        <Pencil
                                          className='size-4'
                                          aria-hidden='true'
                                        />
                                        {t('tenants.common.edit')}
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                  {isSystem ? (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem disabled>
                                        <Lock
                                          className='size-4'
                                          aria-hidden='true'
                                        />
                                        {t('rbac.roles.systemLockedHint')}
                                      </DropdownMenuItem>
                                    </>
                                  ) : (
                                    canDelete && (
                                      <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                          variant='destructive'
                                          onClick={() => {
                                            setDeleteError(null)
                                            setDeleteTarget(role)
                                          }}
                                        >
                                          <Trash2
                                            className='size-4'
                                            aria-hidden='true'
                                          />
                                          {t('tenants.common.delete')}
                                        </DropdownMenuItem>
                                      </>
                                    )
                                  )}
                                </ListRowActionMenu>
                              )}
                            </ListRowActions>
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
              disabled={rolesQuery.isFetching}
              onPageChange={(nextPage) => updateSearch({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateSearch({ page_size: nextSize, page: 1 })
              }
            />
          </div>
        </section>

        <RoleFormDialog
          open={formState.open}
          mode={formState.mode}
          role={formState.role}
          departments={departmentsQuery.data ?? []}
          onOpenChange={(open) => setFormState((prev) => ({ ...prev, open }))}
        />

        <RoleMenusDialog
          role={menusTarget}
          onClose={() => setMenusTarget(null)}
        />

        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteTarget(null)
              setDeleteError(null)
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('rbac.roles.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('rbac.roles.deleteDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError && <ErrorBox message={deleteError} />}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
                disabled={deleteMutation.isPending}
                onClick={(e) => {
                  e.preventDefault()
                  if (deleteTarget) {
                    deleteMutation.mutate(deleteTarget.id)
                  }
                }}
              >
                {deleteMutation.isPending
                  ? t('tenants.common.deleting')
                  : t('tenants.common.delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PermissionGuard>
  )
}

function RoleFormDialog({
  open,
  mode,
  role,
  departments,
  onOpenChange,
}: {
  open: boolean
  mode: 'create' | 'edit'
  role?: RolePublic | null
  departments: DepartmentPublic[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create'
              ? t('rbac.roles.createTitle')
              : t('rbac.roles.editTitle')}
          </DialogTitle>
        </DialogHeader>
        {open && (
          <RoleFormBody
            key={`${mode}-${role?.id ?? 'new'}`}
            mode={mode}
            role={role}
            departments={departments}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function RoleFormBody({
  mode,
  role,
  departments,
  onClose,
}: {
  mode: 'create' | 'edit'
  role?: RolePublic | null
  departments: DepartmentPublic[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const isSystem = mode === 'edit' && Boolean(role?.is_system)
  const isSuperAdminRole = isSystem && role?.code === 'super_admin'

  const [code, setCode] = useState(mode === 'edit' ? (role?.code ?? '') : '')
  const [name, setName] = useState(mode === 'edit' ? (role?.name ?? '') : '')
  const [sort, setSort] = useState(
    mode === 'edit' ? String(role?.sort ?? 0) : '0',
  )
  const [isActive, setIsActive] = useState(
    mode === 'edit' ? role?.is_active !== false : true,
  )
  const [dataScope, setDataScope] = useState<DataScope>(
    mode === 'edit' ? (role?.data_scope ?? 'self') : 'self',
  )
  const [customDeptIds, setCustomDeptIds] = useState<string[]>(
    mode === 'edit' ? (role?.custom_department_ids ?? []) : [],
  )
  const [deptFilter, setDeptFilter] = useState('')
  const [description, setDescription] = useState(
    mode === 'edit' ? (role?.description ?? '') : '',
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const deptOptions = useMemo(() => {
    const flat = flattenDepartmentOptions(buildDepartmentTree(departments))
    const q = deptFilter.trim().toLowerCase()
    if (!q) return flat
    return flat.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.pathLabel.toLowerCase().includes(q),
    )
  }, [departments, deptFilter])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsedSort = Number(sort) || 0
      const scopeDepts = dataScope === 'custom' ? customDeptIds : []
      if (mode === 'create') {
        const payload: RoleCreate = {
          code: code.trim(),
          name: name.trim(),
          description: description.trim() || null,
          sort: parsedSort,
          is_active: isActive,
          data_scope: dataScope,
          custom_department_ids: scopeDepts,
        }
        return createRole(payload)
      }
      const payload: RoleUpdate = {
        code: isSystem ? role!.code : code.trim(),
        name: name.trim(),
        description: description.trim() || null,
        sort: parsedSort,
        is_active: isSuperAdminRole ? true : isActive,
        data_scope: dataScope,
        custom_department_ids: scopeDepts,
      }
      return updateRole(role!.id, payload)
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-roles',
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'rbac-all-roles',
          ),
        }),
        invalidateRbacCaches(queryClient, actorId, currentTenantId, {
          invalidateNav: true,
        }),
      ])
      toast.success(
        mode === 'create'
          ? t('rbac.roles.createdToast', { name: saved.name })
          : t('rbac.roles.updatedToast', { name: saved.name }),
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getRbacErrorMessage(err, t)),
  })

  const customSet = new Set(customDeptIds)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setErrorMsg(null)
        if (dataScope === 'custom' && customDeptIds.length === 0) {
          setErrorMsg(t('rbac.roles.customDeptRequired'))
          return
        }
        saveMutation.mutate()
      }}
      className='space-y-4'
    >
      {errorMsg && <ErrorBox message={errorMsg} />}

      {isSystem && (
        <Alert>
          <Lock className='size-4' aria-hidden='true' />
          <AlertDescription>{t('rbac.roles.systemLockedHint')}</AlertDescription>
        </Alert>
      )}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='rbac-role-code'>{t('rbac.roles.code')} *</Label>
          <Input
            id='rbac-role-code'
            required
            disabled={isSystem}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className='font-mono'
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='rbac-role-name'>{t('rbac.roles.name')} *</Label>
          <Input
            id='rbac-role-name'
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label>{t('rbac.roles.colDataScope')}</Label>
          <Select
            value={dataScope}
            onValueChange={(v) => setDataScope(v as DataScope)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DATA_SCOPE_VALUES.map((val) => (
                <SelectItem key={val} value={val}>
                  {t(`rbac.roles.dataScope.${val}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='rbac-role-sort'>{t('rbac.roles.colSort')}</Label>
          <Input
            id='rbac-role-sort'
            type='number'
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          />
        </div>
      </div>

      {dataScope === 'custom' && (
        <div className='space-y-2 rounded-lg border p-3'>
          <Label>{t('rbac.roles.customDeptLabel')}</Label>
          <Input
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            placeholder={t('rbac.depts.searchPlaceholder')}
            className='h-8'
          />
          <ScrollArea className='h-40 rounded border p-2'>
            <div className='space-y-1'>
              {deptOptions.map((dept) => {
                const checked = customSet.has(dept.id)
                return (
                  <label
                    key={dept.id}
                    className='flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-muted/50'
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(val) => {
                        const next = new Set(customSet)
                        if (val === true) next.add(dept.id)
                        else next.delete(dept.id)
                        setCustomDeptIds(Array.from(next))
                      }}
                    />
                    <span className='truncate text-sm'>{dept.pathLabel}</span>
                  </label>
                )
              })}
            </div>
          </ScrollArea>
        </div>
      )}

      <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
        <Label htmlFor='rbac-role-active' className='text-sm font-normal'>
          {t('tenants.common.enabled')}
        </Label>
        <Switch
          id='rbac-role-active'
          disabled={isSuperAdminRole}
          checked={isActive}
          onCheckedChange={setIsActive}
        />
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='rbac-role-desc'>{t('tenants.form.description')}</Label>
        <Textarea
          id='rbac-role-desc'
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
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

function RoleMenusDialog({
  role,
  onClose,
}: {
  role: RolePublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <Dialog
      open={Boolean(role)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className='max-h-[90vh] sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>
            {t('rbac.roles.menusTitle', { name: role?.name ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('rbac.roles.menusDesc')}</DialogDescription>
        </DialogHeader>
        {role && <RoleMenusBody key={role.id} role={role} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function RoleMenusBody({
  role,
  onClose,
}: {
  role: RolePublic
  onClose: () => void
}) {
  const { t, locale } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const allowPlatformMenus = role.code === 'super_admin'

  const [filterText, setFilterText] = useState('')
  const [draftIds, setDraftIds] = useState<string[] | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const allMenusQuery = useQuery({
    queryKey: synapseQueryKey(actorId, 'global', null, 'platform-all-menus'),
    queryFn: listAllMenus,
    staleTime: 60_000,
  })
  const roleMenusQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'rbac-role-menus',
      role.id,
    ),
    queryFn: () => getRoleMenus(role.id),
  })

  const tree = useMemo(
    () =>
      buildRoleMenuTree(allMenusQuery.data?.items ?? [], {
        allowPlatformMenus,
      }),
    [allMenusQuery.data?.items, allowPlatformMenus],
  )
  const { nodeMap, parentMap, validIds } = useMemo(
    () => buildRoleMenuIndex(tree),
    [tree],
  )
  const filteredTree = useMemo(
    () => filterRoleMenuTree(tree, filterText, t),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- t only changes with locale
    [tree, filterText, locale],
  )

  const selectedSet = useMemo(() => {
    const source = draftIds ?? roleMenusQuery.data ?? []
    return new Set(source.filter((id) => validIds.has(id)))
  }, [draftIds, roleMenusQuery.data, validIds])

  const toggleNode = (node: RoleMenuTreeNode, nextChecked: boolean) => {
    const next = new Set(selectedSet)
    const subtree = collectRoleMenuSubtreeIds(node)

    if (nextChecked) {
      for (const id of subtree) next.add(id)
      let pId = parentMap.get(node.menu.id) ?? null
      while (pId) {
        next.add(pId)
        pId = parentMap.get(pId) ?? null
      }
    } else {
      for (const id of subtree) next.delete(id)
      let pId = parentMap.get(node.menu.id) ?? null
      while (pId) {
        const parentNode = nodeMap.get(pId)
        if (parentNode && parentNode.menu.type === 'directory') {
          const hasChild = parentNode.children.some((c) => next.has(c.menu.id))
          if (!hasChild) next.delete(pId)
        }
        pId = parentMap.get(pId) ?? null
      }
    }
    setDraftIds(Array.from(next))
  }

  const saveMutation = useMutation({
    mutationFn: () =>
      updateRoleMenus(role.id, {
        menu_ids: computeRoleMenuPayloadIds(tree, selectedSet),
      }),
    onSuccess: async (savedIds) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'rbac-role-menus',
            role.id,
          ),
        }),
        invalidateRbacCaches(queryClient, actorId, currentTenantId, {
          invalidateNav: true,
        }),
      ])
      toast.success(
        t('rbac.roles.menusSavedToast', { count: savedIds.length }),
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getRbacErrorMessage(err, t)),
  })

  const renderNodes = (nodes: RoleMenuTreeNode[], depth: number) =>
    nodes.map((node) => {
      const targets = collectRoleMenuLeafTargets(node)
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
                id={`role-menu-${node.menu.id}`}
                checked={checkState}
                className='data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary/25'
                onCheckedChange={(checked) =>
                  toggleNode(node, checked === true)
                }
              />
              <Label
                htmlFor={`role-menu-${node.menu.id}`}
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
          {node.children.length > 0 && renderNodes(node.children, depth + 1)}
        </div>
      )
    })

  const loading = allMenusQuery.isLoading || roleMenusQuery.isLoading
  const queryError = allMenusQuery.error ?? roleMenusQuery.error

  return (
    <div className='space-y-4'>
      {errorMsg && <ErrorBox message={errorMsg} />}
      {queryError && <ErrorBox message={getRbacErrorMessage(queryError, t)} />}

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
          <div className='space-y-0.5'>{renderNodes(filteredTree, 0)}</div>
        )}
      </ScrollArea>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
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
      </DialogFooter>
    </div>
  )
}
