import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import {
  Archive,
  Building2,
  Check,
  ChevronsUpDown,
  Loader2,
  Plus,
  Settings2,
  Star,
  Users,
} from 'lucide-react'
import { toast } from 'sonner'
import type { TenantMembershipPublic, WorkspacePublic } from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import {
  synapseQueryKey,
  tenantQueryPrefix,
  workspaceQueryPrefix,
} from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import {
  getRecentWorkspaceId,
  hasPermission,
  resolveWorkspaceSwitchPath,
  setRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import { switchTenant } from '@/modules/platform/api/tenants'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { WorkspaceFormDialog } from '@/modules/platform/workspaces/workspace-form-dialog'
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
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { MenuIcon } from './icon-map'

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
  const { isMobile, state, setOpenMobile } = useSidebar()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()

  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const setSession = useAuthStore((s) => s.setSession)

  const tenants = useContextStore((s) => s.tenants)
  const workspaces = useContextStore((s) => s.workspaces)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspaceId = useContextStore((s) => s.workspaceId)
  const setWorkspaceId = useContextStore((s) => s.setWorkspaceId)
  const setWorkspaces = useContextStore((s) => s.setWorkspaces)
  const announce = useContextStore((s) => s.announce)

  const [open, setOpen] = useState(false)
  const [tenantPickerMode, setTenantPickerMode] = useState(false)
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [switchingTenantId, setSwitchingTenantId] = useState<string | null>(
    null,
  )

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setTenantPickerMode(false)
    }
  }

  const currentTenant =
    tenants.find((item) => item.is_current) ??
    tenants.find((item) => item.tenant.id === tenantId) ??
    tenants[0]

  const currentWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? null

  const activeWorkspaces = workspaces.filter((ws) => ws.status !== 'archived')
  const archivedWorkspaces = workspaces.filter((ws) => ws.status === 'archived')
  const canCreateWorkspace = hasPermission(
    permissions,
    'workspace:create',
    Boolean(user?.is_superuser),
  )

  const handleSelectTenant = async (membership: TenantMembershipPublic) => {
    if (!isTenantSelectable(membership) || switchingTenantId) return
    const targetTenantId = membership.tenant.id
    if (targetTenantId === tenantId) {
      handleOpenChange(false)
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
      handleOpenChange(false)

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
    handleOpenChange(false)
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
          const isCurrent =
            item.tenant.id === (currentTenant?.tenant.id ?? tenantId)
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

  const showTenantPicker = tenantPickerMode && tenants.length > 1

  const switcherHeaderBar = (
    <div
      className={`flex items-center justify-between gap-2 border-b px-3 py-2.5 ${
        isMobile ? 'pe-10' : ''
      }`}
    >
      <div className='flex min-w-0 items-center gap-2'>
        <Building2
          className='size-4 shrink-0 text-muted-foreground'
          aria-hidden='true'
        />
        <div className='min-w-0'>
          <div className='flex items-center gap-1.5'>
            <span className='truncate text-xs font-semibold'>
              {currentTenant?.tenant.name ?? t('shell.tenant')}
            </span>
            {currentTenant?.is_default && (
              <Badge variant='secondary' className='h-4 px-1 text-[10px]'>
                {t('common.default')}
              </Badge>
            )}
          </div>
          <p className='truncate text-[11px] text-muted-foreground'>
            {currentTenant?.tenant.code ?? '—'}
          </p>
        </div>
      </div>
      {tenants.length > 1 && (
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className='h-7 shrink-0 px-2 text-xs'
          onClick={() => setTenantPickerMode((prev) => !prev)}
        >
          {showTenantPicker
            ? t('shell.backToWorkspaces')
            : t('shell.switchTenantAction')}
        </Button>
      )}
    </div>
  )

  const switcherFooter = !showTenantPicker ? (
    <div className='space-y-0.5 border-t p-1'>
      {canCreateWorkspace && (
        <Button
          type='button'
          variant='ghost'
          className='min-h-10 w-full justify-start gap-2 px-2.5 text-sm font-normal'
          onClick={() => {
            handleOpenChange(false)
            setOpenMobile(false)
            setCreateDialogOpen(true)
          }}
        >
          <Plus
            className='size-4 text-muted-foreground'
            aria-hidden='true'
          />
          <span>{t('shell.createWorkspace')}</span>
        </Button>
      )}
      {currentWorkspace && (
        <Button
          asChild
          variant='ghost'
          className='min-h-10 w-full justify-start gap-2 px-2.5 text-sm font-normal'
        >
          <Link
            to='/workspaces/$workspaceId/members'
            params={{ workspaceId: currentWorkspace.id }}
            search={{}}
            onClick={() => {
              handleOpenChange(false)
              setOpenMobile(false)
            }}
          >
            <Users
              className='size-4 text-muted-foreground'
              aria-hidden='true'
            />
            <span>{t('shell.currentWorkspaceMembers')}</span>
          </Link>
        </Button>
      )}
      <Button
        asChild
        variant='ghost'
        className='min-h-10 w-full justify-start gap-2 px-2.5 text-sm font-normal'
      >
        <Link
          to='/workspaces'
          search={{}}
          onClick={() => {
            handleOpenChange(false)
            setOpenMobile(false)
          }}
        >
          <Settings2
            className='size-4 text-muted-foreground'
            aria-hidden='true'
          />
          <span>{t('shell.manageAllWorkspaces')}</span>
        </Link>
      </Button>
    </div>
  ) : null

  const primaryTitle = currentWorkspace?.name ?? t('shell.noWorkspace')
  const secondarySubtitle = `${currentTenant?.tenant.name ?? t('shell.tenant')}${
    currentWorkspace?.status === 'archived' ? ` · ${t('common.archived')}` : ''
  }`

  const triggerButton = (
    <SidebarMenuButton
      size='lg'
      aria-label={t('shell.selectWorkspace')}
      className='data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground'
      onClick={isMobile ? () => handleOpenChange(true) : undefined}
    >
      <div className='flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground'>
        <MenuIcon
          name={currentWorkspace?.icon ?? 'layers'}
          className='size-4'
        />
      </div>
      <div className='grid flex-1 text-start text-sm leading-tight'>
        <span className='truncate font-semibold'>{primaryTitle}</span>
        <span className='truncate text-xs text-muted-foreground'>
          {secondarySubtitle}
        </span>
      </div>
      <ChevronsUpDown className='ms-auto size-4' aria-hidden='true' />
    </SidebarMenuButton>
  )

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          {isMobile ? (
            <>
              {triggerButton}
              <Dialog open={open} onOpenChange={handleOpenChange}>
                <DialogContent className='max-w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0'>
                  <DialogHeader className='sr-only'>
                    <DialogTitle>
                      {showTenantPicker
                        ? t('shell.selectTenant')
                        : t('shell.selectWorkspace')}
                    </DialogTitle>
                  </DialogHeader>
                  {switcherHeaderBar}
                  {showTenantPicker ? tenantListContent : workspaceListContent}
                  {switcherFooter}
                </DialogContent>
              </Dialog>
            </>
          ) : (
            <Popover open={open} onOpenChange={handleOpenChange}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent
                  side='right'
                  align='center'
                  hidden={state !== 'collapsed' || isMobile}
                >
                  {`${primaryTitle} · ${currentTenant?.tenant.name ?? ''}`}
                </TooltipContent>
              </Tooltip>
              <PopoverContent
                className='w-72 overflow-hidden p-0'
                side='right'
                align='start'
              >
                {switcherHeaderBar}
                {showTenantPicker ? tenantListContent : workspaceListContent}
                {switcherFooter}
              </PopoverContent>
            </Popover>
          )}
        </SidebarMenuItem>
      </SidebarMenu>

      <WorkspaceFormDialog
        open={createDialogOpen}
        mode='create'
        onOpenChange={setCreateDialogOpen}
        onEnterWorkspace={(created) => void handleSelectWorkspace(created)}
      />
    </>
  )
}
