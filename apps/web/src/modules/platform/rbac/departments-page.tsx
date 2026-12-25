import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import type { DirectorySource } from '@/modules/platform/api/directory'
import {
  createDepartment,
  deleteDepartment,
  listAllDepartments,
  updateDepartment,
} from '@/modules/platform/api/rbac'
import { listUsers } from '@/modules/platform/api/users'
import { useDirectoryMetadata } from '@/modules/platform/identity-provenance/directory-query'
import {
  DirectoryManagedNotice,
  DirectorySourceInfo,
} from '@/modules/platform/identity-provenance/directory-source-info'
import {
  EmptyState,
  ErrorBox,
  PageHeader,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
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
  DepartmentCreate,
  DepartmentPublic,
  DepartmentUpdate,
  UserPublic,
} from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { ApiError } from '@/lib/api-client'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogFooter,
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
import { Textarea } from '@/components/ui/textarea'
import { DataTableSkeletonRows } from '@/components/data-table'
import {
  listActionCellClass,
  listActionHeaderClass,
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  buildDepartmentTree,
  collectDepartmentDescendantIds,
  type DepartmentsSearchParams,
  type DepartmentTreeNode,
  filterDepartmentTree,
  flattenDepartmentOptions,
  getRbacErrorMessage,
  getUserDisplayName,
  mergeDepartmentsSearch,
} from './rbac-helpers'
import { PermissionGuard } from './rbac-shared'
import { useHasPermission } from './use-has-permission'

const TOP_LEVEL = '__root__'
const NO_LEADER = '__none__'

export function DepartmentsPage({
  search,
}: {
  search: DepartmentsSearchParams
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:department:list')
  const canCreate = useHasPermission('system:department:create')
  const canUpdate = useHasPermission('system:department:update')
  const canDelete = useHasPermission('system:department:delete')
  const canManageConnections = useHasPermission('system:social-client:list')

  const keyword = search.keyword ?? ''
  const [searchInput, setSearchInput] = useState(keyword)
  const [lastSyncedKeyword, setLastSyncedKeyword] = useState(keyword)
  if (keyword !== lastSyncedKeyword) {
    setLastSyncedKeyword(keyword)
    setSearchInput(keyword)
  }

  const updateSearch = useCallback(
    (next: Partial<DepartmentsSearchParams>) => {
      void navigate({
        to: '/system/departments',
        search: (prev) =>
          mergeDepartmentsSearch(prev as DepartmentsSearchParams, next),
        replace: true,
      })
    },
    [navigate]
  )

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === keyword) return
    const timer = window.setTimeout(() => {
      updateSearch({ keyword: trimmed || undefined })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput, keyword, updateSearch])

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [formState, setFormState] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    department?: DepartmentPublic | null
    defaultParentId?: string | null
  }>({ open: false, mode: 'create', department: null, defaultParentId: null })
  const [deleteTarget, setDeleteTarget] = useState<DepartmentPublic | null>(
    null
  )
  const [deleteError, setDeleteError] = useState<{
    message: string
    hasUsers?: boolean
  } | null>(null)

  const departmentsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'platform-departments'
    ),
    queryFn: listAllDepartments,
    enabled: canList,
  })

  const usersQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'rbac-leader-candidates'
    ),
    queryFn: () => listUsers({ page: 1, page_size: 100, is_active: true }),
    enabled: canList && (canCreate || canUpdate),
    staleTime: 60_000,
    retry: false,
  })

  const directoryIds = useMemo(
    () => (departmentsQuery.data ?? []).map((department) => department.id),
    [departmentsQuery.data]
  )
  const directoryQuery = useDirectoryMetadata(
    actorId,
    currentTenantId,
    'department',
    directoryIds,
    canList
  )
  const sourcesByDepartment = useMemo(() => {
    const result = new Map<string, DirectorySource[]>()
    for (const source of directoryQuery.data ?? []) {
      if (!source.internal_id) continue
      const sources = result.get(source.internal_id) ?? []
      sources.push(source)
      result.set(source.internal_id, sources)
    }
    return result
  }, [directoryQuery.data])

  const deleteMutation = useMutation({
    mutationFn: (deptId: string) => deleteDepartment(deptId),
    onSuccess: async () => {
      const removedName = deleteTarget?.name ?? ''
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          actorId,
          currentTenantId,
          null,
          'platform-departments'
        ),
      })
      toast.success(t('rbac.depts.deletedToast', { name: removedName }))
    },
    onError: (err) => {
      setDeleteError({
        message: getRbacErrorMessage(err, t),
        hasUsers:
          err instanceof ApiError && err.code === 'DEPARTMENT_HAS_USERS',
      })
    },
  })

  const fullTree = useMemo(
    () => buildDepartmentTree(departmentsQuery.data ?? []),
    [departmentsQuery.data]
  )
  const visibleTree = useMemo(
    () => filterDepartmentTree(fullTree, keyword),
    [fullTree, keyword]
  )

  const expandableIds = useMemo(() => {
    const ids: string[] = []
    const walk = (nodes: DepartmentTreeNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          ids.push(n.department.id)
          walk(n.children)
        }
      }
    }
    walk(visibleTree)
    return ids
  }, [visibleTree])

  const renderTreeRows = (
    nodes: DepartmentTreeNode[],
    depth: number
  ): ReactNode[] => {
    const out: ReactNode[] = []
    for (const node of nodes) {
      const dept = node.department
      const hasChildren = node.children.length > 0
      const isExpanded = Boolean(keyword.trim()) || !collapsedIds.has(dept.id)

      out.push(
        <TableRow key={dept.id} className='group/row'>
          <TableCell className='min-w-60'>
            <div
              className='flex items-center gap-1.5'
              style={{
                paddingInlineStart: `${Math.min(depth, 5) * 20}px`,
              }}
            >
              {hasChildren ? (
                <button
                  type='button'
                  className='inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted'
                  aria-label={isExpanded ? 'Collapse' : 'Expand'}
                  onClick={() =>
                    setCollapsedIds((prev) => {
                      const next = new Set(prev)
                      if (next.has(dept.id)) next.delete(dept.id)
                      else next.add(dept.id)
                      return next
                    })
                  }
                >
                  {isExpanded ? (
                    <ChevronDown className='size-4' aria-hidden='true' />
                  ) : (
                    <ChevronRight className='size-4' aria-hidden='true' />
                  )}
                </button>
              ) : (
                <span className='inline-block w-6 shrink-0' />
              )}
              <div className='min-w-0'>
                <span className='font-medium'>{dept.name}</span>
                <div className='mt-1'>
                  <DirectorySourceInfo
                    sources={sourcesByDepartment.get(dept.id) ?? []}
                    isLoading={directoryQuery.isLoading}
                    isError={directoryQuery.isError}
                    onRetry={() => void directoryQuery.refetch()}
                    canManageConnections={canManageConnections}
                  />
                </div>
              </div>
            </div>
          </TableCell>

          <TableCell className='font-mono text-xs text-muted-foreground'>
            {dept.code}
          </TableCell>

          <TableCell className='text-xs'>
            {dept.leader_name || dept.leader_email ? (
              <div>
                <p className='font-medium'>
                  {dept.leader_name || dept.leader_email}
                </p>
                {dept.leader_name && dept.leader_email && (
                  <p className='text-muted-foreground'>{dept.leader_email}</p>
                )}
              </div>
            ) : (
              <span className='text-muted-foreground'>—</span>
            )}
          </TableCell>

          <TableCell className='text-xs text-muted-foreground tabular-nums'>
            {dept.sort ?? 0}
          </TableCell>

          <TableCell>
            <Badge
              variant={dept.is_active !== false ? 'outline' : 'secondary'}
              className={cn(
                dept.is_active !== false
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                  : ''
              )}
            >
              {dept.is_active !== false
                ? t('tenants.common.enabled')
                : t('tenants.common.disabled')}
            </Badge>
          </TableCell>

          <TableCell className='max-w-44 truncate text-xs text-muted-foreground'>
            {dept.remark || '—'}
          </TableCell>

          <TableCell className={listActionCellClass}>
            <ListRowActions>
              {canCreate && (
                <ListIconAction
                  label={t('rbac.depts.addChild')}
                  onClick={() =>
                    setFormState({
                      open: true,
                      mode: 'create',
                      department: null,
                      defaultParentId: dept.id,
                    })
                  }
                >
                  <FolderPlus className='size-4' aria-hidden='true' />
                </ListIconAction>
              )}
              {(canUpdate || canDelete) && (
                <ListRowActionMenu label={t('tenants.table.actions')}>
                  {canUpdate && (
                    <DropdownMenuItem
                      onClick={() =>
                        setFormState({
                          open: true,
                          mode: 'edit',
                          department: dept,
                          defaultParentId: dept.parent_id ?? null,
                        })
                      }
                    >
                      <Pencil className='size-4' aria-hidden='true' />
                      {t('tenants.common.edit')}
                    </DropdownMenuItem>
                  )}
                  {canDelete &&
                    (hasChildren ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled>
                          <Lock className='size-4' aria-hidden='true' />
                          {t('rbac.depts.hasChildrenHint')}
                        </DropdownMenuItem>
                      </>
                    ) : (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant='destructive'
                          onClick={() => {
                            setDeleteError(null)
                            setDeleteTarget(dept)
                          }}
                        >
                          <Trash2 className='size-4' aria-hidden='true' />
                          {t('tenants.common.delete')}
                        </DropdownMenuItem>
                      </>
                    ))}
                </ListRowActionMenu>
              )}
            </ListRowActions>
          </TableCell>
        </TableRow>
      )

      if (hasChildren && isExpanded) {
        out.push(...renderTreeRows(node.children, depth + 1))
      }
    }
    return out
  }

  const hasFilters = Boolean(keyword)

  return (
    <PermissionGuard permission='system:department:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('rbac.depts.title')}
          description={t('rbac.depts.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() =>
                  setFormState({
                    open: true,
                    mode: 'create',
                    department: null,
                    defaultParentId: null,
                  })
                }
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('rbac.depts.createButton')}
              </Button>
            ) : undefined
          }
        />

        <section className={cn(panelClass, 'p-4 sm:p-5')}>
          <div className='space-y-4'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <div className='relative w-full sm:w-64'>
                  <Search
                    className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground'
                    aria-hidden='true'
                  />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={t('rbac.depts.searchPlaceholder')}
                    aria-label={t('rbac.depts.searchPlaceholder')}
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
                      updateSearch({ keyword: undefined })
                    }}
                  >
                    <X className='size-3.5' aria-hidden='true' />
                    {t('tenants.table.resetFilters')}
                  </Button>
                )}
              </div>

              {expandableIds.length > 0 && (
                <div className='flex items-center gap-1'>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-8 text-xs'
                    onClick={() => setCollapsedIds(new Set())}
                  >
                    {t('rbac.depts.expandAll')}
                  </Button>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-8 text-xs'
                    onClick={() => setCollapsedIds(new Set(expandableIds))}
                  >
                    {t('rbac.depts.collapseAll')}
                  </Button>
                </div>
              )}
            </div>

            {departmentsQuery.isError && (
              <ErrorBox
                message={getRbacErrorMessage(departmentsQuery.error, t)}
              />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('rbac.depts.colName')}</TableHead>
                    <TableHead>{t('rbac.depts.colCode')}</TableHead>
                    <TableHead>{t('rbac.depts.colLeader')}</TableHead>
                    <TableHead>{t('rbac.roles.colSort')}</TableHead>
                    <TableHead>{t('rbac.users.colStatus')}</TableHead>
                    <TableHead>{t('rbac.depts.colRemark')}</TableHead>
                    <TableHead className={listActionHeaderClass}>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {departmentsQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={7} rowCount={4} />
                  ) : visibleTree.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className='p-6'>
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
                    renderTreeRows(visibleTree, 0)
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </section>

        <DepartmentFormDialog
          open={formState.open}
          mode={formState.mode}
          department={formState.department}
          defaultParentId={formState.defaultParentId}
          tree={fullTree}
          candidateUsers={usersQuery.data?.items ?? []}
          directorySource={
            formState.department
              ? (sourcesByDepartment.get(formState.department.id)?.[0] ?? null)
              : null
          }
          canManageConnections={canManageConnections}
          onOpenChange={(open) => setFormState((prev) => ({ ...prev, open }))}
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
                {t('rbac.depts.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('rbac.depts.deleteDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError && (
              <div className='space-y-2'>
                <ErrorBox message={deleteError.message} />
                {deleteError.hasUsers && deleteTarget && (
                  <Button
                    asChild
                    variant='outline'
                    size='sm'
                    onClick={() => setDeleteTarget(null)}
                  >
                    <Link
                      to='/system/users'
                      search={{ department_id: deleteTarget.id }}
                    >
                      {t('rbac.depts.viewBoundUsers')}
                    </Link>
                  </Button>
                )}
              </div>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='text-destructive-foreground bg-destructive hover:bg-destructive/90'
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

function DepartmentFormDialog({
  open,
  mode,
  department,
  defaultParentId,
  tree,
  candidateUsers,
  directorySource,
  canManageConnections,
  onOpenChange,
}: {
  open: boolean
  mode: 'create' | 'edit'
  department?: DepartmentPublic | null
  defaultParentId?: string | null
  tree: DepartmentTreeNode[]
  candidateUsers: UserPublic[]
  directorySource: DirectorySource | null
  canManageConnections: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create'
              ? t('rbac.depts.createTitle')
              : t('rbac.depts.editTitle')}
          </DialogTitle>
        </DialogHeader>
        {open && (
          <DepartmentFormBody
            key={`${mode}-${department?.id ?? 'new'}-${defaultParentId ?? 'root'}`}
            mode={mode}
            department={department}
            defaultParentId={defaultParentId}
            tree={tree}
            candidateUsers={candidateUsers}
            directorySource={directorySource}
            canManageConnections={canManageConnections}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function DepartmentFormBody({
  mode,
  department,
  defaultParentId,
  tree,
  candidateUsers,
  directorySource,
  canManageConnections,
  onClose,
}: {
  mode: 'create' | 'edit'
  department?: DepartmentPublic | null
  defaultParentId?: string | null
  tree: DepartmentTreeNode[]
  candidateUsers: UserPublic[]
  directorySource: DirectorySource | null
  canManageConnections: boolean
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const [name, setName] = useState(
    mode === 'edit' ? (department?.name ?? '') : ''
  )
  const [code, setCode] = useState(
    mode === 'edit' ? (department?.code ?? '') : ''
  )
  const [parentId, setParentId] = useState<string>(
    mode === 'edit'
      ? (department?.parent_id ?? TOP_LEVEL)
      : (defaultParentId ?? TOP_LEVEL)
  )
  const [leaderUserId, setLeaderUserId] = useState<string>(
    mode === 'edit' ? (department?.leader_user_id ?? NO_LEADER) : NO_LEADER
  )
  const [sort, setSort] = useState(
    mode === 'edit' ? String(department?.sort ?? 0) : '0'
  )
  const [isActive, setIsActive] = useState(
    mode === 'edit' ? department?.is_active !== false : true
  )
  const [remark, setRemark] = useState(
    mode === 'edit' ? (department?.remark ?? '') : ''
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const parentOptions = useMemo(() => {
    const excluded =
      mode === 'edit' && department
        ? collectDepartmentDescendantIds(tree, department.id)
        : new Set<string>()
    return flattenDepartmentOptions(tree, excluded)
  }, [tree, mode, department])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const normalizedParent = parentId === TOP_LEVEL ? null : parentId
      const normalizedLeader = leaderUserId === NO_LEADER ? null : leaderUserId
      const parsedSort = Number(sort) || 0
      if (mode === 'create') {
        const payload: DepartmentCreate = {
          name: name.trim(),
          code: code.trim(),
          parent_id: normalizedParent,
          leader_user_id: normalizedLeader,
          sort: parsedSort,
          is_active: isActive,
          remark: remark.trim() || null,
        }
        return createDepartment(payload)
      }
      const payload: DepartmentUpdate = {
        name: name.trim(),
        code: code.trim(),
        parent_id: normalizedParent,
        leader_user_id: normalizedLeader,
        sort: parsedSort,
        is_active: isActive,
        remark: remark.trim() || null,
      }
      return updateDepartment(department!.id, payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          actorId,
          currentTenantId,
          null,
          'platform-departments'
        ),
      })
      toast.success(
        mode === 'create'
          ? t('rbac.depts.createdToast', { name: saved.name })
          : t('rbac.depts.updatedToast', { name: saved.name })
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getRbacErrorMessage(err, t)),
  })

  const currentLeaderFallbackLabel =
    mode === 'edit' &&
    department?.leader_user_id &&
    !candidateUsers.some((u) => u.id === department.leader_user_id)
      ? department.leader_name ||
        department.leader_email ||
        department.leader_user_id
      : null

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

      {directorySource && (
        <DirectoryManagedNotice
          source={directorySource}
          canManageConnections={canManageConnections}
        />
      )}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='dept-name'>{t('rbac.depts.colName')} *</Label>
          <Input
            id='dept-name'
            required
            disabled={Boolean(directorySource)}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='dept-code'>{t('rbac.depts.colCode')} *</Label>
          <Input
            id='dept-code'
            required
            disabled={Boolean(directorySource)}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className='font-mono'
          />
        </div>
      </div>

      <div className='space-y-1.5'>
        <Label>{t('rbac.depts.parentLabel')}</Label>
        <Select
          value={parentId}
          onValueChange={setParentId}
          disabled={Boolean(directorySource)}
        >
          <SelectTrigger disabled={Boolean(directorySource)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={TOP_LEVEL}>
              {t('rbac.depts.topLevel')}
            </SelectItem>
            {parentOptions.map((opt) => (
              <SelectItem key={opt.id} value={opt.id} disabled={opt.disabled}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label>{t('rbac.depts.leaderLabel')}</Label>
          <Select value={leaderUserId} onValueChange={setLeaderUserId}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_LEADER}>
                {t('rbac.depts.noLeader')}
              </SelectItem>
              {currentLeaderFallbackLabel && department?.leader_user_id && (
                <SelectItem value={department.leader_user_id}>
                  {currentLeaderFallbackLabel}
                </SelectItem>
              )}
              {candidateUsers.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {getUserDisplayName(u)} ({u.email})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='dept-sort'>{t('rbac.roles.colSort')}</Label>
          <Input
            id='dept-sort'
            type='number'
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          />
        </div>
      </div>

      <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
        <Label htmlFor='dept-active' className='text-sm font-normal'>
          {t('tenants.common.enabled')}
        </Label>
        <Switch
          id='dept-active'
          disabled={Boolean(directorySource)}
          checked={isActive}
          onCheckedChange={setIsActive}
        />
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='dept-remark'>{t('rbac.depts.colRemark')}</Label>
        <Textarea
          id='dept-remark'
          rows={2}
          maxLength={255}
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
            <Loader2
              className='me-1.5 size-4 animate-spin'
              aria-hidden='true'
            />
          )}
          {t('common.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}
