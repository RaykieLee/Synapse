import { useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronUp, Info, RefreshCw, X } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import type { ManifestCompatibilityReport } from '@/modules/manifest-compatibility'

export function ManifestMismatchBanner({
  report,
}: {
  report: ManifestCompatibilityReport | null
}) {
  const { t } = useI18n()
  const [dismissedDigest, setDismissedDigest] = useState<string | null>(null)
  const [showDetails, setShowDetails] = useState(false)

  if (!report || report.status === 'match') return null
  if (
    report.status === 'soft_drift' &&
    dismissedDigest === report.runtimeDigest
  ) {
    return null
  }

  const isCritical = report.status === 'critical'

  return (
    <div
      role={isCritical ? 'alert' : 'status'}
      className={`border-b px-4 py-2 text-sm ${
        isCritical
          ? 'border-destructive/25 bg-destructive/10 text-destructive'
          : 'border-border bg-muted/60 text-foreground'
      }`}
    >
      <div className='mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2'>
        <div className='flex min-w-0 flex-1 basis-64 items-center gap-2.5'>
          {isCritical ? (
            <AlertTriangle
              className='size-4 shrink-0'
              aria-hidden='true'
            />
          ) : (
            <Info
              className='size-4 shrink-0 text-muted-foreground'
              aria-hidden='true'
            />
          )}
          <div className='min-w-0'>
            <p className='font-medium'>
              {isCritical
                ? t('manifest.criticalTitle')
                : t('manifest.driftTitle')}
            </p>
            <p className='truncate text-xs text-muted-foreground'>
              {isCritical
                ? t('manifest.criticalDesc')
                : t('manifest.driftDesc')}
            </p>
          </div>
        </div>

        <div className='flex shrink-0 items-center gap-1 max-sm:ms-auto'>
          <Button
            type='button'
            size='sm'
            variant='ghost'
            className='h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground'
            aria-expanded={showDetails}
            onClick={() => setShowDetails((prev) => !prev)}
          >
            {t('common.details')}
            {showDetails ? (
              <ChevronUp className='size-3.5' aria-hidden='true' />
            ) : (
              <ChevronDown className='size-3.5' aria-hidden='true' />
            )}
          </Button>
          <Button
            type='button'
            size='sm'
            variant={isCritical ? 'destructive' : 'default'}
            className='h-7 gap-1.5 px-2.5 text-xs'
            onClick={() => window.location.reload()}
          >
            <RefreshCw className='size-3.5' aria-hidden='true' />
            {t('common.reloadApp')}
          </Button>
          {!isCritical && (
            <Button
              type='button'
              size='icon'
              variant='ghost'
              className='size-7 text-muted-foreground hover:text-foreground'
              aria-label={t('common.dismiss')}
              onClick={() => setDismissedDigest(report.runtimeDigest)}
            >
              <X className='size-3.5' aria-hidden='true' />
            </Button>
          )}
        </div>
      </div>

      {showDetails && (
        <div className='mx-auto mt-2 w-full max-w-7xl'>
          <div className='rounded-md border bg-background/80 p-3 font-mono text-xs text-foreground'>
            <ul className='list-disc space-y-0.5 ps-4'>
              {report.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
            <div className='mt-2 grid gap-1 text-[11px] text-muted-foreground sm:grid-cols-2'>
              <span>
                Client: edition={report.compiledEdition}, contract=v
                {report.compiledContractVersion}, rev=
                {report.compiledRevision.slice(0, 8)}
              </span>
              <span>
                Server: edition={report.runtimeEdition}, contract=v
                {report.runtimeContractVersion}, rev=
                {report.runtimeRevision.slice(0, 8)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
