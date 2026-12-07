import { ApiError } from '@/lib/api-client'

export function getItemsErrorMessage(
  error: unknown,
  translate: (key: string) => string
): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return translate('items.error.forbidden')
    if (error.status === 404) return translate('items.error.notFound')
    if (error.status === 400) return translate('items.error.invalidCsv')
  }
  return translate('items.error.generic')
}

export function validateItemDraft(draft: { title: string }): string | null {
  if (!draft.title.trim()) return 'TITLE_REQUIRED'
  return null
}

export function formatImportSummary(result: {
  errors: Array<{ row: number; error: string }>
  failed: number
  success: number
  total: number
}): string {
  return `${result.success}/${result.total} imported (${result.failed} failed)`
}
