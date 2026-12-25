import { createFileRoute } from '@tanstack/react-router'
import { FileConfigPage } from '@/modules/platform/files/file-config-page'

export const Route = createFileRoute('/_authenticated/infra/files/config')({
  component: InfraFileConfigRoute,
})

function InfraFileConfigRoute() {
  return <FileConfigPage />
}
