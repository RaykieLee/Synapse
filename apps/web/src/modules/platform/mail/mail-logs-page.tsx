import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { listMailLogs, resendMailLog } from '@/modules/platform/api/mail'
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
import { Eye, Loader2, Send } from 'lucide-react'
import type { MailLogPublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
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
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  getMailErrorMessage,
  MAIL_SEND_STATUSES,
  mailLogsQueryKey,
  mailStatusTone,
} from './mail-helpers'
import { MailLogDetailDialog } from './mail-log-dialog'

export function MailLogsPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:mail-log:list')
  const canResend = useHasPermission('system:mail-log:resend')

  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [detail, setDetail] = useState<MailLogPublic | null>(null)
  const [resendingId, setResendingId] = useState<string | null>(null)

  const logsQuery = useQuery({
    queryKey: mailLogsQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      send_status: statusFilter,
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listMailLogs({
        keyword: keyword.trim() || undefined,
        send_status: statusFilter || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const resendMutation = useMutation({
    mutationFn: (logId: string) => resendMailLog(logId),
    onSuccess: async (log) => {
      await queryClient.invalidateQueries({
        queryKey: mailLogsQueryKey(actorId, tenantId),
      })
      if (log.send_status === 'success') {
        toast.success(t('mail.logs.resent'))
      } else {
        toast.error(t('mail.logs.deliveryFailed'))
      }
      setResendingId(null)
    },
    onError: (error) => {
      setResendingId(null)
      toast.error(getMailErrorMessage(error, t))
    },
  })

  const items = logsQuery.data?.items ?? []
  const total = logsQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:mail-log:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('mail.logs.title')}
          description={t('mail.logs.desc')}
          showScopeBadge={false}
        />
        {!canResend && (
          <p className='text-xs text-muted-foreground'>
            {t('mail.logs.readOnlyHint')}
          </p>
        )}
        {logsQuery.isError && (
          <ErrorBox message={getMailErrorMessage(logsQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='mb-4 flex flex-col gap-3 sm:flex-row sm:items-center'>
            <input
              className='h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:max-w-xs'
              placeholder={t('mail.logs.searchPlaceholder')}
              aria-label={t('mail.logs.searchPlaceholder')}
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value)
                setPage(1)
              }}
            />
            <FacetFilter
              title={t('mail.logs.filterStatus')}
              value={statusFilter}
              options={MAIL_SEND_STATUSES.map((status) => ({
                value: status,
                label: t(`mail.logs.status.${status}`),
              }))}
              onChange={(value) => {
                setStatusFilter(value)
                setPage(1)
              }}
            />
          </div>
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('mail.logs.colTime')}</TableHead>
                  <TableHead>{t('mail.logs.colFrom')}</TableHead>
                  <TableHead>{t('mail.logs.colTo')}</TableHead>
                  <TableHead>{t('mail.logs.colSubject')}</TableHead>
                  <TableHead>{t('mail.logs.colStatus')}</TableHead>
                  <TableHead>{t('mail.logs.colMessage')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logsQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={7} rowCount={5} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className='p-6'>
                      <EmptyState
                        title={
                          keyword || statusFilter
                            ? t('tenants.table.emptyFiltered')
                            : t('tenants.table.emptyData')
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((log) => (
                    <TableRow key={log.id} className='group/row'>
                      <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                        {new Date(log.created_at ?? '').toLocaleString(
                          'zh-CN',
                          {
                            hour12: false,
                          }
                        )}
                      </TableCell>
                      <TableCell className='max-w-52 truncate font-mono text-xs'>
                        {log.from_email}
                      </TableCell>
                      <TableCell className='max-w-52 truncate font-mono text-xs'>
                        {log.to_email}
                      </TableCell>
                      <TableCell className='max-w-64 truncate text-xs'>
                        {log.title}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            mailStatusTone(log.send_status)
                          )}
                        >
                          {t(`mail.logs.status.${log.send_status}`)}
                        </Badge>
                      </TableCell>
                      <TableCell
                        className='max-w-64 truncate text-xs text-muted-foreground'
                        title={log.send_message ?? undefined}
                      >
                        {log.send_message || '—'}
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          <ListIconAction
                            label={t('logs.detail.view')}
                            onClick={() => setDetail(log)}
                          >
                            <Eye className='size-4' aria-hidden='true' />
                          </ListIconAction>
                          {canResend && log.send_status === 'failed' && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              <DropdownMenuItem
                                disabled={resendingId === log.id}
                                onClick={() => {
                                  setResendingId(log.id)
                                  resendMutation.mutate(log.id)
                                }}
                              >
                                {resendingId === log.id ? (
                                  <Loader2
                                    className='size-4 animate-spin'
                                    aria-hidden='true'
                                  />
                                ) : (
                                  <Send
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                )}
                                {t('mail.logs.resend')}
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
            disabled={logsQuery.isFetching}
          />
        </section>

        <MailLogDetailDialog log={detail} onClose={() => setDetail(null)} />
      </div>
    </PermissionGuard>
  )
}
