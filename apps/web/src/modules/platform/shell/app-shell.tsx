import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  ShieldCheck,
  UserCircle,
} from 'lucide-react'
import type { WorkspacePublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { workspaceDetailKey } from '@/modules/platform/workspaces/workspace-helpers'
import { useAuthStore } from '@/stores/auth-store'
import {
  getRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import { buildManifest } from '@/modules/build-manifest'
import { compareBuildManifests } from '@/modules/manifest-compatibility'
import { logoutSession } from '@/modules/platform/api/auth'
import {
  getMyMenus,
  getMyPermissions,
  getRuntimeManifest,
} from '@/modules/platform/api/navigation'
import { getMyTenants } from '@/modules/platform/api/tenants'
import { getMe } from '@/modules/platform/api/users'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { LanguageSwitch } from '@/components/language-switch'
import { SkipToMain } from '@/components/skip-to-main'
import { ThemeSwitch } from '@/components/theme-switch'
import { DualSwitcher } from './dual-switcher'
import { MenuIcon } from './icon-map'
import { ManifestMismatchBanner } from './manifest-mismatch-banner'
import {
  buildDynamicMenuTree,
  resolveMenuRoutePath,
  type MenuTreeNode,
} from './menu-tree'

function SidebarNavItem({
  node,
  activeWorkspaceId,
  pathname,
}: {
  node: MenuTreeNode
  activeWorkspaceId: string | null
  pathname: string
}) {
  const { t } = useI18n()
  const { setOpenMobile } = useSidebar()

  if (node.children.length > 0) {
    const isBranchActive = node.children.some((child) => {
      const target = resolveMenuRoutePath(child.routePath, activeWorkspaceId)
      return target ? pathname.startsWith(target) : false
    })
    return (
      <Collapsible defaultOpen={isBranchActive} className='group/collapsible'>
        <SidebarMenuItem>
          <CollapsibleTrigger asChild>
            <SidebarMenuButton tooltip={t(node.title)}>
              <MenuIcon name={node.icon} className='size-4' />
              <span className='truncate'>{t(node.title)}</span>
              <ChevronRight
                className='ms-auto size-4 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90'
                aria-hidden='true'
              />
            </SidebarMenuButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SidebarMenuSub>
              {node.children.map((child) => (
                <SidebarSubNode
                  key={child.id}
                  node={child}
                  activeWorkspaceId={activeWorkspaceId}
                  pathname={pathname}
                />
              ))}
            </SidebarMenuSub>
          </CollapsibleContent>
        </SidebarMenuItem>
      </Collapsible>
    )
  }

  const targetPath = resolveMenuRoutePath(node.routePath, activeWorkspaceId)
  if (!targetPath) return null
  const isActive =
    pathname === targetPath ||
    (targetPath !== '/dashboard' && pathname.startsWith(`${targetPath}/`))

  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={isActive} tooltip={t(node.title)}>
        <Link
          to={targetPath as '/dashboard'}
          onClick={() => setOpenMobile(false)}
        >
          <MenuIcon name={node.icon} className='size-4' />
          <span className='truncate'>{t(node.title)}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

function SidebarSubNode({
  node,
  activeWorkspaceId,
  pathname,
}: {
  node: MenuTreeNode
  activeWorkspaceId: string | null
  pathname: string
}) {
  const { t } = useI18n()
  const { setOpenMobile } = useSidebar()

  if (node.children.length > 0) {
    return (
      <SidebarMenuSubItem>
        <div className='px-2 py-1 text-xs font-medium text-muted-foreground'>
          {t(node.title)}
        </div>
        <div className='space-y-0.5 ps-2'>
          {node.children.map((grandchild) => (
            <SidebarSubNode
              key={grandchild.id}
              node={grandchild}
              activeWorkspaceId={activeWorkspaceId}
              pathname={pathname}
            />
          ))}
        </div>
      </SidebarMenuSubItem>
    )
  }

  const targetPath = resolveMenuRoutePath(node.routePath, activeWorkspaceId)
  if (!targetPath) return null
  const isActive =
    pathname === targetPath || pathname.startsWith(`${targetPath}/`)

  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton asChild isActive={isActive}>
        <Link
          to={targetPath as '/dashboard'}
          onClick={() => setOpenMobile(false)}
        >
          <MenuIcon name={node.icon} className='size-3.5' />
          <span className='truncate'>{t(node.title)}</span>
        </Link>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  )
}

export function AppShell() {
  const { t } = useI18n()
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const accessToken = useAuthStore((s) => s.accessToken)
  const tenantId = useAuthStore((s) => s.tenantId)
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)
  const clearSession = useAuthStore((s) => s.clearSession)

  const activeWorkspaceId = useContextStore((s) => s.workspaceId)
  const workspaces = useContextStore((s) => s.workspaces)
  const tenants = useContextStore((s) => s.tenants)
  const announcement = useContextStore((s) => s.announcement)
  const announcementSeq = useContextStore((s) => s.announcementSeq)
  const setWorkspaceId = useContextStore((s) => s.setWorkspaceId)
  const setTenants = useContextStore((s) => s.setTenants)
  const setWorkspaces = useContextStore((s) => s.setWorkspaces)
  const setMenus = useContextStore((s) => s.setMenus)
  const setPermissions = useContextStore((s) => s.setPermissions)
  const resetContext = useContextStore((s) => s.resetContext)

  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [partialSwitchError, setPartialSwitchError] = useState<string | null>(
    null,
  )

  const enabled = Boolean(accessToken)

  const meQuery = useQuery({
    queryKey: synapseQueryKey(user?.id ?? 'me', tenantId, null, 'users-me'),
    queryFn: getMe,
    enabled,
    staleTime: 30_000,
  })

  useEffect(() => {
    if (meQuery.data) {
      setUser(meQuery.data)
    }
  }, [meQuery.data, setUser])

  const actorId = meQuery.data?.id ?? user?.id ?? null

  const tenantsQuery = useQuery({
    queryKey: synapseQueryKey(actorId, tenantId, null, 'tenants-me'),
    queryFn: getMyTenants,
    enabled: enabled && Boolean(actorId),
    staleTime: 30_000,
  })

  useEffect(() => {
    if (tenantsQuery.data) {
      setTenants(tenantsQuery.data)
    }
  }, [tenantsQuery.data, setTenants])

  const workspacesQuery = useQuery({
    queryKey: synapseQueryKey(actorId, tenantId, null, 'workspaces', {
      include_archived: true,
    }),
    queryFn: () => listWorkspaces({ include_archived: true }),
    enabled: enabled && Boolean(actorId),
    staleTime: 30_000,
  })

  useEffect(() => {
    const items = workspacesQuery.data?.items
    if (!items) return
    setWorkspaces(items)

    // Verify or select default workspace if none is currently selected
    const currentValid = activeWorkspaceId
      ? items.some((ws) => ws.id === activeWorkspaceId)
      : false
    if (!currentValid) {
      const recentId = getRecentWorkspaceId(actorId, tenantId)
      const validRecent = items.find(
        (ws) => ws.id === recentId && ws.status !== 'archived',
      )
      const defaultWs =
        items.find((ws) => ws.is_default && ws.status !== 'archived') ??
        items.find((ws) => ws.status !== 'archived') ??
        null
      setWorkspaceId(validRecent?.id ?? defaultWs?.id ?? null)
    }
  }, [
    workspacesQuery.data,
    actorId,
    tenantId,
    activeWorkspaceId,
    setWorkspaces,
    setWorkspaceId,
  ])

  const menusQuery = useQuery({
    queryKey: synapseQueryKey(actorId, tenantId, null, 'menus-me'),
    queryFn: getMyMenus,
    enabled: enabled && Boolean(actorId),
    staleTime: 30_000,
  })

  useEffect(() => {
    if (menusQuery.data) {
      setMenus(menusQuery.data)
    }
  }, [menusQuery.data, setMenus])

  const permissionsQuery = useQuery({
    queryKey: synapseQueryKey(actorId, tenantId, null, 'permissions-me'),
    queryFn: getMyPermissions,
    enabled: enabled && Boolean(actorId),
    staleTime: 30_000,
  })

  useEffect(() => {
    if (permissionsQuery.data) {
      setPermissions(permissionsQuery.data)
    }
  }, [permissionsQuery.data, setPermissions])

  const manifestQuery = useQuery({
    queryKey: ['synapse', 'runtime', 'build-manifest'],
    queryFn: getRuntimeManifest,
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  })

  const manifestReport = useMemo(() => {
    if (!manifestQuery.data) return null
    return compareBuildManifests(buildManifest, manifestQuery.data)
  }, [manifestQuery.data])

  const { platformMenus, workspaceMenus } = useMemo(() => {
    return buildDynamicMenuTree(menusQuery.data ?? [])
  }, [menusQuery.data])

  const currentTenant =
    tenants.find((item) => item.is_current) ??
    tenants.find((item) => item.tenant.id === tenantId)
  const currentWorkspace = workspaces.find((ws) => ws.id === activeWorkspaceId)

  const workspaceMembersMatch = /^\/workspaces\/([^/]+)\/members\/?$/.exec(
    location.pathname,
  )
  const membersRouteWorkspaceId = workspaceMembersMatch?.[1] ?? null
  const membersRouteWorkspaceName = useMemo(() => {
    if (!membersRouteWorkspaceId) return null
    const fromList = workspaces.find((ws) => ws.id === membersRouteWorkspaceId)
    if (fromList) return fromList.name
    const cached = queryClient.getQueryData<WorkspacePublic>(
      workspaceDetailKey(actorId, tenantId, membersRouteWorkspaceId),
    )
    return cached?.name ?? t('shell.workspace')
  }, [membersRouteWorkspaceId, workspaces, queryClient, actorId, tenantId, t])

  const breadcrumbLabel = useMemo(() => {
    if (location.pathname === '/dashboard') return t('menu.dashboard')
    if (location.pathname.startsWith('/profile')) return t('profile.title')
    if (
      location.pathname === '/workspaces' ||
      location.pathname === '/workspaces/'
    ) {
      return t('menu.workspaces')
    }
    if (location.pathname.startsWith('/w/')) {
      return currentWorkspace?.name ?? t('shell.workspace')
    }
    const matchingMenu = (menusQuery.data ?? []).find(
      (menu) => menu.route_path === location.pathname,
    )
    return matchingMenu ? t(matchingMenu.title) : location.pathname
  }, [location.pathname, currentWorkspace, menusQuery.data, t])

  const handleConfirmSignOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      await logoutSession()
    } catch {
      // Logout is idempotent; proceed with local cleanup even if network fails
    } finally {
      clearSession()
      resetContext()
      queryClient.clear()
      setSigningOut(false)
      setSignOutOpen(false)
      await navigate({ to: '/auth/login', replace: true })
    }
  }

  const displayName =
    user?.full_name?.trim() || user?.email || t('shell.account')
  const initials = displayName.slice(0, 2).toUpperCase()

  return (
    <SidebarProvider>
      <SkipToMain />
      <Sidebar collapsible='icon'>
        <SidebarHeader className='border-b'>
          <DualSwitcher onPartialSwitchError={setPartialSwitchError} />
        </SidebarHeader>

        <SidebarContent>
          {/* Active Workspace section */}
          {workspaceMenus.length > 0 && activeWorkspaceId && (
            <SidebarGroup>
              <SidebarGroupLabel>
                {currentWorkspace?.name ?? t('shell.workspaceSection')}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {workspaceMenus.map((node) => (
                    <SidebarNavItem
                      key={node.id}
                      node={node}
                      activeWorkspaceId={activeWorkspaceId}
                      pathname={location.pathname}
                    />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}

          {/* Platform / Tenant dynamic menus */}
          <SidebarGroup>
            <SidebarGroupLabel>{t('shell.platformSection')}</SidebarGroupLabel>
            <SidebarGroupContent>
              {menusQuery.isLoading ? (
                <div className='space-y-2 px-2 py-1'>
                  <Skeleton className='h-8 w-full' />
                  <Skeleton className='h-8 w-4/5' />
                  <Skeleton className='h-8 w-3/4' />
                </div>
              ) : menusQuery.isError ? (
                <div className='space-y-2 px-2 py-1'>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        asChild
                        isActive={location.pathname === '/dashboard'}
                      >
                        <Link to='/dashboard'>
                          <LayoutDashboard
                            className='size-4'
                            aria-hidden='true'
                          />
                          <span>{t('menu.dashboard')}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                  <div
                    role='alert'
                    className='rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive'
                  >
                    <p>{t('shell.menuError')}</p>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='mt-1.5 h-7 text-xs'
                      onClick={() => void menusQuery.refetch()}
                    >
                      <RefreshCw className='me-1 size-3' aria-hidden='true' />
                      {t('common.retry')}
                    </Button>
                  </div>
                </div>
              ) : platformMenus.length === 0 ? (
                <div className='space-y-2 px-2'>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        asChild
                        isActive={location.pathname === '/dashboard'}
                      >
                        <Link to='/dashboard'>
                          <LayoutDashboard
                            className='size-4'
                            aria-hidden='true'
                          />
                          <span>{t('menu.dashboard')}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                  <p className='px-2 text-xs text-muted-foreground'>
                    {t('shell.menuEmpty')}
                  </p>
                </div>
              ) : (
                <SidebarMenu>
                  {platformMenus.map((node) => (
                    <SidebarNavItem
                      key={node.id}
                      node={node}
                      activeWorkspaceId={activeWorkspaceId}
                      pathname={location.pathname}
                    />
                  ))}
                </SidebarMenu>
              )}
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className='border-t'>
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton size='lg' className='h-12'>
                    <Avatar className='size-8 rounded-lg'>
                      <AvatarFallback className='rounded-lg text-xs'>
                        {initials}
                      </AvatarFallback>
                    </Avatar>
                    <div className='grid flex-1 text-start text-xs leading-tight'>
                      <span className='truncate font-semibold'>
                        {displayName}
                      </span>
                      <span className='truncate text-muted-foreground'>
                        {user?.email ?? ''}
                      </span>
                    </div>
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side='top'
                  align='start'
                  className='w-56'
                >
                  <DropdownMenuItem asChild>
                    <Link to='/profile' search={{ tab: 'profile' }}>
                      <UserCircle className='me-2 size-4' aria-hidden='true' />
                      {t('menu.profile')}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to='/profile' search={{ tab: 'mfa' }}>
                      <ShieldCheck className='me-2 size-4' aria-hidden='true' />
                      {t('shell.securityMfa')}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant='destructive'
                    onSelect={() => setSignOutOpen(true)}
                  >
                    <LogOut className='me-2 size-4' aria-hidden='true' />
                    {t('shell.signOut')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className='min-w-0'>
        <header className='sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b bg-background/95 px-3 backdrop-blur sm:px-4'>
          <div className='flex min-w-0 items-center gap-2'>
            <SidebarTrigger className='h-11 w-11 shrink-0' />
            <Separator orientation='vertical' className='h-5' />
            <nav
              aria-label='Breadcrumb'
              className='flex min-w-0 items-center gap-1.5 text-sm'
            >
              {currentTenant && (
                <>
                  <span className='hidden max-w-40 truncate text-muted-foreground sm:inline'>
                    {currentTenant.tenant.name}
                  </span>
                  <span
                    className='hidden text-muted-foreground sm:inline'
                    aria-hidden='true'
                  >
                    /
                  </span>
                </>
              )}
              {membersRouteWorkspaceId ? (
                <>
                  <Link
                    to='/workspaces'
                    className='hidden max-w-32 truncate text-muted-foreground hover:text-foreground sm:inline'
                  >
                    {t('menu.workspaces')}
                  </Link>
                  <span
                    className='hidden text-muted-foreground sm:inline'
                    aria-hidden='true'
                  >
                    /
                  </span>
                  <span className='max-w-36 truncate text-muted-foreground'>
                    {membersRouteWorkspaceName}
                  </span>
                  <span className='text-muted-foreground' aria-hidden='true'>
                    /
                  </span>
                  <span className='truncate font-medium'>
                    {t('workspaces.members.breadcrumb')}
                  </span>
                </>
              ) : (
                <span className='truncate font-medium'>{breadcrumbLabel}</span>
              )}
            </nav>
          </div>

          <div className='flex shrink-0 items-center gap-1'>
            <LanguageSwitch className='h-11 w-11' />
            <ThemeSwitch />
          </div>
        </header>

        <ManifestMismatchBanner report={manifestReport} />

        {partialSwitchError && (
          <div className='px-4 pt-3'>
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                <span>{partialSwitchError}</span>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => {
                    setPartialSwitchError(null)
                    void workspacesQuery.refetch()
                    void menusQuery.refetch()
                    void permissionsQuery.refetch()
                  }}
                >
                  {t('common.retry')}
                </Button>
              </AlertDescription>
            </Alert>
          </div>
        )}

        <main
          id='content'
          className='min-w-0 flex-1 overflow-x-hidden p-4 sm:p-6'
        >
          <Outlet />
        </main>

        {/* Polite screen-reader announcement region for switches & copy actions */}
        <div
          key={announcementSeq}
          role='status'
          aria-live='polite'
          aria-atomic='true'
          className='sr-only'
        >
          {announcement}
        </div>
      </SidebarInset>

      <AlertDialog open={signOutOpen} onOpenChange={setSignOutOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('shell.signOutTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('shell.signOutDesc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={signingOut}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={signingOut}
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmSignOut()
              }}
            >
              {t('shell.signOut')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SidebarProvider>
  )
}
