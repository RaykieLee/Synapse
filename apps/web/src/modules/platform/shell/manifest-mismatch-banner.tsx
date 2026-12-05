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
      className={`border-b px-4 py-2.5 text-sm ${
        isCritical
          ? 'border-destructive/30 bg-destructive/10 text-destructive'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
      }`}
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex min-w-0 items-start gap-2'>
          {isCritical ? (
            <AlertTriangle
              className='mt-0.5 size-4 shrink-0'
              aria-hidden='true'
            />
          ) : (
            <Info className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
          )}
          <div className='min-w-0'>
            <p className='font-medium'>
              {isCritical
                ? t('manifest.criticalTitle')
                : t('manifest.driftTitle')}
            </p>
            <p className='text-xs opacity-90'>
              {isCritical
                ? t('manifest.criticalDesc')
                : t('manifest.driftDesc')}
            </p>
          </div>
        </div>

        <div className='flex items-center gap-1.5'>
          <Button
            type='button'
            size='sm'
            variant='ghost'
            className='h-8 px-2 text-xs'
            aria-expanded={showDetails}
            onClick={() => setShowDetails((prev) => !prev)}
          >
            {t('common.details')}
            {showDetails ? (
              <ChevronUp className='ms-1 size-3.5' aria-hidden='true' />
            ) : (
              <ChevronDown className='ms-1 size-3.5' aria-hidden='true' />
            )}
          </Button>
          <Button
            type='button'
            size='sm'
            variant={isCritical ? 'destructive' : 'outline'}
            className='h-8'
            onClick={() => window.location.reload()}
          >
            <RefreshCw className='me-1.5 size-3.5' aria-hidden='true' />
            {t('common.reloadApp')}
          </Button>
          {!isCritical && (
            <Button
              type='button'
              size='icon'
              variant='ghost'
              className='h-8 w-8'
              aria-label={t('common.dismiss')}
              onClick={() => setDismissedDigest(report.runtimeDigest)}
            >
              <X className='size-4' aria-hidden='true' />
            </Button>
          )}
        </div>
      </div>

      {showDetails && (
        <div className='mt-2 rounded-md border bg-background/80 p-2.5 font-mono text-xs text-foreground'>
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
      )}
    </div>
  )
}
