import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listOperationLogs } from '@/modules/platform/api/logs'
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
import { Eye, Search, X } from 'lucide-react'
import type { OperationLogPublic } from '@/api/generated'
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
import { OperationLogDetailDialog } from './log-detail-dialog'
import {
  LOG_METHODS,
  type LogMethod,
  type OperationLogsSearchParams,
  formatDuration,
  formatLogDateTime,
  getLogsErrorMessage,
  mergeOperationLogsSearch,
  methodTone,
  operationLogsQueryKey,
  statusCodeBadgeClass,
  toBoundaryIso,
} from './log-helpers'

const COMMON_STATUS_CODES = ['200', '201', '204', '400', '403', '404', '500']

export function OperationLogsPage({
  search = {},
  onSearchChange,
}: {
  search?: OperationLogsSearchParams
  onSearchChange?: (next: OperationLogsSearchParams) => void
}) {
  const { t } = useI18n()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const canList = useHasPermission('system:operation-log:list')

  const [keywordInput, setKeywordInput] = useState(search.keyword ?? '')
  const [fromInput, setFromInput] = useState(search.created_from ?? '')
  const [toInput, setToInput] = useState(search.created_to ?? '')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [detail, setDetail] = useState<OperationLogPublic | null>(null)

  const [localSearch, setLocalSearch] =
    useState<OperationLogsSearchParams>(search)
  const activeSearch = onSearchChange ? search : localSearch
  const applySearch = (next: Partial<OperationLogsSearchParams>) => {
    const merged = mergeOperationLogsSearch(activeSearch, next)
    setPage(1)
    if (onSearchChange) onSearchChange(merged)
    else setLocalSearch(merged)
  }

  const logsQuery = useQuery({
    queryKey: operationLogsQueryKey(actorId, tenantId, {
      ...activeSearch,
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listOperationLogs({
        page,
        page_size: pageSize,
        keyword: activeSearch.keyword,
        method: activeSearch.method,
        status_code: activeSearch.status_code,
        created_from: toBoundaryIso(activeSearch.created_from, 'start'),
        created_to: toBoundaryIso(activeSearch.created_to, 'end'),
      }),
    enabled: canList,
  })

  const items = logsQuery.data?.items ?? []
  const total = logsQuery.data?.total ?? 0
  const hasFilters = Boolean(
    activeSearch.keyword ||
    activeSearch.method ||
    activeSearch.status_code !== undefined ||
    activeSearch.created_from ||
    activeSearch.created_to
  )

  return (
    <PermissionGuard permission='system:operation-log:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('logs.operation.title')}
          description={t('logs.operation.desc')}
          showScopeBadge={false}
        />
        <p className='text-xs text-muted-foreground'>
          {t('logs.readOnlyHint')}
        </p>
        {logsQuery.isError && (
          <ErrorBox message={getLogsErrorMessage(logsQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'>
            <div className='flex flex-1 flex-wrap items-center gap-2'>
              <div className='relative min-w-56 flex-1 sm:max-w-xs'>
                <Search className='pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground' />
                <Input
                  className='h-9 ps-9'
                  placeholder={t('logs.searchPlaceholder')}
                  aria-label={t('logs.searchPlaceholder')}
                  value={keywordInput}
                  onChange={(event) => {
                    const value = event.target.value
                    setKeywordInput(value)
                    applySearch({ keyword: value.trim() || undefined })
                  }}
                />
              </div>
              <FacetFilter
                title={t('logs.filterMethod')}
                value={activeSearch.method ?? ''}
                options={LOG_METHODS.map((method) => ({
                  value: method,
                  label: method,
                }))}
                onChange={(value) =>
                  applySearch({
                    method: (value || undefined) as LogMethod | undefined,
                  })
                }
              />
              <FacetFilter
                title={t('logs.colStatusCode')}
                value={
                  activeSearch.status_code !== undefined
                    ? String(activeSearch.status_code)
                    : ''
                }
                options={COMMON_STATUS_CODES.map((code) => ({
                  value: code,
                  label: code,
                }))}
                onChange={(value) =>
                  applySearch({
                    status_code: value ? Number(value) : undefined,
                  })
                }
              />
            </div>

            <div className='flex flex-wrap items-center gap-2'>
              <Input
                type='date'
                className='h-8 w-36 text-xs'
                aria-label={t('logs.date.from')}
                value={fromInput}
                onChange={(event) => setFromInput(event.target.value)}
              />
              <span className='text-xs text-muted-foreground'>~</span>
              <Input
                type='date'
                className='h-8 w-36 text-xs'
                aria-label={t('logs.date.to')}
                value={toInput}
                onChange={(event) => setToInput(event.target.value)}
              />
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-8 text-xs'
                onClick={() =>
                  applySearch({
                    created_from: fromInput || undefined,
                    created_to: toInput || undefined,
                  })
                }
              >
                {t('logs.date.apply')}
              </Button>
              {hasFilters && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-8 px-2 text-xs'
                  onClick={() => {
                    setKeywordInput('')
                    setFromInput('')
                    setToInput('')
                    applySearch({
                      keyword: undefined,
                      method: undefined,
                      status_code: undefined,
                      created_from: undefined,
                      created_to: undefined,
                    })
                  }}
                >
                  <X className='me-1 size-3.5' aria-hidden='true' />
                  {t('common.reset')}
                </Button>
              )}
            </div>
          </div>

          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('logs.colTime')}</TableHead>
                  <TableHead>{t('logs.colEmail')}</TableHead>
                  <TableHead>{t('logs.colModule')}</TableHead>
                  <TableHead>{t('logs.colAction')}</TableHead>
                  <TableHead>{t('logs.colMethod')}</TableHead>
                  <TableHead>{t('logs.colPath')}</TableHead>
                  <TableHead>{t('logs.colStatusCode')}</TableHead>
                  <TableHead>{t('logs.colDuration')}</TableHead>
                  <TableHead className='sticky end-0 bg-card text-end @4xl/content:static'>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logsQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={9} rowCount={5} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className='p-6'>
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
                  items.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className='text-xs whitespace-nowrap text-muted-foreground tabular-nums'>
                        {formatLogDateTime(log.created_at)}
                      </TableCell>
                      <TableCell className='max-w-44 truncate font-mono text-xs'>
                        {log.email || '—'}
                      </TableCell>
                      <TableCell className='text-xs'>{log.module}</TableCell>
                      <TableCell className='max-w-40 truncate text-xs text-muted-foreground'>
                        {log.action}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-mono text-xs',
                            methodTone(log.method)
                          )}
                        >
                          {log.method}
                        </Badge>
                      </TableCell>
                      <TableCell
                        className='max-w-56 truncate font-mono text-xs text-muted-foreground'
                        title={log.path}
                      >
                        {log.path}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-mono text-xs tabular-nums',
                            statusCodeBadgeClass(log.status_code)
                          )}
                        >
                          {log.status_code}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-xs whitespace-nowrap text-muted-foreground tabular-nums'>
                        {formatDuration(log.duration_ms)}
                      </TableCell>
                      <TableCell className='sticky end-0 bg-card text-end @4xl/content:static'>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          aria-label={t('logs.detail.view')}
                          title={t('logs.detail.view')}
                          className='h-8 px-2 text-xs'
                          onClick={() => setDetail(log)}
                        >
                          <Eye className='size-4' aria-hidden='true' />
                          <span className='hidden @4xl/content:inline'>{t('logs.detail.view')}</span>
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

        <OperationLogDetailDialog
          log={detail}
          onClose={() => setDetail(null)}
        />
      </div>
    </PermissionGuard>
  )
}
