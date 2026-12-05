import type { DashboardAnalytics } from '@/api/generated'
import { apiRequest } from '@/lib/api-client'

export function getDashboardAnalytics(): Promise<DashboardAnalytics> {
  return apiRequest<DashboardAnalytics>('/dashboard/analytics')
}
