import type { LoginLogPublic, OperationLogPublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  formatDuration,
  formatLogDateTime,
  methodTone,
  statusCodeBadgeClass,
} from './log-helpers'

type DetailEntry = {
  label: string
  value: string | null | undefined
  mono?: boolean
}

function DetailList({ entries }: { entries: DetailEntry[] }) {
  return (
    <dl className='min-w-0 space-y-3'>
      {entries.map((entry) => (
        <div
          key={entry.label}
          className='grid gap-1 border-b pb-3 last:border-b-0 sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-3'
        >
          <dt className='text-xs font-medium text-muted-foreground'>
            {entry.label}
          </dt>
          <dd className='min-w-0 text-sm'>
            {entry.value ? (
              <pre
                className={cn(
                  'min-w-0 overflow-x-auto text-xs break-all whitespace-pre-wrap',
                  entry.mono && 'font-mono'
                )}
              >
                {entry.value}
              </pre>
            ) : (
              <span className='text-muted-foreground'>—</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function LoginLogDetailDialog({
  log,
  onClose,
}: {
  log: LoginLogPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const entries: DetailEntry[] = log
    ? [
        { label: t('logs.colTime'), value: formatLogDateTime(log.created_at) },
        { label: t('logs.detail.userId'), value: log.user_id, mono: true },
        { label: t('logs.colEmail'), value: log.email, mono: true },
        { label: t('logs.colIp'), value: log.ip, mono: true },
        {
          label: t('logs.colStatus'),
          value:
            log.status === 'success'
              ? t('logs.status.success')
              : log.status === 'failure'
                ? t('logs.status.failure')
                : t('logs.status.unknown'),
        },
        { label: t('logs.detail.failureReason'), value: log.failure_reason },
        {
          label: t('logs.detail.userAgent'),
          value: log.user_agent,
          mono: true,
        },
      ]
    : []

  return (
    <Dialog open={Boolean(log)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>{t('logs.detail.title')}</DialogTitle>
          <DialogDescription className='truncate font-mono text-xs'>
            {log?.email || log?.ip || log?.id}
          </DialogDescription>
        </DialogHeader>
        <DetailList entries={entries} />
      </DialogContent>
    </Dialog>
  )
}

export function OperationLogDetailDialog({
  log,
  onClose,
}: {
  log: OperationLogPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const entries: DetailEntry[] = log
    ? [
        { label: t('logs.colTime'), value: formatLogDateTime(log.created_at) },
        { label: t('logs.detail.userId'), value: log.user_id, mono: true },
        { label: t('logs.colEmail'), value: log.email, mono: true },
        { label: t('logs.colModule'), value: log.module },
        { label: t('logs.colAction'), value: log.action },
        { label: t('logs.colPath'), value: log.path, mono: true },
        {
          label: t('logs.colDuration'),
          value: formatDuration(log.duration_ms),
        },
        { label: t('logs.colIp'), value: log.ip, mono: true },
        {
          label: t('logs.detail.userAgent'),
          value: log.user_agent,
          mono: true,
        },
        {
          label: t('logs.detail.requestSummary'),
          value: log.request_summary,
          mono: true,
        },
        {
          label: t('logs.detail.responseSummary'),
          value: log.response_summary,
          mono: true,
        },
      ]
    : []

  return (
    <Dialog open={Boolean(log)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>{t('logs.detail.title')}</DialogTitle>
          {log && (
            <DialogDescription className='flex min-w-0 flex-wrap items-center gap-2 pt-1'>
              <Badge
                variant='outline'
                className={cn('font-mono text-xs', methodTone(log.method))}
              >
                {log.method}
              </Badge>
              <Badge
                variant='outline'
                className={cn(
                  'font-mono text-xs tabular-nums',
                  statusCodeBadgeClass(log.status_code)
                )}
              >
                {log.status_code}
              </Badge>
              <span className='min-w-0 truncate font-mono text-xs'>
                {log.path}
              </span>
            </DialogDescription>
          )}
        </DialogHeader>
        <DetailList entries={entries} />
      </DialogContent>
    </Dialog>
  )
}
