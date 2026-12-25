import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { parseFilesSearch } from '@/modules/platform/files/file-helpers'
import { FileListPage } from '@/modules/platform/files/file-list-page'

export const Route = createFileRoute('/_authenticated/infra/files/list')({
  validateSearch: parseFilesSearch,
  component: InfraFileListRoute,
})

function InfraFileListRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <FileListPage
      search={search}
      onSearchChange={(next) => {
        navigate({ search: next, replace: true })
      }}
    />
  )
}
