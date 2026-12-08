import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { ExternalLink } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'

export function SupervisionPage({
  workspaceId,
  view,
}: {
  workspaceId: string
  view: 'board' | 'panel'
}) {
  const { t } = useI18n()
  const workspace = useActiveWorkspace()
  const appUrl = `/supervision/index.html?workspace=${encodeURIComponent(
    workspaceId
  )}#${view}`

  return (
    <section
      aria-label={t('supervision.workspaceLabel', {
        workspace: workspace?.name ?? '工作空间',
      })}
      className='-mx-4 -my-6 flex min-h-[calc(100svh-9rem)] min-w-0 flex-col overflow-hidden border-y bg-background sm:-mx-6 lg:-mx-8'
    >
      <div className='flex items-center justify-between gap-3 border-b px-4 py-2 sm:px-6'>
        <p className='min-w-0 truncate text-sm text-muted-foreground'>
          {t('supervision.workspaceLabel', {
            workspace: workspace?.name ?? '工作空间',
          })}
        </p>
        <Button type='button' variant='ghost' size='sm' asChild>
          <a href={appUrl} target='_blank' rel='noreferrer'>
            <ExternalLink className='me-1.5 size-4' aria-hidden='true' />
            {t('supervision.openNewWindow')}
          </a>
        </Button>
      </div>
      <iframe
        key={`${workspaceId}:${view}`}
        title={t('supervision.contentTitle', {
          workspace: workspace?.name ?? '工作空间',
          view: t(`supervision.view.${view}`),
        })}
        src={appUrl}
        loading='eager'
        className='min-h-[calc(100svh-12rem)] w-full flex-1 border-0 bg-white'
      />
    </section>
  )
}
