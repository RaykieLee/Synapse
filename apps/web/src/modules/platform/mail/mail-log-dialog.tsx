import type { MailLogPublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function MailLogDetailDialog({
  log,
  onClose,
}: {
  log: MailLogPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const entries = log
    ? [
        { label: t('mail.logs.colTime'), value: log.created_at ?? null },
        {
          label: t('mail.logs.colFrom'),
          value: `${log.from_name ?? ''} <${log.from_email}>`,
        },
        { label: t('mail.logs.colTo'), value: log.to_email },
        { label: t('mail.logs.colSubject'), value: log.title },
        { label: t('mail.logs.colStatus'), value: log.send_status },
        { label: t('mail.logs.detailMessageId'), value: log.message_id },
        { label: t('mail.logs.detailSendCode'), value: log.send_code },
        { label: t('mail.logs.detailSendMessage'), value: log.send_message },
        { label: t('mail.logs.detailParams'), value: log.template_params },
        { label: t('mail.logs.detailContent'), value: log.content },
      ]
    : []
  return (
    <Dialog open={Boolean(log)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>{t('mail.logs.detailTitle')}</DialogTitle>
          <DialogDescription className='break-all'>
            {log?.title}
          </DialogDescription>
        </DialogHeader>
        <dl className='min-w-0 space-y-3'>
          {entries.map((entry) => (
            <div
              key={entry.label}
              className='grid gap-1 border-b pb-3 last:border-b-0 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-3'
            >
              <dt className='text-xs font-medium text-muted-foreground'>
                {entry.label}
              </dt>
              <dd className='min-w-0 text-sm'>
                {entry.value ? (
                  <pre className='min-w-0 overflow-x-auto font-mono text-xs break-all whitespace-pre-wrap'>
                    {entry.value}
                  </pre>
                ) : (
                  <span className='text-muted-foreground'>—</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}
