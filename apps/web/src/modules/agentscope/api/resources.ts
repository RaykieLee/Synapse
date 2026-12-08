import { apiRequest } from '@/lib/api-client'
import type {
  ConnectorView,
  McpInspection,
  ResourcePage,
  ResourceView,
  ResourceWrite,
  SchedulePage,
  ScheduleView,
  ScheduleWrite,
} from './generated'

export type ResourceKind = ResourceWrite['data']['kind']

const resourcePath = '/ai/resources'
const schedulePath = '/ai/schedules'

export function listResources(
  workspaceId: string,
  kind: ResourceKind,
  params: {
    page?: number
    query?: string
    parent_id?: string
    page_size?: number
  } = {},
  signal?: AbortSignal
) {
  return apiRequest<ResourcePage>(`${resourcePath}/${kind}`, {
    workspaceId,
    query: params,
    signal,
  })
}

export function getResource(
  workspaceId: string,
  kind: ResourceKind,
  id: string,
  signal?: AbortSignal
) {
  return apiRequest<ResourceView>(`${resourcePath}/${kind}/${id}`, {
    workspaceId,
    signal,
  })
}

export function saveResource(
  workspaceId: string,
  body: ResourceWrite,
  id?: string,
  parentId?: string
) {
  const path = `${resourcePath}/${body.data.kind}`
  return apiRequest<ResourceView>(id ? `${path}/${id}` : path, {
    workspaceId,
    method: id ? 'PUT' : 'POST',
    body,
    query: { parent_id: parentId },
  })
}

export function deleteResource(
  workspaceId: string,
  kind: ResourceKind,
  id: string
) {
  return apiRequest<void>(`${resourcePath}/${kind}/${id}`, {
    workspaceId,
    method: 'DELETE',
  })
}

export const listMcpCatalog = (workspaceId: string, signal?: AbortSignal) =>
  apiRequest<ConnectorView[]>(`${resourcePath}/mcp/catalog`, {
    workspaceId,
    signal,
  })

export const inspectMcp = (workspaceId: string, id: string) =>
  apiRequest<McpInspection>(`${resourcePath}/mcp/${id}/inspect`, {
    workspaceId,
  })

export const connectChannel = (
  workspaceId: string,
  id: string,
  endpoint: string
) =>
  apiRequest<void>(`${resourcePath}/channel/${id}/endpoint`, {
    workspaceId,
    method: 'PUT',
    body: { endpoint },
  })

export const sendChannelMessage = (
  workspaceId: string,
  id: string,
  message: string
) =>
  apiRequest<void>(`${resourcePath}/channel/${id}/deliver`, {
    workspaceId,
    method: 'POST',
    body: { message },
  })

export const listSchedules = (
  workspaceId: string,
  page: number,
  signal?: AbortSignal
) =>
  apiRequest<SchedulePage>(schedulePath, {
    workspaceId,
    query: { page, page_size: 20 },
    signal,
  })

export const saveSchedule = (
  workspaceId: string,
  body: ScheduleWrite,
  id?: string
) =>
  apiRequest<ScheduleView>(id ? `${schedulePath}/${id}` : schedulePath, {
    workspaceId,
    method: id ? 'PUT' : 'POST',
    body,
  })

export const deleteSchedule = (workspaceId: string, id: string) =>
  apiRequest<void>(`${schedulePath}/${id}`, { workspaceId, method: 'DELETE' })

export const runSchedule = (
  workspaceId: string,
  id: string,
  requestId: string
) =>
  apiRequest<ScheduleView>(`${schedulePath}/${id}/runs/${requestId}`, {
    workspaceId,
    method: 'POST',
  })
