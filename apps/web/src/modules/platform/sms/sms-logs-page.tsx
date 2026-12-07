import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listSmsLogs } from '@/modules/platform/api/sms'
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
import type { SmsLogPublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
  getSmsErrorMessage,
  smsLogsQueryKey,
  smsStatusTone,
} from './sms-helpers'
import { SmsLogDetailDialog } from './sms-log-dialog'

const SMS_SEND_STATUSES = ['success', 'failed', 'pending'] as const

export function SmsLogsPage() {
  const { t } = useI18n()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const canList = useHasPermission('system:sms-log:list')

  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [detail, setDetail] = useState<SmsLogPublic | null>(null)

  const logsQuery = useQuery({
    queryKey: smsLogsQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      send_status: statusFilter,
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listSmsLogs({
        keyword: keyword.trim() || undefined,
        send_status: statusFilter || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const items = logsQuery.data?.items ?? []
  const total = logsQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:sms-log:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('sms.logs.title')}
          description={t('sms.logs.desc')}
          showScopeBadge={false}
        />
        <p className='text-xs text-muted-foreground'>
          {t('sms.logs.readOnlyHint')}
        </p>
        {logsQuery.isError && (
          <ErrorBox message={getSmsErrorMessage(logsQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='mb-4 flex flex-col gap-3 sm:flex-row sm:items-center'>
            <Input
              className='h-9 sm:max-w-xs'
              placeholder={t('sms.logs.searchPlaceholder')}
              aria-label={t('sms.logs.searchPlaceholder')}
              value={keyword}
              onChange={(event) => {
                setKeyword(event.target.value)
                setPage(1)
              }}
            />
            <FacetFilter
              title={t('sms.logs.filterSendStatus')}
              value={statusFilter}
              options={SMS_SEND_STATUSES.map((status) => ({
                value: status,
                label: t(`sms.logs.status.${status}`),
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
                  <TableHead>{t('sms.logs.colTime')}</TableHead>
                  <TableHead>{t('sms.logs.colMobile')}</TableHead>
                  <TableHead>{t('sms.logs.colTemplate')}</TableHead>
                  <TableHead>{t('sms.logs.colChannel')}</TableHead>
                  <TableHead>{t('sms.logs.colSendStatus')}</TableHead>
                  <TableHead>{t('sms.logs.colReceiveStatus')}</TableHead>
                  <TableHead className='text-end'>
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
                    <TableRow key={log.id}>
                      <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                        {new Date(log.created_at ?? '').toLocaleString(
                          'zh-CN',
                          {
                            hour12: false,
                          }
                        )}
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {log.mobile}
                      </TableCell>
                      <TableCell className='max-w-48 truncate text-xs'>
                        {log.template_name || log.template_code || '—'}
                      </TableCell>
                      <TableCell className='font-mono text-xs text-muted-foreground'>
                        {log.channel_code || '—'}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            smsStatusTone(log.send_status)
                          )}
                        >
                          {log.send_status &&
                          (SMS_SEND_STATUSES as readonly string[]).includes(
                            log.send_status
                          )
                            ? t(`sms.logs.status.${log.send_status}`)
                            : log.send_status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            smsStatusTone(log.receive_status)
                          )}
                        >
                          {log.receive_status}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-end'>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='h-8 px-2 text-xs'
                          onClick={() => setDetail(log)}
                        >
                          {t('logs.detail.view')}
                        </Button>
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

        <SmsLogDetailDialog log={detail} onClose={() => setDetail(null)} />
      </div>
    </PermissionGuard>
  )
}
