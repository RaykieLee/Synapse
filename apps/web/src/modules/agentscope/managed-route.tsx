import { lazyRouteComponent, notFound } from '@tanstack/react-router'
import { isModuleEnabled } from '@/modules/registry'
import { useAuthStore } from '@/stores/auth-store'
import type {
  ResourcePageKind,
  ResourceSearch,
} from './resources/resources-page'

const ResourcesPage = lazyRouteComponent(
  () => import('./resources/resources-page'),
  'ResourcesPage'
)
const SchedulesPage = lazyRouteComponent(
  () => import('./schedule-page'),
  'SchedulesPage'
)

export function requireAgentModule() {
  if (!isModuleEnabled('agentscope')) throw notFound()
}

function useWorkspaceScopeKey(workspaceId: string) {
  const userId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  return `${tenantId}/${workspaceId}/${userId}`
}

export function AgentResourceRoute(props: {
  workspaceId: string
  kind: ResourcePageKind
  search: ResourceSearch
  onSearch: (next: ResourceSearch) => void
}) {
  return (
    <ResourcesPage key={useWorkspaceScopeKey(props.workspaceId)} {...props} />
  )
}

export function AgentScheduleRoute(props: {
  workspaceId: string
  page: number
  onPage: (page: number) => void
}) {
  return (
    <SchedulesPage key={useWorkspaceScopeKey(props.workspaceId)} {...props} />
  )
}
