import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  listDirectoryConnections,
  type DirectorySource,
} from '@/modules/platform/api/directory'
import { listAllDepartments } from '@/modules/platform/api/rbac'
import {
  deleteUser,
  downloadUserImportTemplateCsv,
  exportUsersCsv,
  listUsers,
  resetUserMfa,
  updateUser,
} from '@/modules/platform/api/users'
import { useDirectoryMetadata } from '@/modules/platform/identity-provenance/directory-query'
import { DirectorySourceInfo } from '@/modules/platform/identity-provenance/directory-source-info'
import { formatShortDate } from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  FacetFilter,
  PageHeader,
  panelClass,
  TablePager,
} from '@/modules/platform/tenants/tenant-shared'
import {
  Building2,
  Download,
  FileSpreadsheet,
  KeyRound,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  UserX,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type { UserPublic } from '@/api/generated'
import { resolveAssetUrl } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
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
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  DataTableSkeletonRows,
  SortableTableHead,
  sortRows,
  type TableSortState,
} from '@/components/data-table'
import {
  buildDepartmentTree,
  flattenDepartmentOptions,
  getRbacErrorMessage,
  getUserDisplayName,
  invalidateRbacCaches,
  mergeUsersSearch,
  type StatusFilter,
  type UsersSearchParams,
} from './rbac-helpers'
import { PermissionGuard } from './rbac-shared'
import { useHasPermission } from './use-has-permission'
import {
  CsvImportDialog,
  ResetPasswordDialog,
  UserDirectoryDetailDialog,
  UserFormDialog,
  UserRolesPostsDialog,
} from './user-dialogs'

export function UsersPage({ search }: { search: UsersSearchParams }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const currentActor = useAuthStore((s) => s.user)
  const actorId = currentActor?.id
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const actorIsSuperuser = Boolean(currentActor?.is_superuser)

  const canList = useHasPermission('system:user:list')
  const canCreate = useHasPermission('system:user:create')
  const canUpdate = useHasPermission('system:user:update')
  const canDelete = useHasPermission('system:user:delete')
  const canManageConnections = useHasPermission('system:social-client:list')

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
    (next: Partial<UsersSearchParams>) => {
      void navigate({
        to: '/system/users',
        search: (prev) => mergeUsersSearch(prev as UsersSearchParams, next),
        replace: true,
      })
    },
    [navigate]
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
    user?: UserPublic | null
  }>({ open: false, mode: 'create', user: null })
  const [assignTarget, setAssignTarget] = useState<UserPublic | null>(null)
  const [directoryDetailTarget, setDirectoryDetailTarget] =
    useState<UserPublic | null>(null)
  const [resetPwdTarget, setResetPwdTarget] = useState<UserPublic | null>(null)
  const [resetMfaTarget, setResetMfaTarget] = useState<UserPublic | null>(null)
  const [statusTarget, setStatusTarget] = useState<UserPublic | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<UserPublic | null>(null)
  const [csvImportOpen, setCsvImportOpen] = useState(false)

  const departmentsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'platform-departments'
    ),
    queryFn: listAllDepartments,
    enabled: canList,
    staleTime: 60_000,
  })

  const usersQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'platform-users',
      search
    ),
    queryFn: () =>
      listUsers({
        page: search.page ?? 1,
        page_size: search.page_size ?? 20,
        keyword: search.keyword,
        department_id: search.department_id,
        connection_id: search.connection_id,
        include_inactive_memberships: true,
        is_active:
          search.status === 'active'
            ? true
            : search.status === 'inactive'
              ? false
              : undefined,
      }),
    enabled: canList,
    placeholderData: (prev) => prev,
  })
  const directoryConnectionsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'directory-connections'
    ),
    queryFn: listDirectoryConnections,
    enabled: canList,
  })

  const directoryIds = useMemo(
    () => (usersQuery.data?.items ?? []).map((user) => user.id),
    [usersQuery.data?.items]
  )
  const directoryQuery = useDirectoryMetadata(
    actorId,
    currentTenantId,
    'user',
    directoryIds,
    canList
  )
  const sourcesByUser = useMemo(() => {
    const result = new Map<string, DirectorySource[]>()
    for (const source of directoryQuery.data ?? []) {
      if (!source.internal_id) continue
      const sources = result.get(source.internal_id) ?? []
      sources.push(source)
      result.set(source.internal_id, sources)
    }
    return result
  }, [directoryQuery.data])

  const toggleStatusMutation = useMutation({
    mutationFn: (target: UserPublic) =>
      updateUser(target.id, { is_active: target.is_active === false }),
    onSuccess: async (updated) => {
      setStatusTarget(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-users'
          ),
        }),
        invalidateRbacCaches(queryClient, actorId, currentTenantId, {
          invalidateWorkspaces: true,
        }),
      ])
      toast.success(
        t('rbac.users.updatedToast', { name: getUserDisplayName(updated) })
      )
    },
    onError: (err) => toast.error(getRbacErrorMessage(err, t)),
  })

  const resetMfaMutation = useMutation({
    mutationFn: (targetId: string) => resetUserMfa(targetId),
    onSuccess: async () => {
      setResetMfaTarget(null)
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          actorId,
          currentTenantId,
          null,
          'platform-users'
        ),
      })
      toast.success(t('rbac.users.resetMfaSuccess'))
    },
    onError: (err) => toast.error(getRbacErrorMessage(err, t)),
  })

  const deleteUserMutation = useMutation({
    mutationFn: (targetId: string) => deleteUser(targetId),
    onSuccess: async () => {
      const removedName = deleteTarget ? getUserDisplayName(deleteTarget) : ''
      setDeleteTarget(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-users'
          ),
        }),
        invalidateRbacCaches(queryClient, actorId, currentTenantId, {
          invalidateWorkspaces: true,
        }),
      ])
      toast.success(t('rbac.users.deletedToast', { name: removedName }))
    },
    onError: (err) => toast.error(getRbacErrorMessage(err, t)),
  })

  const departmentMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const dept of departmentsQuery.data ?? []) {
      map.set(dept.id, dept.name)
    }
    return map
  }, [departmentsQuery.data])

  const deptFilterOptions = useMemo(
    () =>
      flattenDepartmentOptions(
        buildDepartmentTree(departmentsQuery.data ?? [])
      ),
    [departmentsQuery.data]
  )

  const total = usersQuery.data?.total ?? 0
  const rows = useMemo(
    () =>
      sortRows(usersQuery.data?.items ?? [], sorting, (row, key) => {
        if (key === 'name') return getUserDisplayName(row)
        if (key === 'created_at') return row.created_at ?? ''
        return ''
      }),
    [usersQuery.data?.items, sorting]
  )

  const hasFilters = Boolean(
    search.keyword ||
    search.status ||
    search.department_id ||
    search.connection_id
  )

  return (
    <PermissionGuard permission='system:user:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('rbac.users.title')}
          description={t('rbac.users.desc')}
          showScopeBadge={false}
          actions={
            <div className='flex flex-wrap items-center gap-2'>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type='button' variant='outline' size='sm'>
                    <FileSpreadsheet
                      className='me-1.5 size-4'
                      aria-hidden='true'
                    />
                    {t('rbac.users.csvMenu')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end'>
                  <DropdownMenuItem
                    onClick={() => {
                      void exportUsersCsv().catch((err) =>
                        toast.error(getRbacErrorMessage(err, t))
                      )
                    }}
                  >
                    <Download className='size-4' aria-hidden='true' />
                    {t('rbac.users.csvExport')}
                  </DropdownMenuItem>
                  {canCreate && (
                    <>
                      <DropdownMenuItem
                        onClick={() => {
                          void downloadUserImportTemplateCsv().catch((err) =>
                            toast.error(getRbacErrorMessage(err, t))
                          )
                        }}
                      >
                        <FileSpreadsheet
                          className='size-4'
                          aria-hidden='true'
                        />
                        {t('rbac.users.csvTemplate')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setCsvImportOpen(true)}>
                        <Upload className='size-4' aria-hidden='true' />
                        {t('rbac.users.csvImport')}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>

              {canCreate && (
                <Button
                  type='button'
                  onClick={() =>
                    setFormState({ open: true, mode: 'create', user: null })
                  }
                >
                  <Plus className='size-4' aria-hidden='true' />
                  {t('rbac.users.createButton')}
                </Button>
              )}
            </div>
          }
        />

        {!actorIsSuperuser && (
          <p className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <ShieldAlert className='size-3.5' aria-hidden='true' />
            {t('rbac.noDataScopeCue')}
          </p>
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
                  placeholder={t('rbac.users.searchPlaceholder')}
                  aria-label={t('rbac.users.searchPlaceholder')}
                  className='h-8 pl-8'
                />
              </div>

              <FacetFilter
                title={t('rbac.users.filterStatus')}
                value={search.status ?? ''}
                options={[
                  { value: 'active', label: t('tenants.common.enabled') },
                  { value: 'inactive', label: t('tenants.common.disabled') },
                ]}
                onChange={(val) =>
                  updateSearch({
                    status: (val || undefined) as StatusFilter | undefined,
                    page: 1,
                  })
                }
              />

              <Select
                value={search.department_id ?? '__all__'}
                onValueChange={(val) =>
                  updateSearch({
                    department_id: val === '__all__' ? undefined : val,
                    page: 1,
                  })
                }
              >
                <SelectTrigger className='h-8 w-full sm:w-52'>
                  <SelectValue placeholder={t('rbac.users.filterDepartment')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='__all__'>
                    {t('rbac.users.allDepartments')}
                  </SelectItem>
                  {deptFilterOptions.map((dept) => (
                    <SelectItem key={dept.id} value={dept.id}>
                      {dept.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={search.connection_id ?? '__all__'}
                onValueChange={(value) =>
                  updateSearch({
                    connection_id: value === '__all__' ? undefined : value,
                    page: 1,
                  })
                }
              >
                <SelectTrigger
                  className='h-8 w-full sm:w-44'
                  aria-label={t('directory.source')}
                >
                  <SelectValue placeholder={t('directory.source')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='__all__'>
                    {t('directory.allSources')}
                  </SelectItem>
                  {(directoryConnectionsQuery.data ?? []).map((connection) => (
                    <SelectItem key={connection.id} value={connection.id}>
                      {connection.name}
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
                  onClick={() => {
                    setSearchInput('')
                    updateSearch({
                      keyword: undefined,
                      status: undefined,
                      department_id: undefined,
                      connection_id: undefined,
                      page: 1,
                    })
                  }}
                >
                  <X className='size-3.5' aria-hidden='true' />
                  {t('tenants.table.resetFilters')}
                </Button>
              )}
            </div>

            {usersQuery.isError && (
              <ErrorBox message={getRbacErrorMessage(usersQuery.error, t)} />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableTableHead
                      label={t('rbac.users.colUser')}
                      sortKey='name'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('rbac.users.colDepartment')}</TableHead>
                    <TableHead>{t('rbac.users.colStatus')}</TableHead>
                    <TableHead>{t('rbac.users.colMfa')}</TableHead>
                    <SortableTableHead
                      label={t('rbac.users.colCreatedAt')}
                      sortKey='created_at'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead className='text-end'>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {usersQuery.isLoading ? (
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
                                    status: undefined,
                                    department_id: undefined,
                                    connection_id: undefined,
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
                    rows.map((u) => {
                      const displayName = getUserDisplayName(u)
                      const isSelf = u.id === actorId
                      const isProtected = Boolean(u.is_protected)
                      const membershipInactive =
                        u.tenant_membership_active === false
                      const accountActive =
                        u.is_active !== false && !membershipInactive
                      const targetBlockedByPrivilege =
                        (Boolean(u.is_superuser) && !actorIsSuperuser) ||
                        membershipInactive
                      const canEditTarget =
                        canUpdate && !targetBlockedByPrivilege
                      const canMutateTarget =
                        canUpdate && !isProtected && !targetBlockedByPrivilege
                      const canDeleteTarget =
                        canDelete &&
                        !isProtected &&
                        !isSelf &&
                        !targetBlockedByPrivilege

                      return (
                        <TableRow key={u.id}>
                          <TableCell className='min-w-56'>
                            <div className='flex items-center gap-3'>
                              <Avatar className='size-8 border'>
                                {u.avatar_url ? (
                                  <AvatarImage
                                    src={resolveAssetUrl(u.avatar_url)}
                                    alt={displayName}
                                  />
                                ) : null}
                                <AvatarFallback className='text-xs'>
                                  {displayName.slice(0, 2).toUpperCase()}
                                </AvatarFallback>
                              </Avatar>
                              <div className='min-w-0 space-y-0.5'>
                                <div className='flex flex-wrap items-center gap-1.5'>
                                  <span className='truncate font-medium'>
                                    {displayName}
                                  </span>
                                  {u.is_superuser && (
                                    <Badge
                                      variant='secondary'
                                      className='h-5 px-1.5 text-[10px]'
                                    >
                                      {t('rbac.users.badgeSuperuser')}
                                    </Badge>
                                  )}
                                  {isProtected && (
                                    <Badge
                                      variant='outline'
                                      className='h-5 px-1.5 text-[10px]'
                                    >
                                      {t('rbac.users.badgeProtected')}
                                    </Badge>
                                  )}
                                  {isSelf && (
                                    <Badge
                                      variant='outline'
                                      className='h-5 border-sky-200 bg-sky-50 px-1.5 text-[10px] text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300'
                                    >
                                      {t('rbac.users.badgeYou')}
                                    </Badge>
                                  )}
                                </div>
                                <p className='truncate text-xs text-muted-foreground'>
                                  {u.email}
                                  {u.mobile ? ` · ${u.mobile}` : ''}
                                </p>
                                <DirectorySourceInfo
                                  sources={sourcesByUser.get(u.id) ?? []}
                                  isLoading={directoryQuery.isLoading}
                                  isError={directoryQuery.isError}
                                  onRetry={() => void directoryQuery.refetch()}
                                  canManageConnections={canManageConnections}
                                />
                              </div>
                            </div>
                          </TableCell>

                          <TableCell className='text-xs'>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <span>
                                {u.department_id
                                  ? (departmentMap.get(u.department_id) ?? '—')
                                  : t('rbac.users.unassignedDept')}
                              </span>
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon'
                                className='size-7 shrink-0'
                                onClick={() => setDirectoryDetailTarget(u)}
                                aria-label={t('directory.userDetail')}
                                title={t('directory.userDetail')}
                              >
                                <Building2
                                  className='size-3.5'
                                  aria-hidden='true'
                                />
                              </Button>
                            </div>
                          </TableCell>

                          <TableCell>
                            <Badge
                              variant={accountActive ? 'outline' : 'secondary'}
                              className={cn(
                                accountActive
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                  : ''
                              )}
                            >
                              {accountActive
                                ? t('tenants.common.enabled')
                                : t('tenants.common.disabled')}
                            </Badge>
                          </TableCell>

                          <TableCell>
                            {u.mfa_enabled ? (
                              <Badge
                                variant='outline'
                                className='gap-1 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                              >
                                <ShieldCheck
                                  className='size-3'
                                  aria-hidden='true'
                                />
                                {t('rbac.users.mfaEnabled')}
                              </Badge>
                            ) : (
                              <Badge variant='secondary' className='gap-1'>
                                <ShieldOff
                                  className='size-3'
                                  aria-hidden='true'
                                />
                                {t('rbac.users.mfaOff')}
                              </Badge>
                            )}
                          </TableCell>

                          <TableCell className='text-xs text-muted-foreground tabular-nums'>
                            {formatShortDate(u.created_at)}
                          </TableCell>

                          <TableCell className='text-end'>
                            <div className='inline-flex items-center justify-end gap-1'>
                              {canUpdate && (
                                <>
                                  <Button
                                    type='button'
                                    variant='ghost'
                                    size='sm'
                                    disabled={
                                      isProtected || targetBlockedByPrivilege
                                    }
                                    onClick={() => setAssignTarget(u)}
                                  >
                                    <UserCog
                                      className='me-1 size-3.5'
                                      aria-hidden='true'
                                    />
                                    {t('rbac.users.actionAssign')}
                                  </Button>
                                  <Button
                                    type='button'
                                    variant='ghost'
                                    size='sm'
                                    disabled={!canEditTarget}
                                    onClick={() =>
                                      setFormState({
                                        open: true,
                                        mode: 'edit',
                                        user: u,
                                      })
                                    }
                                  >
                                    <Pencil
                                      className='me-1 size-3.5'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.common.edit')}
                                  </Button>
                                </>
                              )}

                              {isProtected && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className='inline-flex size-8 items-center justify-center text-muted-foreground'>
                                      <Lock
                                        className='size-3.5'
                                        aria-label={t('rbac.protectedLocked')}
                                      />
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    {t('rbac.protectedLocked')}
                                  </TooltipContent>
                                </Tooltip>
                              )}

                              {(canUpdate || canDelete) && (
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
                                    {canUpdate && (
                                      <>
                                        <DropdownMenuItem
                                          disabled={!canMutateTarget}
                                          onClick={() => setResetPwdTarget(u)}
                                        >
                                          <KeyRound
                                            className='size-4'
                                            aria-hidden='true'
                                          />
                                          {t('rbac.users.actionResetPassword')}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          disabled={
                                            !canMutateTarget || !u.mfa_enabled
                                          }
                                          onClick={() => setResetMfaTarget(u)}
                                        >
                                          <ShieldOff
                                            className='size-4'
                                            aria-hidden='true'
                                          />
                                          {t('rbac.users.actionResetMfa')}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          disabled={!canMutateTarget || isSelf}
                                          onClick={() => setStatusTarget(u)}
                                        >
                                          {u.is_active !== false ? (
                                            <>
                                              <UserX
                                                className='size-4'
                                                aria-hidden='true'
                                              />
                                              {t('rbac.users.actionDisable')}
                                            </>
                                          ) : (
                                            <>
                                              <UserCheck
                                                className='size-4'
                                                aria-hidden='true'
                                              />
                                              {t('rbac.users.actionEnable')}
                                            </>
                                          )}
                                        </DropdownMenuItem>
                                      </>
                                    )}
                                    {canDelete && (
                                      <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                          disabled={!canDeleteTarget}
                                          className='text-destructive focus:text-destructive'
                                          onClick={() => setDeleteTarget(u)}
                                        >
                                          <Trash2
                                            className='size-4'
                                            aria-hidden='true'
                                          />
                                          {t('rbac.users.actionDelete')}
                                        </DropdownMenuItem>
                                      </>
                                    )}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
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
              disabled={usersQuery.isFetching}
              onPageChange={(nextPage) => updateSearch({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateSearch({ page_size: nextSize, page: 1 })
              }
            />
          </div>
        </section>

        <UserFormDialog
          open={formState.open}
          mode={formState.mode}
          user={formState.user}
          departments={departmentsQuery.data ?? []}
          directorySource={
            formState.user
              ? (sourcesByUser
                  .get(formState.user.id)
                  ?.find((source) => source.source_managed) ?? null)
              : null
          }
          canManageConnections={canManageConnections}
          onOpenChange={(open) => setFormState((prev) => ({ ...prev, open }))}
          onCreated={(created) => setAssignTarget(created)}
        />

        <UserRolesPostsDialog
          user={assignTarget}
          onClose={() => setAssignTarget(null)}
        />

        <UserDirectoryDetailDialog
          user={directoryDetailTarget}
          primaryDepartment={
            directoryDetailTarget?.department_id
              ? (departmentMap.get(directoryDetailTarget.department_id) ?? null)
              : null
          }
          departmentNames={departmentMap}
          canManageConnections={canManageConnections}
          onClose={() => setDirectoryDetailTarget(null)}
        />

        <ResetPasswordDialog
          user={resetPwdTarget}
          onClose={() => setResetPwdTarget(null)}
        />

        <CsvImportDialog open={csvImportOpen} onOpenChange={setCsvImportOpen} />

        <AlertDialog
          open={Boolean(resetMfaTarget)}
          onOpenChange={(open) => {
            if (!open) setResetMfaTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('rbac.users.resetMfaTitle', {
                  name: resetMfaTarget
                    ? getUserDisplayName(resetMfaTarget)
                    : '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('rbac.users.resetMfaDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                disabled={resetMfaMutation.isPending}
                onClick={() => {
                  if (resetMfaTarget) {
                    resetMfaMutation.mutate(resetMfaTarget.id)
                  }
                }}
              >
                {t('common.confirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog
          open={Boolean(statusTarget)}
          onOpenChange={(open) => {
            if (!open) setStatusTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {statusTarget?.is_active !== false
                  ? t('rbac.users.disableTitle', {
                      name: statusTarget
                        ? getUserDisplayName(statusTarget)
                        : '',
                    })
                  : t('rbac.users.enableTitle', {
                      name: statusTarget
                        ? getUserDisplayName(statusTarget)
                        : '',
                    })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {statusTarget?.is_active !== false
                  ? t('rbac.users.disableWarn')
                  : t('rbac.users.enableNote')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className={cn(
                  statusTarget?.is_active !== false
                    ? 'text-destructive-foreground bg-destructive hover:bg-destructive/90'
                    : ''
                )}
                disabled={toggleStatusMutation.isPending}
                onClick={() => {
                  if (statusTarget) {
                    toggleStatusMutation.mutate(statusTarget)
                  }
                }}
              >
                {t('common.confirm')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('rbac.users.deleteTitle', {
                  name: deleteTarget ? getUserDisplayName(deleteTarget) : '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('rbac.users.deleteWarn')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='text-destructive-foreground bg-destructive hover:bg-destructive/90'
                disabled={deleteUserMutation.isPending}
                onClick={() => {
                  if (deleteTarget) {
                    deleteUserMutation.mutate(deleteTarget.id)
                  }
                }}
              >
                {deleteUserMutation.isPending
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
