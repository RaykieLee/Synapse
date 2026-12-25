import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  listMyMessages,
  markAllMessagesRead,
  markMessageRead,
} from '@/modules/platform/api/notices'
import type { GovernancePageSize } from '@/modules/platform/tenants/tenant-helpers'
import {
  ErrorBox,
  PageHeader,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { CheckCheck, Eye } from 'lucide-react'
import { toast } from 'sonner'
import type { UserMessagePublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { getNoticesErrorMessage, myMessagesQueryKey } from './notice-helpers'

export function PersonalMessagesPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [detailMessage, setDetailMessage] = useState<UserMessagePublic | null>(
    null
  )

  const messagesQuery = useQuery({
    queryKey: myMessagesQueryKey(actorId, tenantId, {
      page,
      page_size: pageSize,
      is_read: unreadOnly ? false : undefined,
    }),
    queryFn: () =>
      listMyMessages({
        page,
        page_size: pageSize,
        is_read: unreadOnly ? false : undefined,
      }),
  })

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: myMessagesQueryKey(actorId, tenantId, {}),
    })
    await queryClient.invalidateQueries({
      queryKey: [
        'synapse',
        actorId ?? 'anonymous',
        tenantId ?? 'global',
        'unread-count',
      ],
    })
  }

  const markReadMutation = useMutation({
    mutationFn: (messageId: string) => markMessageRead(messageId),
    onSuccess: invalidate,
    onError: (error) => {
      toast.error(getNoticesErrorMessage(error, t))
    },
  })

  const markAllMutation = useMutation({
    mutationFn: () => markAllMessagesRead(),
    onSuccess: async () => {
      await invalidate()
      toast.success(t('notices.messages.allRead'))
    },
    onError: (error) => {
      toast.error(getNoticesErrorMessage(error, t))
    },
  })

  const items = messagesQuery.data?.items ?? []
  const total = messagesQuery.data?.total ?? 0

  return (
    <div className='space-y-6'>
      <PageHeader
        title={t('notices.messages.title')}
        description={t('notices.messages.desc')}
        showScopeBadge={false}
        actions={
          <Button
            type='button'
            size='sm'
            variant='outline'
            disabled={markAllMutation.isPending || items.length === 0}
            onClick={() => markAllMutation.mutate()}
          >
            {t('notices.messages.markAllRead')}
          </Button>
        }
      />
      {messagesQuery.isError && (
        <ErrorBox message={getNoticesErrorMessage(messagesQuery.error, t)} />
      )}

      <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
        <div className='mb-4 flex items-center gap-3'>
          <Button
            type='button'
            size='sm'
            variant={unreadOnly ? 'default' : 'outline'}
            onClick={() => {
              setUnreadOnly((value) => !value)
              setPage(1)
            }}
          >
            {t('notices.messages.filterUnread')}
          </Button>
          <span className='text-xs text-muted-foreground'>
            {t('notices.messages.unread', {
              count: unreadOnly
                ? total
                : items.filter((item) => !item.is_read).length,
            })}
          </span>
        </div>
        <div className='overflow-x-auto rounded-lg border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('notices.messages.colStatus')}</TableHead>
                <TableHead>{t('notices.messages.colTitle')}</TableHead>
                <TableHead>{t('notices.messages.colSender')}</TableHead>
                <TableHead>{t('notices.messages.colType')}</TableHead>
                <TableHead>{t('notices.messages.colTime')}</TableHead>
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
                    <p className='p-6 text-center text-sm text-muted-foreground'>
                      {t('tenants.table.emptyData')}
                    </p>
                  </TableCell>
                </TableRow>
              ) : (
                items.map((message) => (
                  <TableRow key={message.id} className='group/row'>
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
                    <TableCell className='max-w-96'>
                      <p
                        className={cn(
                          'line-clamp-1 text-sm',
                          !message.is_read && 'font-medium'
                        )}
                      >
                        {message.title}
                      </p>
                      <p className='truncate text-xs text-muted-foreground'>
                        {message.content}
                      </p>
                    </TableCell>
                    <TableCell className='text-xs text-muted-foreground'>
                      {message.sender_name || '—'}
                    </TableCell>
                    <TableCell className='text-xs'>{message.type}</TableCell>
                    <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                      {new Date(message.created_at ?? '').toLocaleString(
                        'zh-CN',
                        {
                          hour12: false,
                        }
                      )}
                    </TableCell>
                    <TableCell className={listActionCellClass}>
                      <ListRowActions>
                        <ListIconAction
                          label={t('logs.detail.view')}
                          onClick={() => setDetailMessage(message)}
                        >
                          <Eye className='size-4' aria-hidden='true' />
                        </ListIconAction>
                        {!message.is_read && (
                          <ListRowActionMenu
                            label={t('tenants.table.actions')}
                          >
                            <DropdownMenuItem
                              disabled={markReadMutation.isPending}
                              onClick={() =>
                                markReadMutation.mutate(message.id)
                              }
                            >
                              <CheckCheck
                                className='size-4'
                                aria-hidden='true'
                              />
                              {t('notices.messages.markRead')}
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

      <Dialog
        open={Boolean(detailMessage)}
        onOpenChange={(open) => !open && setDetailMessage(null)}
      >
        <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-xl'>
          {(() => {
            const liveDetail = detailMessage
              ? (items.find((item) => item.id === detailMessage.id) ??
                detailMessage)
              : null
            if (!liveDetail) return null
            return (
              <>
                <DialogHeader className='min-w-0'>
                  <DialogTitle className='break-words'>
                    {liveDetail.title}
                  </DialogTitle>
                  <DialogDescription className='flex flex-wrap items-center gap-2 pt-1 text-xs'>
                    <span>{liveDetail.sender_name || '—'}</span>
                    <span>·</span>
                    <span>{liveDetail.type}</span>
                    <span>·</span>
                    <span>
                      {new Date(liveDetail.created_at ?? '').toLocaleString(
                        'zh-CN',
                        { hour12: false }
                      )}
                    </span>
                  </DialogDescription>
                </DialogHeader>
                <div className='min-w-0 rounded-lg border bg-muted/20 p-4 text-sm leading-relaxed break-words whitespace-pre-wrap'>
                  {liveDetail.content}
                </div>
                <DialogFooter>
                  {!liveDetail.is_read && (
                    <Button
                      type='button'
                      variant='outline'
                      disabled={markReadMutation.isPending}
                      onClick={() => markReadMutation.mutate(liveDetail.id)}
                    >
                      {t('notices.messages.markRead')}
                    </Button>
                  )}
                  <Button type='button' onClick={() => setDetailMessage(null)}>
                    {t('common.close')}
                  </Button>
                </DialogFooter>
              </>
            )
          })()}
        </DialogContent>
      </Dialog>
    </div>
  )
}
