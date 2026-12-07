import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import type { DirectorySource } from '@/modules/platform/api/directory'
import { ArrowUpRight, RefreshCw } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export function DirectorySourceInfo({
  sources,
  isLoading,
  isError,
  onRetry,
  canManageConnections,
}: {
  sources: DirectorySource[]
  isLoading: boolean
  isError: boolean
  onRetry: () => void
  canManageConnections: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)

  if (isLoading) {
    return (
      <Badge
        variant='outline'
        role='status'
        className='h-5 max-w-full truncate px-1.5 text-[11px] font-normal'
      >
        {t('directory.loading')}
      </Badge>
    )
  }

  if (isError) {
    return (
      <Button
        type='button'
        variant='link'
        size='sm'
        className='h-auto min-h-6 p-0 text-start text-[11px] whitespace-normal text-destructive'
        onClick={onRetry}
        aria-label={t('directory.retry')}
      >
        <RefreshCw className='me-1 size-3 shrink-0' aria-hidden='true' />
        {t('directory.loadFailed')} · {t('common.retry')}
      </Button>
    )
  }

  if (sources.length === 0) {
    return (
      <Badge
        variant='outline'
        className='h-5 px-1.5 text-[11px] font-normal text-muted-foreground'
      >
        {t('directory.noSource')}
      </Badge>
    )
  }

  return (
    <>
      <Button
        type='button'
        variant='outline'
        size='sm'
        className='h-6 max-w-full gap-1 px-2 text-[11px] font-normal'
        onClick={() => setOpen(true)}
        aria-haspopup='dialog'
      >
        {t('directory.source')} · {sources.length}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='max-h-[90vh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{t('directory.details')}</DialogTitle>
            <DialogDescription>{t('directory.readOnly')}</DialogDescription>
          </DialogHeader>
          <div className='space-y-3'>
            {sources.map((source) => (
              <DirectorySourceCard
                key={source.id}
                source={source}
                canManageConnections={canManageConnections}
              />
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function DirectoryManagedNotice({
  source,
  canManageConnections,
}: {
  source: DirectorySource | null
  canManageConnections: boolean
}) {
  const { t } = useI18n()
  return (
    <div className='space-y-2 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100'>
      <p>
        {source
          ? t('directory.managedFields', { name: source.connection_name })
          : t('directory.managedFieldsGeneric')}
      </p>
      <p className='text-xs text-muted-foreground'>
        {t('directory.managedReason')}
      </p>
      {source && canManageConnections && (
        <Button
          asChild
          type='button'
          variant='link'
          size='sm'
          className='h-auto p-0'
        >
          <Link
            to='/system/social/clients/$connectionId'
            params={{ connectionId: source.connection_id }}
          >
            {t('directory.openConnection')}
            <ArrowUpRight className='ms-1 size-3.5' aria-hidden='true' />
          </Link>
        </Button>
      )}
    </div>
  )
}

export function DirectorySourceCard({
  source,
  canManageConnections,
}: {
  source: DirectorySource
  canManageConnections: boolean
}) {
  const { t, locale } = useI18n()
  const lastSeen = source.last_seen_at
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(source.last_seen_at))
    : '—'

  return (
    <section className='min-w-0 space-y-2 rounded-md border p-3'>
      <div className='flex flex-wrap items-start justify-between gap-2'>
        <div className='min-w-0'>
          <h3 className='text-sm font-medium break-words'>
            {source.connection_name}
          </h3>
          <p className='mt-1 font-mono text-xs break-all text-muted-foreground'>
            {t('directory.externalCode')}:{' '}
            {source.user_no || source.external_id}
          </p>
        </div>
        <Badge variant={source.external_enabled ? 'outline' : 'secondary'}>
          {source.external_enabled
            ? t('directory.enabled')
            : t('directory.disabled')}
        </Badge>
      </div>
      <dl className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs'>
        <dt className='text-muted-foreground'>{t('directory.status')}</dt>
        <dd className='break-words'>{source.status || '—'}</dd>
        <dt className='text-muted-foreground'>{t('directory.lastSeen')}</dt>
        <dd className='break-words'>{lastSeen}</dd>
      </dl>
      {canManageConnections && (
        <Button
          asChild
          type='button'
          variant='link'
          size='sm'
          className='h-auto p-0'
        >
          <Link
            to='/system/social/clients/$connectionId'
            params={{ connectionId: source.connection_id }}
          >
            {t('directory.openConnection')}
            <ArrowUpRight className='ms-1 size-3.5' aria-hidden='true' />
          </Link>
        </Button>
      )}
    </section>
  )
}
