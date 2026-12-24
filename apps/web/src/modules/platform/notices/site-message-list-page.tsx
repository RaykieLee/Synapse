import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteSiteMessage,
  listSiteMessages,
} from '@/modules/platform/api/notices'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import type { GovernancePageSize } from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  FacetFilter,
  PageHeader,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { toast } from 'sonner'
import type { SiteMessagePublic } from '@/api/generated'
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
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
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
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import { Trash2 } from 'lucide-react'
import { getNoticesErrorMessage, siteMessagesQueryKey } from './notice-helpers'

export function SiteMessageListPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:site-message:list')
  const canDelete = useHasPermission('system:site-message:delete')

  const [keyword, setKeyword] = useState('')
  const [readFilter, setReadFilter] = useState<'' | 'true' | 'false'>('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [deleteTarget, setDeleteTarget] = useState<SiteMessagePublic | null>(
    null
  )
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const messagesQuery = useQuery({
    queryKey: siteMessagesQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      is_read: readFilter === '' ? undefined : readFilter === 'true',
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listSiteMessages({
        keyword: keyword.trim() || undefined,
        is_read: readFilter === '' ? undefined : readFilter === 'true',
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteSiteMessage(deleteTarget!.id),
    onSuccess: async () => {
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: siteMessagesQueryKey(actorId, tenantId),
      })
      toast.success(t('notices.siteMessages.deleted'))
    },
    onError: (error) => setDeleteError(getNoticesErrorMessage(error, t)),
  })

  const items = messagesQuery.data?.items ?? []
  const total = messagesQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:site-message:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('notices.siteMessages.title')}
          description={t('notices.siteMessages.desc')}
          showScopeBadge={false}
        />
        {!canDelete && (
          <p className='text-xs text-muted-foreground'>
            {t('notices.siteMessages.readOnlyHint')}
          </p>
        )}
        {messagesQuery.isError && (
          <ErrorBox message={getNoticesErrorMessage(messagesQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='mb-4 flex flex-col gap-3 sm:flex-row sm:items-center'>
            <input
              className='h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:max-w-xs'
              placeholder={t('notices.siteMessages.searchPlaceholder')}
              aria-label={t('notices.siteMessages.searchPlaceholder')}
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value)
                setPage(1)
              }}
            />
            <FacetFilter
              title={t('notices.siteMessages.filterRead')}
              value={readFilter}
              options={[
                { value: 'true', label: t('notices.messages.read') },
                { value: 'false', label: t('notices.messages.unreadBadge') },
              ]}
              onChange={(value) => {
                setReadFilter(value as '' | 'true' | 'false')
                setPage(1)
              }}
            />
          </div>
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('notices.siteMessages.colTitle')}</TableHead>
                  <TableHead>
                    {t('notices.siteMessages.colRecipient')}
                  </TableHead>
                  <TableHead>{t('notices.siteMessages.colSender')}</TableHead>
                  <TableHead>{t('notices.siteMessages.colTime')}</TableHead>
                  <TableHead>{t('notices.siteMessages.colStatus')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {messagesQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={6} rowCount={5} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className='p-6'>
                      <EmptyState
                        title={
                          keyword || readFilter
                            ? t('tenants.table.emptyFiltered')
                            : t('tenants.table.emptyData')
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((message) => (
                    <TableRow key={message.id} className='group/row'>
                      <TableCell className='max-w-80'>
                        <p
                          className='truncate font-medium'
                          title={message.content}
                        >
                          {message.title}
                        </p>
                      </TableCell>
                      <TableCell className='text-xs'>
                        {message.user_full_name || message.user_email || '—'}
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        {message.sender_name || '—'}
                      </TableCell>
                      <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                        {new Date(message.created_at ?? '').toLocaleString(
                          'zh-CN',
                          {
                            hour12: false,
                          }
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            !message.is_read &&
                              'border-sky-200 bg-sky-50 text-sky-700'
                          )}
                        >
                          {message.is_read
                            ? t('notices.messages.read')
                            : t('notices.messages.unreadBadge')}
                        </Badge>
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {canDelete && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              <DropdownMenuItem
                                variant='destructive'
                                onClick={() => {
                                  setDeleteError(null)
                                  setDeleteTarget(message)
                                }}
                              >
                                <Trash2
                                  className='size-4'
                                  aria-hidden='true'
                                />
                                {t('tenants.common.delete')}
                              </DropdownMenuItem>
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
            disabled={messagesQuery.isFetching}
          />
        </section>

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
                {t('notices.siteMessages.deleteTitle')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('notices.siteMessages.deleteDesc')}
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
