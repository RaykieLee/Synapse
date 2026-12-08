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
  const appUrl = `/supervision/index.html?embed=1&workspace=${encodeURIComponent(
    workspaceId
  )}#${view}`

  return (
    <section
      aria-label={t('supervision.workspaceLabel', {
        workspace: workspace?.name ?? '工作空间',
      })}
      className='relative -mx-4 -my-6 flex h-[calc(100svh-3.5rem)] min-w-0 flex-col overflow-hidden bg-background sm:-mx-6 lg:-mx-8'
    >
      <iframe
        key={`${workspaceId}:${view}`}
        title={t('supervision.contentTitle', {
          workspace: workspace?.name ?? '工作空间',
          view: t(`supervision.view.${view}`),
        })}
        src={appUrl}
        loading='eager'
        className='w-full flex-1 border-0 bg-white'
      />
      <Button
        type='button'
        variant='outline'
        size='icon'
        className='absolute right-4 bottom-4 z-10 size-9 rounded-full bg-background/90 shadow-md backdrop-blur'
        asChild
      >
        <a
          href={appUrl}
          target='_blank'
          rel='noreferrer'
          title={t('supervision.openNewWindow')}
          aria-label={t('supervision.openNewWindow')}
        >
          <ExternalLink className='size-4' aria-hidden='true' />
        </a>
      </Button>
    </section>
  )
}
