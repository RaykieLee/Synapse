import type { LoginLogsPublic, OperationLogsPublic } from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export type ListLoginLogsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  status?: string
  created_from?: string
  created_to?: string
}

export function listLoginLogs(
  query: ListLoginLogsQuery = {}
): Promise<LoginLogsPublic> {
  return apiRequest<LoginLogsPublic>('/logs/login', { query: { ...query } })
}

export type ListOperationLogsQuery = {
  page?: number
  page_size?: number
  keyword?: string
  method?: string
  status_code?: number
  created_from?: string
  created_to?: string
}

export function listOperationLogs(
  query: ListOperationLogsQuery = {}
): Promise<OperationLogsPublic> {
  return apiRequest<OperationLogsPublic>('/logs/operation', {
    query: { ...query },
  })
}
