import type {
  DepartmentCreate,
  DepartmentPublic,
  DepartmentsPublic,
  DepartmentUpdate,
  PostCreate,
  PostPublic,
  PostsPublic,
  PostUpdate,
  RoleCreate,
  RoleMenuUpdate,
  RolePublic,
  RolesPublic,
  RoleUpdate,
} from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

// Roles
export type ListRolesQuery = {
  page?: number
  page_size?: number
  keyword?: string
}

export function listRoles(query: ListRolesQuery = {}): Promise<RolesPublic> {
  return apiRequest<RolesPublic>('/roles', {
    query: { ...query },
  })
}

export async function listAllRoles(): Promise<RolePublic[]> {
  const first = await listRoles({ page: 1, page_size: 100 })
  if (first.items.length >= first.total) return first.items
  const items = [...first.items]
  let page = 2
  while (items.length < first.total) {
    const next = await listRoles({ page, page_size: 100 })
    if (next.items.length === 0) break
    items.push(...next.items)
    page += 1
  }
  return items
}

export function createRole(body: RoleCreate): Promise<RolePublic> {
  return apiRequest<RolePublic>('/roles', {
    method: 'POST',
    body,
  })
}

export function updateRole(
  roleId: string,
  body: RoleUpdate,
): Promise<RolePublic> {
  return apiRequest<RolePublic>(`/roles/${roleId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteRole(roleId: string): Promise<void> {
  return apiRequest<void>(`/roles/${roleId}`, {
    method: 'DELETE',
  })
}

export function getRoleMenus(roleId: string): Promise<string[]> {
  return apiRequest<string[]>(`/roles/${roleId}/menus`)
}

export function updateRoleMenus(
  roleId: string,
  body: RoleMenuUpdate,
): Promise<string[]> {
  return apiRequest<string[]>(`/roles/${roleId}/menus`, {
    method: 'PUT',
    body,
  })
}

// Departments
export async function listAllDepartments(): Promise<DepartmentPublic[]> {
  const first = await apiRequest<DepartmentsPublic>('/departments', {
    query: { page: 1, page_size: 500 },
  })
  if (first.items.length >= first.total) return first.items
  const items = [...first.items]
  let page = 2
  while (items.length < first.total) {
    const next = await apiRequest<DepartmentsPublic>('/departments', {
      query: { page, page_size: 500 },
    })
    if (next.items.length === 0) break
    items.push(...next.items)
    page += 1
  }
  return items
}

export function createDepartment(
  body: DepartmentCreate,
): Promise<DepartmentPublic> {
  return apiRequest<DepartmentPublic>('/departments', {
    method: 'POST',
    body,
  })
}

export function updateDepartment(
  departmentId: string,
  body: DepartmentUpdate,
): Promise<DepartmentPublic> {
  return apiRequest<DepartmentPublic>(`/departments/${departmentId}`, {
    method: 'PATCH',
    body,
  })
}

export function deleteDepartment(departmentId: string): Promise<void> {
  return apiRequest<void>(`/departments/${departmentId}`, {
    method: 'DELETE',
  })
}

// Posts
export type ListPostsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  is_active?: boolean
}

export function listPosts(query: ListPostsQuery = {}): Promise<PostsPublic> {
  return apiRequest<PostsPublic>('/posts', {
    query: { ...query },
  })
}

export async function listAllPosts(): Promise<PostPublic[]> {
  const first = await listPosts({ page: 1, page_size: 100 })
  if (first.items.length >= first.total) return first.items
  const items = [...first.items]
  let page = 2
  while (items.length < first.total) {
    const next = await listPosts({ page, page_size: 100 })
    if (next.items.length === 0) break
    items.push(...next.items)
    page += 1
  }
  return items
}

export function createPost(body: PostCreate): Promise<PostPublic> {
  return apiRequest<PostPublic>('/posts', {
    method: 'POST',
    body,
  })
}

export function updatePost(
  postId: string,
  body: PostUpdate,
): Promise<PostPublic> {
  return apiRequest<PostPublic>(`/posts/${postId}`, {
    method: 'PATCH',
    body,
  })
}

export function deletePost(postId: string): Promise<void> {
  return apiRequest<void>(`/posts/${postId}`, {
    method: 'DELETE',
  })
}
