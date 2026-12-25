import type {
  DictionaryItemCreate,
  DictionaryItemPublic,
  DictionaryItemsPublic,
  DictionaryItemUpdate,
  DictionaryTypeCreate,
  DictionaryTypePublic,
  DictionaryTypesPublic,
  DictionaryTypeUpdate,
  SystemSettingPublic,
  SystemSettingsPublic,
  SystemSettingUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListDictionaryTypesQuery = {
  page?: number
  page_size?: number
  keyword?: string
}

export function listDictionaryTypes(
  query: ListDictionaryTypesQuery = {}
): Promise<DictionaryTypesPublic> {
  return apiRequest<DictionaryTypesPublic>('/dictionary-types', {
    query: { ...query },
  })
}

export async function listAllDictionaryTypes(): Promise<
  DictionaryTypePublic[]
> {
  const first = await listDictionaryTypes({ page: 1, page_size: 100 })
  if (first.items.length >= first.total) return first.items
  const items = [...first.items]
  let page = 2
  while (items.length < first.total) {
    const next = await listDictionaryTypes({ page, page_size: 100 })
    if (next.items.length === 0) break
    items.push(...next.items)
    page += 1
  }
  return items
}

export function createDictionaryType(
  body: DictionaryTypeCreate
): Promise<DictionaryTypePublic> {
  return apiRequest<DictionaryTypePublic>('/dictionary-types', {
    method: 'POST',
    body,
  })
}

export function updateDictionaryType(
  typeId: string,
  body: DictionaryTypeUpdate
): Promise<DictionaryTypePublic> {
  return apiRequest<DictionaryTypePublic>(`/dictionary-types/${typeId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteDictionaryType(typeId: string): Promise<void> {
  return apiRequest<void>(`/dictionary-types/${typeId}`, {
    method: 'DELETE',
  })
}

export type ListDictionaryItemsQuery = {
  type_id?: string
  page?: number
  page_size?: number
  keyword?: string
}

export function listDictionaryItems(
  query: ListDictionaryItemsQuery
): Promise<DictionaryItemsPublic> {
  return apiRequest<DictionaryItemsPublic>('/dictionary-items', {
    query: { ...query },
  })
}

export function createDictionaryItem(
  body: DictionaryItemCreate
): Promise<DictionaryItemPublic> {
  return apiRequest<DictionaryItemPublic>('/dictionary-items', {
    method: 'POST',
    body,
  })
}

export function updateDictionaryItem(
  itemId: string,
  body: DictionaryItemUpdate
): Promise<DictionaryItemPublic> {
  return apiRequest<DictionaryItemPublic>(`/dictionary-items/${itemId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteDictionaryItem(itemId: string): Promise<void> {
  return apiRequest<void>(`/dictionary-items/${itemId}`, {
    method: 'DELETE',
  })
}

export type ListSettingsQuery = {
  group?: string
  page?: number
  page_size?: number
  keyword?: string
}

export function listSettings(
  query: ListSettingsQuery = {}
): Promise<SystemSettingsPublic> {
  return apiRequest<SystemSettingsPublic>('/settings', {
    query: { ...query },
  })
}

export async function listAllSettings(): Promise<SystemSettingPublic[]> {
  const first = await listSettings({ page: 1, page_size: 100 })
  if (first.items.length >= first.total) return first.items
  const items = [...first.items]
  let page = 2
  while (items.length < first.total) {
    const next = await listSettings({ page, page_size: 100 })
    if (next.items.length === 0) break
    items.push(...next.items)
    page += 1
  }
  return items
}

export function updateSetting(
  key: string,
  body: SystemSettingUpdate
): Promise<SystemSettingPublic> {
  return apiRequest<SystemSettingPublic>(
    `/settings/${encodeURIComponent(key)}`,
    {
      method: 'PATCH',
      body,
    }
  )
}
