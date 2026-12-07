import type { SmsLogPublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function SmsLogDetailDialog({
  log,
  onClose,
}: {
  log: SmsLogPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const entries = log
    ? [
        { label: t('sms.logs.colTime'), value: log.created_at ?? null },
        { label: t('sms.logs.colMobile'), value: log.mobile },
        {
          label: t('sms.logs.colTemplate'),
          value: log.template_name ?? log.template_code,
        },
        { label: t('sms.logs.colChannel'), value: log.channel_code },
        { label: t('sms.logs.colSendStatus'), value: log.send_status },
        { label: t('sms.logs.colReceiveStatus'), value: log.receive_status },
        { label: t('sms.logs.detailApiTemplate'), value: log.api_template_id },
        { label: t('sms.logs.detailRequest'), value: log.api_request_id },
        { label: t('sms.logs.detailSerial'), value: log.api_serial_no },
        { label: t('sms.logs.detailSendCode'), value: log.api_send_code },
        { label: t('sms.logs.detailSendMessage'), value: log.api_send_message },
        { label: t('sms.logs.detailReceiveCode'), value: log.api_receive_code },
        {
          label: t('sms.logs.detailReceiveMessage'),
          value: log.api_receive_message,
        },
        { label: t('sms.logs.detailParams'), value: log.template_params },
        { label: t('sms.logs.detailContent'), value: log.template_content },
      ]
    : []
  return (
    <Dialog open={Boolean(log)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>{t('sms.logs.detailTitle')}</DialogTitle>
          <DialogDescription className='break-all'>
            {log?.mobile}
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
