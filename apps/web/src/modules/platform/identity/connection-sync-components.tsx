import { useMemo, type ReactNode } from 'react'
import type { SyncRun, SyncRunItem } from '@/modules/platform/api/identity'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { ArrowLeft, ArrowRight, CheckCircle2, CircleAlert } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTableSkeletonRows } from '@/components/data-table'

export function getDisplayStatus(
  status: string,
  t: (key: string) => string
): string {
  const key = `identity.sync.status.${status}`
  const translated = t(key)
  return translated === key ? status : translated
}

export function statusVariant(
  status: string
): 'outline' | 'secondary' | 'destructive' {
  if (status === 'failed' || status === 'conflict') return 'destructive'
  if (status === 'running' || status === 'queued' || status === 'pending')
    return 'secondary'
  return 'outline'
}

function parseStats(
  stats: Record<string, unknown> | null | undefined,
  key: string
): number {
  if (!stats) return 0
  const plural = `${key}s`
  const value = stats[key] ?? stats[plural]
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function runSummary(run: SyncRun) {
  const stats = run.stats_json ?? {}
  return {
    objects: parseStats(stats, 'objects'),
    applied: parseStats(stats, 'applied'),
    pending: parseStats(stats, 'pending'),
    skipped: parseStats(stats, 'skipped'),
    failed: parseStats(stats, 'failed'),
    created: parseStats(stats, 'created'),
    updated: parseStats(stats, 'updated'),
    disabled: parseStats(stats, 'disabled'),
    conflicts: parseStats(stats, 'conflicts'),
  }
}

export function isPreviewReady(run: SyncRun | undefined): boolean {
  return Boolean(
    run && run.mode === 'preview' && run.status === 'preview_ready'
  )
}

function translateWithFallback(
  t: (key: string) => string,
  prefix: string,
  raw: string
): string {
  const key = `${prefix}.${raw}`
  const translated = t(key)
  return translated === key ? raw : translated
}

export function InfoCard({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children?: ReactNode
}) {
  return (
    <Card>
      <CardHeader className='pb-3'>
        <CardTitle className='text-base'>{title}</CardTitle>
        {description && (
          <CardDescription className='break-all'>{description}</CardDescription>
        )}
      </CardHeader>
      {children && <CardContent className='space-y-3'>{children}</CardContent>}
    </Card>
  )
}

export function SectionHeading({
  title,
  note,
}: {
  title: string
  note?: string
}) {
  return (
    <div>
      <h2 className='font-semibold'>{title}</h2>
      {note && <p className='mt-1 text-sm text-muted-foreground'>{note}</p>}
    </div>
  )
}

export function DefinitionGrid({
  values,
}: {
  values: Array<[string, string | null | undefined]>
}) {
  return (
    <dl className='grid gap-x-6 gap-y-4 sm:grid-cols-2'>
      {values.map(([label, value]) => (
        <div key={label} className='min-w-0'>
          <dt className='text-xs text-muted-foreground'>{label}</dt>
          <dd className='mt-1 text-sm break-all'>{value || '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ClaimMappingCard({
  mapping,
}: {
  mapping: Record<string, unknown>
}) {
  const { t } = useI18n()
  const entries = useMemo(() => Object.entries(mapping ?? {}), [mapping])
  return (
    <section className='space-y-2'>
      <h3 className='text-sm font-medium'>{t('identity.form.claimMapping')}</h3>
      {entries.length ? (
        <dl className='grid gap-2 sm:grid-cols-2'>
          {entries.map(([key, value]) => (
            <div key={key} className='rounded-md border p-2'>
              <dt className='font-mono text-xs text-muted-foreground'>{key}</dt>
              <dd className='text-sm break-all'>
                {typeof value === 'string' ? value : JSON.stringify(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className='text-sm text-muted-foreground'>—</p>
      )}
    </section>
  )
}

export function CapabilitySummary({
  enabled,
  label,
  result,
}: {
  enabled: boolean
  label: string
  result?: { ok: boolean; code: string; message: string }
}) {
  const { t } = useI18n()
  return (
    <div className='flex flex-wrap items-start justify-between gap-2 border-b pb-2 last:border-0'>
      <span className='text-sm'>
        {label}:{' '}
        {enabled
          ? t('identity.connections.enabled')
          : t('identity.connections.disabled')}
      </span>
      {result && (
        <span
          className={cn(
            'inline-flex items-center gap-1 text-xs',
            result.ok
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-destructive'
          )}
          role='status'
        >
          {result.ok ? (
            <CheckCircle2 className='size-4' aria-hidden='true' />
          ) : (
            <CircleAlert className='size-4' aria-hidden='true' />
          )}
          {result.message || result.code}
        </span>
      )}
    </div>
  )
}

export function StatsSummary({
  summary,
  t,
}: {
  summary: ReturnType<typeof runSummary>
  t: (key: string) => string
}) {
  const labels: Array<[keyof typeof summary, string, string?]> = [
    ['objects', 'objects'],
    ['created', 'created'],
    ['updated', 'updated'],
    ['disabled', 'disabled'],
    ['conflicts', 'conflicts', 'text-amber-700 dark:text-amber-300'],
    ['applied', 'applied', 'text-emerald-700 dark:text-emerald-300'],
    ['pending', 'pending'],
    ['skipped', 'skipped'],
    ['failed', 'failed', 'text-destructive'],
  ]
  return (
    <dl className='grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5'>
      {labels.map(([key, label, accent]) => (
        <div key={key} className='rounded-md bg-muted/40 p-2.5'>
          <dt className='text-xs text-muted-foreground'>
            {t(`identity.sync.stats.${label}`)}
          </dt>
          <dd
            className={cn(
              'mt-1 text-lg font-semibold tabular-nums',
              summary[key] > 0 && accent
            )}
          >
            {summary[key]}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function SyncItemsTable({
  items,
  loading,
  error,
  t,
}: {
  items: SyncRunItem[]
  loading: boolean
  error: boolean
  t: (key: string) => string
}) {
  if (error) return <ErrorBox message={t('identity.sync.loadFailed')} />
  if (!loading && items.length === 0) {
    return (
      <p className='rounded-md bg-muted/30 p-3 text-sm text-muted-foreground'>
        {t('identity.sync.noItems')}
      </p>
    )
  }

  return (
    <div className='overflow-x-auto rounded-lg border'>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('identity.sync.item.type')}</TableHead>
            <TableHead>{t('identity.sync.item.external')}</TableHead>
            <TableHead>{t('identity.sync.item.action')}</TableHead>
            <TableHead>{t('identity.sync.item.status')}</TableHead>
            <TableHead>{t('identity.sync.item.reason')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <DataTableSkeletonRows columnCount={5} rowCount={4} />
          ) : (
            items.map((item, index) => (
              <TableRow
                key={`${item.object_type}:${item.external_id}:${index}`}
              >
                <TableCell className='whitespace-nowrap'>
                  {translateWithFallback(
                    t,
                    'identity.sync.objectType',
                    item.object_type
                  )}
                </TableCell>
                <TableCell className='max-w-64'>
                  <div className='truncate font-medium'>
                    {item.display_name || item.external_id}
                  </div>
                  <div className='truncate font-mono text-xs text-muted-foreground'>
                    {item.external_id}
                  </div>
                </TableCell>
                <TableCell className='whitespace-nowrap'>
                  {translateWithFallback(
                    t,
                    'identity.sync.action',
                    item.action
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={statusVariant(item.status)}>
                    {translateWithFallback(
                      t,
                      'identity.sync.itemStatus',
                      item.status
                    )}
                  </Badge>
                </TableCell>
                <TableCell className='max-w-64 text-muted-foreground'>
                  {item.reason_code === 'EMAIL_MISSING'
                    ? t('identity.sync.item.emailMissing')
                    : item.reason_code || item.message || '—'}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}

export function PageControls({
  page,
  pages,
  onPage,
  t,
}: {
  page: number
  pages: number
  onPage: (page: number) => void
  t: (key: string, params?: Record<string, string | number>) => string
}) {
  return (
    <nav
      className='flex flex-wrap items-center justify-between gap-2'
      aria-label={t('identity.sync.items')}
    >
      <p className='text-sm text-muted-foreground'>
        {t('identity.connections.page', { page, pages })}
      </p>
      <div className='flex gap-2'>
        <Button
          variant='outline'
          size='sm'
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ArrowLeft className='me-1 size-4' aria-hidden='true' />
          {t('identity.connections.previous')}
        </Button>
        <Button
          variant='outline'
          size='sm'
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          {t('identity.connections.next')}
          <ArrowRight className='ms-1 size-4' aria-hidden='true' />
        </Button>
      </div>
    </nav>
  )
}
