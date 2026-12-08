import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

export function useAgentPage(
  workspaceId: string,
  permission: 'agent:configure' | 'agent:execute'
) {
  const user = useAuthStore((state) => state.user)
  const tenantId = useAuthStore((state) => state.tenantId)
  const permissions = useContextStore((state) => state.permissions)
  const workspace = useActiveWorkspace()
  const allowed = (code: string) =>
    hasPermission(permissions, code, Boolean(user?.is_superuser))
  return {
    userId: user?.id,
    canRead: allowed('agent:read'),
    canEdit:
      workspace?.status === 'active' &&
      workspace.my_role !== 'viewer' &&
      allowed(permission),
    canManage: workspace?.my_role === 'owner' || workspace?.my_role === 'admin',
    queryPrefix: synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope'),
  }
}

export function RequestError({
  error,
  retry,
}: {
  error: unknown
  retry?: () => void
}) {
  const message =
    error instanceof ApiError && /[\u3400-\u9fff]/.test(error.message)
      ? error.message
      : error instanceof ApiError && error.status === 403
        ? '当前账号无权执行此操作。'
        : '操作失败，请重试。'
  return (
    <div
      className='flex flex-wrap items-center gap-3 text-sm text-destructive'
      role='alert'
    >
      {message}
      {retry && (
        <Button variant='outline' size='sm' onClick={retry}>
          重试
        </Button>
      )}
    </div>
  )
}

export function ListSkeleton() {
  return (
    <div className='grid gap-3 p-4' aria-label='正在加载' aria-busy='true'>
      <Skeleton className='h-8' />
      <Skeleton className='h-8' />
      <Skeleton className='h-8' />
    </div>
  )
}

export function ListPager({
  page,
  total,
  pageSize = 20,
  onPage,
}: {
  page: number
  total: number
  pageSize?: number
  onPage: (page: number) => void
}) {
  const count = Math.max(1, Math.ceil(total / pageSize))
  if (count === 1 && page === 1) return null
  return (
    <div className='flex flex-wrap items-center justify-end gap-3 p-3 text-sm'>
      <span className='text-muted-foreground'>
        第 {page} 页，共 {count} 页
      </span>
      <Button
        variant='outline'
        size='sm'
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        上一页
      </Button>
      <Button
        variant='outline'
        size='sm'
        disabled={page >= count}
        onClick={() => onPage(page + 1)}
      >
        下一页
      </Button>
    </div>
  )
}
