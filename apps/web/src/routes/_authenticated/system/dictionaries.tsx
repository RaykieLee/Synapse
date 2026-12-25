import { createFileRoute } from '@tanstack/react-router'
import { DictionariesPage } from '@/modules/platform/configuration/dictionaries-page'

export const Route = createFileRoute('/_authenticated/system/dictionaries')({
  component: SystemDictionariesRoute,
})

function SystemDictionariesRoute() {
  return <DictionariesPage />
}
