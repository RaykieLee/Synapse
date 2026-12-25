import { createFileRoute } from '@tanstack/react-router'
import { FileChannelsPage } from '@/modules/platform/files/file-channels-page'

export const Route = createFileRoute('/_authenticated/infra/files/channels')({
  component: InfraFileChannelsRoute,
})

function InfraFileChannelsRoute() {
  return <FileChannelsPage />
}
