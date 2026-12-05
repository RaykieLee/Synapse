import { useQuery } from '@tanstack/react-query'
import { AlertCircle, Layers, ListTodo, RefreshCw, ShieldOff } from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { listWorkspaceItems } from '@/modules/items/api/items'

export function ItemsWorkspacePage({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const workspace = useActiveWorkspace()

  const canListItems = hasPermission(
    permissions,
    'business:item:list',
    Boolean(user?.is_superuser),
  )

  const itemsQuery = useQuery({
    queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'items', {
      page: 1,
      page_size: 20,
    }),
    queryFn: () => listWorkspaceItems({ workspaceId, page: 1, page_size: 20 }),
    enabled: canListItems && Boolean(workspaceId),
    retry: false,
  })

  return (
    <div className='space-y-6'>
      <div className='flex flex-wrap items-start justify-between gap-4'>
        <div className='space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='flex items-center gap-2 text-2xl font-semibold tracking-tight'>
              <ListTodo className='size-6 text-primary' aria-hidden='true' />
              {t('items.title')}
            </h1>
            {workspace && (
              <>
                <Badge variant='secondary'>
                  <Layers className='me-1 size-3' aria-hidden='true' />
                  {workspace.name}
                </Badge>
                <Badge variant='outline'>
                  {t(`role.${workspace.my_role}`)}
                </Badge>
                {workspace.status === 'archived' && (
                  <Badge variant='destructive'>{t('common.archived')}</Badge>
                )}
              </>
            )}
          </div>
          <p className='text-sm text-muted-foreground'>{t('items.wave3Note')}</p>
        </div>

        {canListItems && (
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-10'
            onClick={() => void itemsQuery.refetch()}
          >
            <RefreshCw className='me-1.5 size-4' aria-hidden='true' />
            {t('common.refresh')}
          </Button>
        )}
      </div>

      {!canListItems ? (
        <Alert>
          <ShieldOff className='size-4' aria-hidden='true' />
          <AlertDescription>{t('items.noPermission')}</AlertDescription>
        </Alert>
      ) : itemsQuery.isLoading ? (
        <div className='space-y-2'>
          <Skeleton className='h-16 w-full' />
          <Skeleton className='h-16 w-full' />
        </div>
      ) : itemsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertCircle className='size-4' aria-hidden='true' />
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              {itemsQuery.error instanceof ApiError
                ? itemsQuery.error.message
                : t('common.retry')}
            </span>
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void itemsQuery.refetch()}
            >
              {t('common.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <Card>
          <CardHeader className='flex flex-row items-center justify-between space-y-0'>
            <div>
              <CardTitle className='text-base'>
                {workspace?.name ?? workspaceId}
              </CardTitle>
              <CardDescription>
                {t('dashboard.items')}: {itemsQuery.data?.total ?? 0}
              </CardDescription>
            </div>
            <Badge variant='outline' className='font-mono text-xs'>
              X-Workspace-ID
            </Badge>
          </CardHeader>
          <CardContent>
            {!itemsQuery.data || itemsQuery.data.items.length === 0 ? (
              <p className='py-8 text-center text-sm text-muted-foreground'>
                {t('items.empty')}
              </p>
            ) : (
              <ul className='divide-y'>
                {itemsQuery.data.items.map((item) => (
                  <li
                    key={item.id}
                    className='flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between'
                  >
                    <div className='min-w-0'>
                      <p className='truncate font-medium'>{item.title}</p>
                      {item.description && (
                        <p className='truncate text-xs text-muted-foreground'>
                          {item.description}
                        </p>
                      )}
                    </div>
                    <span className='shrink-0 font-mono text-xs text-muted-foreground'>
                      {item.id.slice(0, 8)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
