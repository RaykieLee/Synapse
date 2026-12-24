import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { DirectorySource } from '@/modules/platform/api/directory'
import {
  createPost,
  deletePost,
  listPosts,
  updatePost,
} from '@/modules/platform/api/rbac'
import { useDirectoryMetadata } from '@/modules/platform/identity-provenance/directory-query'
import {
  DirectoryManagedNotice,
  DirectorySourceInfo,
} from '@/modules/platform/identity-provenance/directory-source-info'
import { formatShortDate } from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  FacetFilter,
  PageHeader,
  panelClass,
  TablePager,
} from '@/modules/platform/tenants/tenant-shared'
import { Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import type { PostCreate, PostPublic, PostUpdate } from '@/api/generated'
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
  DataTableSkeletonRows,
  SortableTableHead,
  sortRows,
  type TableSortState,
} from '@/components/data-table'
import {
  getRbacErrorMessage,
  mergePostsSearch,
  type PostsSearchParams,
  type StatusFilter,
} from './rbac-helpers'
import { PermissionGuard } from './rbac-shared'
import { useHasPermission } from './use-has-permission'

export function PostsPage({ search }: { search: PostsSearchParams }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:post:list')
  const canCreate = useHasPermission('system:post:create')
  const canUpdate = useHasPermission('system:post:update')
  const canDelete = useHasPermission('system:post:delete')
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
    (next: Partial<PostsSearchParams>) => {
      void navigate({
        to: '/system/posts',
        search: (prev) => mergePostsSearch(prev as PostsSearchParams, next),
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
    post?: PostPublic | null
  }>({ open: false, mode: 'create', post: null })
  const [deleteTarget, setDeleteTarget] = useState<PostPublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const postsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'platform-posts',
      search
    ),
    queryFn: () =>
      listPosts({
        page: search.page ?? 1,
        page_size: search.page_size ?? 20,
        keyword: search.keyword,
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

  const directoryIds = useMemo(
    () => (postsQuery.data?.items ?? []).map((post) => post.id),
    [postsQuery.data?.items]
  )
  const directoryQuery = useDirectoryMetadata(
    actorId,
    currentTenantId,
    'post',
    directoryIds,
    canList
  )
  const sourcesByPost = useMemo(() => {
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
    mutationFn: (postId: string) => deletePost(postId),
    onSuccess: async () => {
      const removedName = deleteTarget?.name ?? ''
      setDeleteTarget(null)
      setDeleteError(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-posts'
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'rbac-all-posts'
          ),
        }),
      ])
      toast.success(t('rbac.posts.deletedToast', { name: removedName }))
    },
    onError: (err) => setDeleteError(getRbacErrorMessage(err, t)),
  })

  const total = postsQuery.data?.total ?? 0
  const rows = useMemo(
    () =>
      sortRows(postsQuery.data?.items ?? [], sorting, (row, key) => {
        if (key === 'name') return row.name
        if (key === 'sort') return row.sort ?? 0
        if (key === 'created_at') return row.created_at ?? ''
        return ''
      }),
    [postsQuery.data?.items, sorting]
  )

  const hasFilters = Boolean(search.keyword || search.status)

  return (
    <PermissionGuard permission='system:post:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('rbac.posts.title')}
          description={t('rbac.posts.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() =>
                  setFormState({ open: true, mode: 'create', post: null })
                }
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('rbac.posts.createButton')}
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
                  placeholder={t('rbac.posts.searchPlaceholder')}
                  aria-label={t('rbac.posts.searchPlaceholder')}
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
                      page: 1,
                    })
                  }}
                >
                  <X className='size-3.5' aria-hidden='true' />
                  {t('tenants.table.resetFilters')}
                </Button>
              )}
            </div>

            {postsQuery.isError && (
              <ErrorBox message={getRbacErrorMessage(postsQuery.error, t)} />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableTableHead
                      label={t('rbac.posts.colName')}
                      sortKey='name'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('rbac.posts.colCode')}</TableHead>
                    <SortableTableHead
                      label={t('rbac.roles.colSort')}
                      sortKey='sort'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('rbac.users.colStatus')}</TableHead>
                    <TableHead>{t('rbac.posts.colRemark')}</TableHead>
                    <SortableTableHead
                      label={t('rbac.users.colCreatedAt')}
                      sortKey='created_at'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead className={listActionHeaderClass}>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {postsQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={7} rowCount={5} />
                  ) : total > 0 && rows.length === 0 && page > 1 ? (
                    <TableRow>
                      <TableCell colSpan={7} className='p-6'>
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
                    rows.map((post) => (
                      <TableRow key={post.id} className='group/row'>
                        <TableCell className='font-medium'>
                          <div className='space-y-1'>
                            <div>{post.name}</div>
                            <DirectorySourceInfo
                              sources={sourcesByPost.get(post.id) ?? []}
                              isLoading={directoryQuery.isLoading}
                              isError={directoryQuery.isError}
                              onRetry={() => void directoryQuery.refetch()}
                              canManageConnections={canManageConnections}
                            />
                          </div>
                        </TableCell>
                        <TableCell className='font-mono text-xs text-muted-foreground'>
                          {post.code}
                        </TableCell>
                        <TableCell className='text-xs text-muted-foreground tabular-nums'>
                          {post.sort ?? 0}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              post.is_active !== false ? 'outline' : 'secondary'
                            }
                            className={cn(
                              post.is_active !== false
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                : ''
                            )}
                          >
                            {post.is_active !== false
                              ? t('tenants.common.enabled')
                              : t('tenants.common.disabled')}
                          </Badge>
                        </TableCell>
                        <TableCell className='max-w-xs truncate text-xs text-muted-foreground'>
                          {post.remark || '—'}
                        </TableCell>
                        <TableCell className='text-xs text-muted-foreground tabular-nums'>
                          {formatShortDate(post.created_at)}
                        </TableCell>
                        <TableCell className={listActionCellClass}>
                          <ListRowActions>
                            {(canUpdate || canDelete) && (
                              <ListRowActionMenu
                                label={t('tenants.table.actions')}
                              >
                                {canUpdate && (
                                  <DropdownMenuItem
                                    onClick={() =>
                                      setFormState({
                                        open: true,
                                        mode: 'edit',
                                        post,
                                      })
                                    }
                                  >
                                    <Pencil
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.common.edit')}
                                  </DropdownMenuItem>
                                )}
                                {canDelete && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      variant='destructive'
                                      onClick={() => {
                                        setDeleteError(null)
                                        setDeleteTarget(post)
                                      }}
                                    >
                                      <Trash2
                                        className='size-4'
                                        aria-hidden='true'
                                      />
                                      {t('tenants.common.delete')}
                                    </DropdownMenuItem>
                                  </>
                                )}
                              </ListRowActionMenu>
                            )}
                          </ListRowActions>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            <TablePager
              page={page}
              pageSize={pageSize}
              total={total}
              disabled={postsQuery.isFetching}
              onPageChange={(nextPage) => updateSearch({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateSearch({ page_size: nextSize, page: 1 })
              }
            />
          </div>
        </section>

        <PostFormDialog
          open={formState.open}
          mode={formState.mode}
          post={formState.post}
          directorySource={
            formState.post
              ? (sourcesByPost.get(formState.post.id)?.[0] ?? null)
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
                {t('rbac.posts.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('rbac.posts.deleteDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError && <ErrorBox message={deleteError} />}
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

function PostFormDialog({
  open,
  mode,
  post,
  directorySource,
  canManageConnections,
  onOpenChange,
}: {
  open: boolean
  mode: 'create' | 'edit'
  post?: PostPublic | null
  directorySource: DirectorySource | null
  canManageConnections: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create'
              ? t('rbac.posts.createTitle')
              : t('rbac.posts.editTitle')}
          </DialogTitle>
        </DialogHeader>
        {open && (
          <PostFormBody
            key={`${mode}-${post?.id ?? 'new'}`}
            mode={mode}
            post={post}
            directorySource={directorySource}
            canManageConnections={canManageConnections}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function PostFormBody({
  mode,
  post,
  directorySource,
  canManageConnections,
  onClose,
}: {
  mode: 'create' | 'edit'
  post?: PostPublic | null
  directorySource: DirectorySource | null
  canManageConnections: boolean
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const [name, setName] = useState(mode === 'edit' ? (post?.name ?? '') : '')
  const [code, setCode] = useState(mode === 'edit' ? (post?.code ?? '') : '')
  const [sort, setSort] = useState(
    mode === 'edit' ? String(post?.sort ?? 0) : '0'
  )
  const [isActive, setIsActive] = useState(
    mode === 'edit' ? post?.is_active !== false : true
  )
  const [remark, setRemark] = useState(
    mode === 'edit' ? (post?.remark ?? '') : ''
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: async () => {
      const parsedSort = Number(sort) || 0
      if (mode === 'create') {
        const payload: PostCreate = {
          name: name.trim(),
          code: code.trim(),
          sort: parsedSort,
          is_active: isActive,
          remark: remark.trim() || null,
        }
        return createPost(payload)
      }
      const payload: PostUpdate = {
        name: name.trim(),
        code: code.trim(),
        sort: parsedSort,
        is_active: isActive,
        remark: remark.trim() || null,
      }
      return updatePost(post!.id, payload)
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-posts'
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'rbac-all-posts'
          ),
        }),
      ])
      toast.success(
        mode === 'create'
          ? t('rbac.posts.createdToast', { name: saved.name })
          : t('rbac.posts.updatedToast', { name: saved.name })
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getRbacErrorMessage(err, t)),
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

      {directorySource && (
        <DirectoryManagedNotice
          source={directorySource}
          canManageConnections={canManageConnections}
        />
      )}

      <div className='space-y-1.5'>
        <Label htmlFor='post-name'>{t('rbac.posts.colName')} *</Label>
        <Input
          id='post-name'
          required
          disabled={Boolean(directorySource)}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='post-code'>{t('rbac.posts.colCode')} *</Label>
          <Input
            id='post-code'
            required
            disabled={Boolean(directorySource)}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className='font-mono'
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='post-sort'>{t('rbac.roles.colSort')}</Label>
          <Input
            id='post-sort'
            type='number'
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          />
        </div>
      </div>

      <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
        <Label htmlFor='post-active' className='text-sm font-normal'>
          {t('tenants.common.enabled')}
        </Label>
        <Switch
          id='post-active'
          disabled={Boolean(directorySource)}
          checked={isActive}
          onCheckedChange={setIsActive}
        />
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='post-remark'>{t('rbac.posts.colRemark')}</Label>
        <Textarea
          id='post-remark'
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
