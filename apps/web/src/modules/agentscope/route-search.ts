import type { SessionSearch } from './chat/conversations-page'
import type { ResourceSearch } from './resources/resources-page'
import type { WorkbenchSearch } from './workbench-page'

function page(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
    ? value
    : undefined
}

function uuid(value: unknown): string | undefined {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : undefined
}

export function workbenchSearch(
  search: Record<string, unknown>
): WorkbenchSearch {
  return {
    workflows: page(search.workflows),
    history: page(search.history),
    run: uuid(search.run),
  }
}

export function sessionSearch(search: Record<string, unknown>): SessionSearch {
  return { page: page(search.page), session: uuid(search.session) }
}

export function resourceSearch(
  search: Record<string, unknown>
): ResourceSearch {
  return {
    page: page(search.page),
    query:
      typeof search.query === 'string'
        ? search.query.trim().slice(0, 160) || undefined
        : undefined,
    library: uuid(search.library),
  }
}

export function scheduleSearch(search: Record<string, unknown>) {
  return { page: page(search.page) }
}
