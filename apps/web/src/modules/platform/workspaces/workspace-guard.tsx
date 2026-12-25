import { createContext, useContext, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive } from 'lucide-react'
import type { WorkspacePublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey, workspaceQueryPrefix } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import {
  clearRecentWorkspaceId,
  getRecentWorkspaceId,
  setRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { getWorkspace } from '@/modules/platform/api/workspaces'
import { classifyWorkspaceError } from './workspace-error'
import { WorkspaceRecovery } from './workspace-recovery'

const ActiveWorkspaceContext = createContext<WorkspacePublic | null>(null)

export function useActiveWorkspace(): WorkspacePublic | null {
  return useContext(ActiveWorkspaceContext)
}

export function WorkspaceGuard({
  workspaceId,
  children,
}: {
  workspaceId: string
  children: React.ReactNode
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const setWorkspaceId = useContextStore((s) => s.setWorkspaceId)

  const workspaceQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'workspace-detail',
    ),
    queryFn: () => getWorkspace(workspaceId, { sendHeader: true }),
    enabled: Boolean(workspaceId),
    retry: false,
  })

  useEffect(() => {
    if (workspaceQuery.data) {
      setWorkspaceId(workspaceQuery.data.id)
      if (user?.id && tenantId) {
        setRecentWorkspaceId(user.id, tenantId, workspaceQuery.data.id)
      }
    }
  }, [workspaceQuery.data, user?.id, tenantId, setWorkspaceId])

  useEffect(() => {
    if (!workspaceQuery.isError) return
    const classification = classifyWorkspaceError(workspaceQuery.error)
    if (classification.shouldPurgeWorkspaceCache && user?.id && tenantId) {
      queryClient.removeQueries({
        queryKey: workspaceQueryPrefix(user.id, tenantId, workspaceId),
      })
    }
    if (classification.shouldClearRecentWorkspace && user?.id && tenantId) {
      const recent = getRecentWorkspaceId(user.id, tenantId)
      if (recent === workspaceId) {
        clearRecentWorkspaceId(user.id, tenantId)
      }
    }
    if (classification.shouldInvalidateWorkspacesList && user?.id && tenantId) {
      void queryClient.invalidateQueries({
        queryKey: synapseQueryKey(user.id, tenantId, null, 'workspaces', {
          include_archived: true,
        }),
      })
    }
  }, [
    workspaceQuery.isError,
    workspaceQuery.error,
    user?.id,
    tenantId,
    workspaceId,
    queryClient,
  ])

  if (workspaceQuery.isLoading) {
    return (
      <div className='space-y-4'>
        <Skeleton className='h-10 w-64' />
        <Skeleton className='h-36 w-full' />
      </div>
    )
  }

  if (workspaceQuery.isError || !workspaceQuery.data) {
    const classification = classifyWorkspaceError(workspaceQuery.error)
    return (
      <WorkspaceRecovery
        classification={classification}
        failedWorkspaceId={workspaceId}
        onRetry={() => void workspaceQuery.refetch()}
      />
    )
  }

  const workspace = workspaceQuery.data
  const isArchived = workspace.status === 'archived'

  return (
    <ActiveWorkspaceContext.Provider value={workspace}>
      <div className='space-y-4 in-data-[layout=fixed]:flex in-data-[layout=fixed]:min-h-0 in-data-[layout=fixed]:flex-1 in-data-[layout=fixed]:flex-col in-data-[layout=fixed]:space-y-0'>
        {isArchived && (
          <Alert
            role='status'
            className='border-amber-500/40 bg-amber-500/10 in-data-[layout=fixed]:mx-3 in-data-[layout=fixed]:mt-3 in-data-[layout=fixed]:w-auto in-data-[layout=fixed]:shrink-0'
          >
            <Archive className='size-4' aria-hidden='true' />
            <AlertDescription>{t('workspace.archivedBanner')}</AlertDescription>
          </Alert>
        )}
        {children}
      </div>
    </ActiveWorkspaceContext.Provider>
  )
}
