import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteNotice,
  listNotices,
  publishNotice,
  withdrawNotice,
} from '@/modules/platform/api/notices'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  formatShortDate,
  type GovernancePageSize,
} from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  FacetFilter,
  PageHeader,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import {
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type { NoticePublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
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
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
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
  listActionCellClass,
  listActionHeaderClass,
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import { NoticeDialog, closedNoticeForm } from './notice-dialog'
import {
  getNoticesErrorMessage,
  NOTICE_STATUSES,
  noticeStatusTone,
  noticesQueryKey,
  type NoticesSearchParams,
} from './notice-helpers'

export function NoticesPage({
  search,
  onSearchChange,
}: {
  search: NoticesSearchParams
  onSearchChange: (next: NoticesSearchParams) => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:notice:list')
  const canCreate = useHasPermission('system:notice:create')
  const canUpdate = useHasPermission('system:notice:update')
  const canDelete = useHasPermission('system:notice:delete')

  const [keywordInput, setKeywordInput] = useState(search.keyword ?? '')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedNoticeForm)
  const [deleteTarget, setDeleteTarget] = useState<NoticePublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [pendingAction, setPendingAction] = useState<string | null>(null)

  const noticesQuery = useQuery({
    queryKey: noticesQueryKey(actorId, tenantId, {
      ...search,
      page,
      page_size: pageSize,
    }),
    queryFn: () => listNotices({ ...search, page, page_size: pageSize }),
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteNotice(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: noticesQueryKey(actorId, tenantId, {}),
      })
      if (removed) {
        toast.success(t('notices.deleted', { name: removed.title }))
      }
    },
    onError: (error) => setDeleteError(getNoticesErrorMessage(error, t)),
  })

  async function runStatusAction(
    notice: NoticePublic,
    action: 'publish' | 'withdraw'
  ) {
    setPendingAction(`${action}:${notice.id}`)
    try {
      if (action === 'publish') {
        await publishNotice(notice.id)
        toast.success(t('notices.published', { name: notice.title }))
      } else {
        await withdrawNotice(notice.id)
        toast.success(t('notices.withdrawn', { name: notice.title }))
      }
      await queryClient.invalidateQueries({
        queryKey: noticesQueryKey(actorId, tenantId, {}),
      })
    } catch (error) {
      toast.error(getNoticesErrorMessage(error, t))
    } finally {
      setPendingAction(null)
    }
  }

  const items = noticesQuery.data?.items ?? []
  const total = noticesQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:notice:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('notices.title')}
          description={t('notices.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('notices.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('notices.readOnlyHint')}
          </p>
        )}
        {noticesQuery.isError && (
          <ErrorBox message={getNoticesErrorMessage(noticesQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center'>
            <div className='relative w-full sm:max-w-xs'>
              <Search className='pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground' />
              <Input
                className='h-9 ps-9'
                placeholder={t('notices.searchPlaceholder')}
                aria-label={t('notices.searchPlaceholder')}
                value={keywordInput}
                onChange={(event) => {
                  const next = event.target.value
                  setKeywordInput(next)
                  onSearchChange({
                    ...search,
                    keyword: next.trim() || undefined,
                  })
                  setPage(1)
                }}
              />
            </div>
            <FacetFilter
              title={t('notices.filterStatus')}
              value={search.status ?? ''}
              options={NOTICE_STATUSES.map((status) => ({
                value: status,
                label: t(`notices.status.${status}`),
              }))}
              onChange={(value) => {
                onSearchChange({ ...search, status: value || undefined })
                setPage(1)
              }}
            />
            {Boolean(keywordInput || search.keyword || search.status) && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-8 px-2 text-xs'
                onClick={() => {
                  setKeywordInput('')
                  onSearchChange({})
                  setPage(1)
                }}
              >
                <X className='me-1 size-3.5' aria-hidden='true' />
                {t('common.reset')}
              </Button>
            )}
          </div>

          <div className='mt-4 overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('notices.colTitle')}</TableHead>
                  <TableHead>{t('notices.colType')}</TableHead>
                  <TableHead>{t('notices.colPriority')}</TableHead>
                  <TableHead>{t('notices.colStatus')}</TableHead>
                  <TableHead>{t('notices.colPublishedAt')}</TableHead>
                  <TableHead>{t('notices.colUpdated')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {noticesQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={7} rowCount={4} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className='p-6'>
                      <EmptyState
                        title={
                          search.keyword || search.status
                            ? t('tenants.table.emptyFiltered')
                            : t('tenants.table.emptyData')
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((notice) => (
                    <TableRow key={notice.id} className='group/row'>
                      <TableCell className='max-w-80'>
                        <p
                          className='truncate font-medium'
                          title={notice.content}
                        >
                          {notice.title}
                        </p>
                      </TableCell>
                      <TableCell className='text-xs'>{notice.type}</TableCell>
                      <TableCell className='text-muted-foreground tabular-nums'>
                        {notice.priority}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            noticeStatusTone(notice.status)
                          )}
                        >
                          {t(`notices.status.${notice.status}`)}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        {formatShortDate(notice.published_at ?? null)}
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        {formatShortDate(notice.updated_at ?? null)}
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {canUpdate && notice.status === 'draft' && (
                            <ListIconAction
                              label={t('notices.publish')}
                              disabled={Boolean(pendingAction)}
                              onClick={() => runStatusAction(notice, 'publish')}
                            >
                              {pendingAction === `publish:${notice.id}` ? (
                                <Loader2
                                  className='size-4 animate-spin'
                                  aria-hidden='true'
                                />
                              ) : (
                                <Send className='size-4' aria-hidden='true' />
                              )}
                            </ListIconAction>
                          )}
                          {(canUpdate || canDelete) && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              {canUpdate && notice.status === 'published' && (
                                <DropdownMenuItem
                                  disabled={Boolean(pendingAction)}
                                  onClick={() =>
                                    runStatusAction(notice, 'withdraw')
                                  }
                                >
                                  {pendingAction ===
                                  `withdraw:${notice.id}` ? (
                                    <Loader2
                                      className='size-4 animate-spin'
                                      aria-hidden='true'
                                    />
                                  ) : (
                                    <RotateCcw
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                  )}
                                  {t('notices.withdraw')}
                                </DropdownMenuItem>
                              )}
                              {canUpdate && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    setForm({
                                      open: true,
                                      mode: 'edit',
                                      notice,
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
                                      setDeleteTarget(notice)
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
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            disabled={noticesQuery.isFetching}
          />
        </section>

        <NoticeDialog
          form={form}
          onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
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
                {t('notices.deleteTitle', { name: deleteTarget?.title ?? '' })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('notices.deleteDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError && <ErrorBox message={deleteError} />}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='text-destructive-foreground bg-destructive hover:bg-destructive/90'
                disabled={deleteMutation.isPending}
                onClick={(event) => {
                  event.preventDefault()
                  deleteMutation.mutate()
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
