import { useI18n } from '@/lib/i18n'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'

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
    <section className='h-svh w-full overflow-hidden bg-background'>
      <iframe
        key={`${workspaceId}:${view}`}
        title={t('supervision.contentTitle', {
          workspace: workspace?.name ?? '工作空间',
          view: t(`supervision.view.${view}`),
        })}
        src={appUrl}
        loading='eager'
        className='h-full w-full border-0 bg-white'
      />
    </section>
  )
}
