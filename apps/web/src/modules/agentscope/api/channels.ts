import { apiRequest } from '@/lib/api-client'
import type {
  ChannelCreate,
  ChannelList,
  ChannelPublic,
  ChannelUpdate,
  EventList,
  RouteInput,
  RouteList,
  RoutePublic,
  SimulationInput,
  SimulationResult,
} from './generated'

export type { ChannelCreate, ChannelPublic, RouteInput, RoutePublic, SimulationInput, SimulationResult }
export type ChannelStatus = 'enabled' | 'disabled' | 'failed'
export type ChannelFilters = { platform?: ChannelPublic['platform']; status?: ChannelStatus; page?: number }

export function channelApi(workspaceId: string) {
  const request = <T>(path: string, args?: Parameters<typeof apiRequest<T>>[1]) =>
    apiRequest<T>(`/ai/channels${path}`, { ...args, workspaceId })
  return {
    list: (filters: ChannelFilters) => request<ChannelList>('', { query: filters }),
    listForBinding: () => request<ChannelList>('', { query: { page_size: 100 } }),
    create: (body: ChannelCreate) => request<ChannelPublic>('', { method: 'POST', body }),
    update: (id: string, body: ChannelUpdate) => request<ChannelPublic>(`/${id}`, { method: 'PATCH', body }),
    remove: (id: string) => request<void>(`/${id}`, { method: 'DELETE' }),
    sync: (id: string) => request<ChannelPublic>(`/${id}/sync`, { method: 'POST' }),
    routes: (id: string) => request<RouteList>(`/${id}/routes`),
    createRoute: (id: string, body: RouteInput) => request<RoutePublic>(`/${id}/routes`, { method: 'POST', body }),
    updateRoute: (id: string, route: string, body: RouteInput) => request<RoutePublic>(`/${id}/routes/${route}`, { method: 'PATCH', body }),
    removeRoute: (id: string, route: string) => request<void>(`/${id}/routes/${route}`, { method: 'DELETE' }),
    events: (id: string, page: number) => request<EventList>(`/${id}/events`, { query: { page } }),
    simulate: (id: string, body: SimulationInput) => request<SimulationResult>(`/${id}/simulate`, { method: 'POST', body }),
  }
}
