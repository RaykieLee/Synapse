import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import {
  Archive,
  Building2,
  Check,
  ChevronsUpDown,
  Layers,
  Loader2,
  Settings2,
  Star,
} from 'lucide-react'
import type { TenantMembershipPublic, WorkspacePublic } from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import {
  synapseQueryKey,
  tenantQueryPrefix,
  workspaceQueryPrefix,
} from '@/lib/query-keys'
import { useIsMobile } from '@/hooks/use-mobile'
import { useAuthStore } from '@/stores/auth-store'
import {
  getRecentWorkspaceId,
  resolveWorkspaceSwitchPath,
  setRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { useSidebar } from '@/components/ui/sidebar'
import { switchTenant } from '@/modules/platform/api/tenants'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { toast } from 'sonner'

function isTenantSelectable(item: TenantMembershipPublic): boolean {
  if (!item.is_active) return false
  if (item.tenant.is_active === false) return false
  const lifecycle = item.tenant.lifecycle_status
  if (lifecycle && lifecycle !== 'trial' && lifecycle !== 'formal') {
    return false
  }
  return true
}

function getTenantStatusKey(item: TenantMembershipPublic): string | null {
  if (!item.is_active) return 'tenant.status.inactive'
  const lifecycle = item.tenant.lifecycle_status
  if (lifecycle === 'frozen') return 'tenant.status.frozen'
  if (lifecycle === 'expired') return 'tenant.status.expired'
  if (lifecycle === 'archived') return 'tenant.status.archived'
  if (item.tenant.is_active === false) return 'tenant.status.inactive'
  if (lifecycle === 'trial') return 'tenant.status.trial'
  return null
}

export function DualSwitcher({
  onPartialSwitchError,
}: {
  onPartialSwitchError?: (message: string | null) => void
}) {
  const { t } = useI18n()
  const isMobile = useIsMobile()
  const { setOpenMobile } = useSidebar()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()

  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const setSession = useAuthStore((s) => s.setSession)

  const tenants = useContextStore((s) => s.tenants)
  const workspaces = useContextStore((s) => s.workspaces)
  const activeWorkspaceId = useContextStore((s) => s.workspaceId)
  const setWorkspaceId = useContextStore((s) => s.setWorkspaceId)
  const setWorkspaces = useContextStore((s) => s.setWorkspaces)
  const announce = useContextStore((s) => s.announce)

  const [tenantOpen, setTenantOpen] = useState(false)
  const [workspaceOpen, setWorkspaceOpen] = useState(false)
  const [switchingTenantId, setSwitchingTenantId] = useState<string | null>(
    null,
  )

  const currentTenant =
    tenants.find((item) => item.is_current) ??
    tenants.find((item) => item.tenant.id === tenantId) ??
    tenants[0]

  const currentWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null

  const activeWorkspaces = workspaces.filter((ws) => ws.status !== 'archived')
  const archivedWorkspaces = workspaces.filter((ws) => ws.status === 'archived')

  const handleSelectTenant = async (membership: TenantMembershipPublic) => {
    if (!isTenantSelectable(membership) || switchingTenantId) return
    const targetTenantId = membership.tenant.id
    if (targetTenantId === tenantId) {
      setTenantOpen(false)
      return
    }

    const oldTenantId = tenantId
    const actorId = user?.id
    setSwitchingTenantId(targetTenantId)
    onPartialSwitchError?.(null)

    try {
      const token = await switchTenant(targetTenantId)
      const nextTenantId = token.tenant_id ?? targetTenantId

      // 1. Atomically replace JWT & tenant_id (never revert on secondary failure)
      setSession({
        accessToken: token.access_token,
        tenantId: nextTenantId,
      })
      setWorkspaceId(null)
      setWorkspaces([])
      setTenantOpen(false)

      // 2. Cancel & purge old tenant caches
      if (actorId && oldTenantId) {
        await queryClient.cancelQueries({
          queryKey: tenantQueryPrefix(actorId, oldTenantId),
        })
        queryClient.removeQueries({
          queryKey: tenantQueryPrefix(actorId, oldTenantId),
        })
      }

      // 3. Hydrate workspaces for new tenant & verify recent workspace
      try {
        const wsList = await queryClient.fetchQuery({
          queryKey: synapseQueryKey(
            actorId,
            nextTenantId,
            null,
            'workspaces',
            { include_archived: true },
          ),
          queryFn: () => listWorkspaces({ include_archived: true }),
        })
        const items = wsList.items ?? []
        setWorkspaces(items)
        const recent = getRecentWorkspaceId(actorId, nextTenantId)
        const validRecent = items.find(
          (ws) => ws.id === recent && ws.status !== 'archived',
        )
        const defaultWs =
          items.find((ws) => ws.is_default && ws.status !== 'archived') ??
          items.find((ws) => ws.status !== 'archived') ??
          null
        const chosen = validRecent ?? defaultWs
        setWorkspaceId(chosen?.id ?? null)
      } catch {
        onPartialSwitchError?.(t('shell.tenantPartialError'))
      }

      // 4. Refresh menus/permissions/tenants/user for new tenant
      await queryClient.invalidateQueries({
        queryKey: tenantQueryPrefix(actorId, nextTenantId),
      })

      announce(t('shell.switchedTenant', { name: membership.tenant.name }))
      setOpenMobile(false)
      await navigate({ to: '/dashboard' })
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : t('common.retry')
      toast.error(message)
    } finally {
      setSwitchingTenantId(null)
    }
  }

  const handleSelectWorkspace = async (workspace: WorkspacePublic) => {
    setWorkspaceOpen(false)
    if (workspace.id === activeWorkspaceId) {
      setOpenMobile(false)
      return
    }
    const actorId = user?.id
    const oldWorkspaceId = activeWorkspaceId

    setWorkspaceId(workspace.id)
    if (actorId && tenantId) {
      if (workspace.status !== 'archived') {
        setRecentWorkspaceId(actorId, tenantId, workspace.id)
      }
      if (oldWorkspaceId) {
        queryClient.removeQueries({
          queryKey: workspaceQueryPrefix(actorId, tenantId, oldWorkspaceId),
        })
      }
    }

    announce(t('shell.switchedWorkspace', { name: workspace.name }))
    setOpenMobile(false)
    const targetPath = resolveWorkspaceSwitchPath(
      location.pathname,
      workspace.id,
    )
    if (targetPath) {
      await navigate({ to: targetPath as '/dashboard' })
    }
  }

  const tenantListContent = (
    <ScrollArea className='max-h-72'>
      <div className='space-y-1 p-1'>
        {tenants.map((item) => {
          const selectable = isTenantSelectable(item)
          const statusKey = getTenantStatusKey(item)
          const isCurrent = item.tenant.id === (currentTenant?.tenant.id ?? tenantId)
          const isLoadingThis = switchingTenantId === item.tenant.id
          return (
            <button
              key={item.tenant.id}
              type='button'
              aria-disabled={!selectable || Boolean(switchingTenantId)}
              onClick={() => void handleSelectTenant(item)}
              className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start text-sm transition-colors ${
                selectable
                  ? 'hover:bg-accent hover:text-accent-foreground'
                  : 'cursor-not-allowed opacity-50'
              } ${isCurrent ? 'bg-accent/70 font-medium' : ''}`}
            >
              <div className='min-w-0 flex-1'>
                <div className='flex items-center gap-1.5'>
                  <span className='truncate'>{item.tenant.name}</span>
                  {item.is_default && (
                    <Badge variant='secondary' className='h-4 px-1 text-[10px]'>
                      {t('common.default')}
                    </Badge>
                  )}
                </div>
                <p className='truncate text-xs text-muted-foreground'>
                  {item.tenant.code}
                </p>
              </div>
              <div className='flex shrink-0 items-center gap-1.5'>
                {statusKey && (
                  <Badge variant='outline' className='text-[10px]'>
                    {t(statusKey)}
                  </Badge>
                )}
                {isLoadingThis ? (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                ) : isCurrent ? (
                  <Check className='size-4 text-primary' aria-hidden='true' />
                ) : null}
              </div>
            </button>
          )
        })}
      </div>
    </ScrollArea>
  )

  const renderWorkspaceRow = (ws: WorkspacePublic) => {
    const isCurrent = ws.id === activeWorkspaceId
    return (
      <button
        key={ws.id}
        type='button'
        onClick={() => void handleSelectWorkspace(ws)}
        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-start text-sm transition-colors hover:bg-accent hover:text-accent-foreground ${
          isCurrent ? 'bg-accent/70 font-medium' : ''
        }`}
      >
        <div className='min-w-0 flex-1'>
          <div className='flex items-center gap-1.5'>
            <span className='truncate'>{ws.name}</span>
            {ws.is_default && (
              <Star
                className='size-3 shrink-0 fill-amber-400 text-amber-500'
                aria-label={t('common.default')}
              />
            )}
          </div>
          <p className='truncate text-xs text-muted-foreground'>{ws.slug}</p>
        </div>
        <div className='flex shrink-0 items-center gap-1.5'>
          <Badge variant='secondary' className='text-[10px]'>
            {t(`role.${ws.my_role}`)}
          </Badge>
          {isCurrent && (
            <Check className='size-4 text-primary' aria-hidden='true' />
          )}
        </div>
      </button>
    )
  }

  const workspaceListContent = (
    <ScrollArea className='max-h-72'>
      <div className='space-y-2 p-1'>
        {activeWorkspaces.length === 0 && archivedWorkspaces.length === 0 ? (
          <p className='px-2.5 py-4 text-center text-xs text-muted-foreground'>
            {t('shell.noWorkspace')}
          </p>
        ) : (
          <>
            {activeWorkspaces.length > 0 && (
              <div>
                <p className='px-2.5 py-1 text-[11px] font-medium text-muted-foreground'>
                  {t('shell.activeWorkspaces')}
                </p>
                <div className='space-y-0.5'>
                  {activeWorkspaces.map(renderWorkspaceRow)}
                </div>
              </div>
            )}

            {archivedWorkspaces.length > 0 && (
              <div>
                {activeWorkspaces.length > 0 && <Separator className='my-1.5' />}
                <p className='flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-muted-foreground'>
                  <Archive className='size-3' aria-hidden='true' />
                  {t('shell.archivedWorkspaces')}
                </p>
                <div className='space-y-0.5 opacity-85'>
                  {archivedWorkspaces.map(renderWorkspaceRow)}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </ScrollArea>
  )

  const workspaceSwitcherFooter = (
    <div className='border-t p-1'>
      <Button
        asChild
        variant='ghost'
        className='min-h-11 w-full justify-start gap-2 px-2.5 text-sm font-normal'
      >
        <Link
          to='/workspaces'
          onClick={() => {
            setWorkspaceOpen(false)
            setOpenMobile(false)
          }}
        >
          <Settings2 className='size-4 text-muted-foreground' aria-hidden='true' />
          <span>{t('shell.manageWorkspaces')}</span>
        </Link>
      </Button>
    </div>
  )

  const tenantTrigger = (
    <Button
      type='button'
      variant='outline'
      className='h-11 w-full justify-between px-2.5 text-start font-normal'
      aria-label={t('shell.selectTenant')}
    >
      <span className='flex min-w-0 items-center gap-2'>
        <span className='flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground'>
          <Building2 className='size-4' aria-hidden='true' />
        </span>
        <span className='min-w-0'>
          <span className='block truncate text-xs font-semibold'>
            {currentTenant?.tenant.name ?? t('shell.tenant')}
          </span>
          <span className='block truncate text-[11px] text-muted-foreground'>
            {currentTenant?.tenant.code ?? '—'}
          </span>
        </span>
      </span>
      <ChevronsUpDown
        className='ms-1 size-4 shrink-0 text-muted-foreground'
        aria-hidden='true'
      />
    </Button>
  )

  const workspaceTrigger = (
    <Button
      type='button'
      variant='ghost'
      className='h-11 w-full justify-between border border-dashed px-2.5 text-start font-normal'
      aria-label={t('shell.selectWorkspace')}
    >
      <span className='flex min-w-0 items-center gap-2'>
        <Layers
          className='size-4 shrink-0 text-muted-foreground'
          aria-hidden='true'
        />
        <span className='min-w-0'>
          <span className='block truncate text-xs font-medium'>
            {currentWorkspace?.name ?? t('shell.noWorkspace')}
          </span>
          {currentWorkspace && (
            <span className='block truncate text-[11px] text-muted-foreground'>
              {t(`role.${currentWorkspace.my_role}`)}
              {currentWorkspace.status === 'archived'
                ? ` · ${t('common.archived')}`
                : ''}
            </span>
          )}
        </span>
      </span>
      <ChevronsUpDown
        className='ms-1 size-4 shrink-0 text-muted-foreground'
        aria-hidden='true'
      />
    </Button>
  )

  return (
    <div className='space-y-2 p-2'>
      {isMobile ? (
        <>
          <div onClick={() => setTenantOpen(true)}>{tenantTrigger}</div>
          <Dialog open={tenantOpen} onOpenChange={setTenantOpen}>
            <DialogContent className='max-w-[calc(100vw-1rem)]'>
              <DialogHeader>
                <DialogTitle>{t('shell.selectTenant')}</DialogTitle>
              </DialogHeader>
              {tenantListContent}
            </DialogContent>
          </Dialog>

          <div onClick={() => setWorkspaceOpen(true)}>{workspaceTrigger}</div>
          <Dialog open={workspaceOpen} onOpenChange={setWorkspaceOpen}>
            <DialogContent className='max-w-[calc(100vw-1rem)]'>
              <DialogHeader>
                <DialogTitle>{t('shell.selectWorkspace')}</DialogTitle>
              </DialogHeader>
              {workspaceListContent}
              {workspaceSwitcherFooter}
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <>
          <Popover open={tenantOpen} onOpenChange={setTenantOpen}>
            <PopoverTrigger asChild>{tenantTrigger}</PopoverTrigger>
            <PopoverContent className='w-64 p-1' align='start'>
              <p className='px-2.5 py-1.5 text-xs font-medium text-muted-foreground'>
                {t('shell.selectTenant')}
              </p>
              {tenantListContent}
            </PopoverContent>
          </Popover>

          <Popover open={workspaceOpen} onOpenChange={setWorkspaceOpen}>
            <PopoverTrigger asChild>{workspaceTrigger}</PopoverTrigger>
            <PopoverContent className='w-64 p-1' align='start'>
              <p className='px-2.5 py-1.5 text-xs font-medium text-muted-foreground'>
                {t('shell.selectWorkspace')}
              </p>
              {workspaceListContent}
              {workspaceSwitcherFooter}
            </PopoverContent>
          </Popover>
        </>
      )}
    </div>
  )
}
