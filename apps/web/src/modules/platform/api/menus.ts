import type {
  MenuCreate,
  MenuPublic,
  MenusPublic,
  MenuUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListMenusQuery = {
  page?: number
  page_size?: number
  keyword?: string
}

export function listMenus(query: ListMenusQuery = {}): Promise<MenusPublic> {
  return apiRequest<MenusPublic>('/menus', {
    query: { ...query },
  })
}

export async function listAllMenus(): Promise<MenuPublic[]> {
  const first = await listMenus({ page: 1, page_size: 500 })
  if (first.items.length >= first.total) return first.items
  const items = [...first.items]
  let page = 2
  while (items.length < first.total) {
    const next = await listMenus({ page, page_size: 500 })
    if (next.items.length === 0) break
    items.push(...next.items)
    page += 1
  }
  return items
}

export function createMenu(body: MenuCreate): Promise<MenuPublic> {
  return apiRequest<MenuPublic>('/menus', {
    method: 'POST',
    body,
  })
}

export function updateMenu(
  menuId: string,
  body: MenuUpdate
): Promise<MenuPublic> {
  return apiRequest<MenuPublic>(`/menus/${menuId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteMenu(menuId: string): Promise<void> {
  return apiRequest<void>(`/menus/${menuId}`, {
    method: 'DELETE',
  })
}
