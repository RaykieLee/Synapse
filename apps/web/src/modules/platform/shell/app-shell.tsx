import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useLocation } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  ChevronRight,
  ClipboardList,
  LayoutDashboard,
  RefreshCw,
} from 'lucide-react'
import type { WorkspacePublic } from '@/api/generated'
import { getCookie } from '@/lib/cookies'
import { translate, useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import {
  getRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import { LayoutProvider, useLayout } from '@/context/layout-provider'
import { SearchProvider } from '@/context/search-provider'
import {
  getMyMenus,
  getMyPermissions,
  getRuntimeManifest,
} from '@/modules/platform/api/navigation'
import { getMyTenants } from '@/modules/platform/api/tenants'
import { getMe } from '@/modules/platform/api/users'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { buildManifest } from '@/modules/build-manifest'
import { compareBuildManifests } from '@/modules/manifest-compatibility'
import { createWorkspaceSupervisionPath } from '@/modules/platform/auth/login-preferences'
import { workspaceDetailKey } from '@/modules/platform/workspaces/workspace-helpers'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
  SidebarProvider,
  SidebarRail,
} from '@/components/ui/sidebar'
import { Skeleton } from '@/components/ui/skeleton'
import { ConfigDrawer } from '@/components/config-drawer'
import { LanguageSwitch } from '@/components/language-switch'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { NavGroup } from '@/components/layout/nav-group'
import { NavUser } from '@/components/layout/nav-user'
import { type NavItem } from '@/components/layout/types'
import { Search } from '@/components/search'
import { SkipToMain } from '@/components/skip-to-main'
import { ThemeSwitch } from '@/components/theme-switch'
import { DualSwitcher } from './dual-switcher'
import { resolveMenuIcon } from './icon-map'
import { ManifestMismatchBanner } from './manifest-mismatch-banner'
import {
  buildDynamicMenuTree,
  findMenuBreadcrumbChain,
  partitionSidebarMenuGroups,
  resolveMenuRoutePath,
  type MenuTreeNode,
} from './menu-tree'

type BreadcrumbSegment = {
  title: string
  url?: string
}

function menuTreeToNavItems(
  nodes: readonly MenuTreeNode[],
  activeWorkspaceId: string | null,
  locale: ReturnType<typeof useI18n>['locale'],
): NavItem[] {
  const result: NavItem[] = []
  for (const node of nodes) {
    const icon = resolveMenuIcon(node.icon)
    const title = translate(node.title, locale)

    if (node.children.length > 0) {
      const children = menuTreeToNavItems(
        node.children,
        activeWorkspaceId,
        locale,
      )
      if (children.length > 0) {
        result.push({
          id: node.id,
          title,
          icon,
          items: children,
        })
      }
      continue
    }

    const url = resolveMenuRoutePath(node.routePath, activeWorkspaceId)
    if (!url) continue
    result.push({
      id: node.id,
      title,
      icon,
      url,
    })
  }
  return result
}

function routeBackTarget(pathname: string): string | null {
  if (/^\/workspaces\/[^/]+\/members\/?$/.test(pathname)) {
    return '/workspaces'
  }
  const workspaceNestedMatch = /^(\/w\/[^/]+\/[^/]+)\/.+$/.exec(pathname)
  if (workspaceNestedMatch) {
    return workspaceNestedMatch[1]
  }
  return null
}

function RouteBackButton({ pathname }: { pathname: string }) {
  const { t } = useI18n()
  const target = routeBackTarget(pathname)
  if (!target) return null

  return (
    <Button asChild variant='ghost' size='icon' className='size-8 shrink-0'>
      <Link
        to={target as never}
        aria-label={t('shell.back')}
        title={t('shell.back')}
      >
        <ArrowLeft className='size-4' aria-hidden='true' />
      </Link>
    </Button>
  )
}

export function AppShell() {
  const defaultOpen = getCookie('sidebar_state') !== 'false'
  return (
    <LayoutProvider>
      <SidebarProvider defaultOpen={defaultOpen}>
        <SearchProvider>
          <SkipToMain />
          <AppShellInner />
        </SearchProvider>
      </SidebarProvider>
    </LayoutProvider>
  )
}

function AppShellInner() {
  const { t, locale } = useI18n()
  const location = useLocation()
  const queryClient = useQueryClient()
  const { collapsible, variant } = useLayout()

  const accessToken = useAuthStore((s) => s.accessToken)
  const tenantId = useAuthStore((s) => s.tenantId)
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)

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

  const isSuperuser = Boolean(user?.is_superuser)
  const { tenantMenus, governanceMenus } = useMemo(
    () => partitionSidebarMenuGroups(platformMenus, { isSuperuser }),
    [platformMenus, isSuperuser],
  )

  const currentTenant =
    tenants.find((item) => item.is_current) ??
    tenants.find((item) => item.tenant.id === tenantId)
  const currentWorkspace = workspaces.find((ws) => ws.id === activeWorkspaceId)

  const workspaceNavItems = useMemo(() => {
    const items = menuTreeToNavItems(workspaceMenus, activeWorkspaceId, locale)
    if (
      !currentWorkspace ||
      currentWorkspace.status !== 'active' ||
      currentWorkspace.slug !== 'loongxiaodu'
    ) {
      return items
    }
    return [
      {
        id: 'workspace:loongxiaodu-supervision',
        title: t('supervision.navigation'),
        icon: ClipboardList,
        url: createWorkspaceSupervisionPath(currentWorkspace.id, 'board'),
      },
      ...items,
    ]
  }, [workspaceMenus, activeWorkspaceId, locale, currentWorkspace, t])

  const tenantNavItems = useMemo(
    () => menuTreeToNavItems(tenantMenus, activeWorkspaceId, locale),
    [tenantMenus, activeWorkspaceId, locale],
  )

  const governanceNavItems = useMemo(
    () => menuTreeToNavItems(governanceMenus, activeWorkspaceId, locale),
    [governanceMenus, activeWorkspaceId, locale],
  )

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

  const breadcrumbs = useMemo<BreadcrumbSegment[]>(() => {
    const segments: BreadcrumbSegment[] = []
    if (currentTenant) {
      segments.push({ title: currentTenant.tenant.name })
    }

    const pathname = location.pathname
    if (pathname === '/dashboard') {
      segments.push({ title: t('menu.dashboard') })
      return segments
    }
    if (pathname.startsWith('/profile')) {
      segments.push({ title: t('profile.title') })
      return segments
    }
    if (pathname === '/workspaces' || pathname === '/workspaces/') {
      segments.push({ title: t('menu.workspaces') })
      return segments
    }
    if (membersRouteWorkspaceId) {
      segments.push(
        { title: t('menu.workspaces'), url: '/workspaces' },
        { title: membersRouteWorkspaceName ?? t('shell.workspace') },
        { title: t('workspaces.members.breadcrumb') },
      )
      return segments
    }
    if (pathname.startsWith('/w/')) {
      const wsMatch = /^\/w\/([^/]+)/.exec(pathname)
      const routeWsId = wsMatch?.[1] ?? activeWorkspaceId
      const routeWs = workspaces.find((ws) => ws.id === routeWsId)
      segments.push(
        { title: t('menu.workspaces'), url: '/workspaces' },
        { title: routeWs?.name ?? currentWorkspace?.name ?? t('shell.workspace') },
      )
      const wsChain = findMenuBreadcrumbChain(
        workspaceMenus,
        pathname,
        routeWsId,
      )
      if (wsChain.length > 0) {
        for (const node of wsChain) {
          segments.push({ title: t(node.title) })
        }
      } else if (pathname.includes('/items')) {
        segments.push({ title: t('menu.items') })
      }
      return segments
    }

    const menuChain = findMenuBreadcrumbChain(
      platformMenus,
      pathname,
      activeWorkspaceId,
    )
    if (menuChain.length > 0) {
      menuChain.forEach((node, idx) => {
        const isLast = idx === menuChain.length - 1
        const resolved = resolveMenuRoutePath(node.routePath, activeWorkspaceId)
        segments.push({
          title: t(node.title),
          url: !isLast && resolved ? resolved : undefined,
        })
      })
      return segments
    }

    const matchingMenu = (menusQuery.data ?? []).find(
      (menu) => menu.route_path === pathname,
    )
    segments.push({
      title: matchingMenu ? t(matchingMenu.title) : pathname,
    })
    return segments
  }, [
    currentTenant,
    location.pathname,
    membersRouteWorkspaceId,
    membersRouteWorkspaceName,
    activeWorkspaceId,
    workspaces,
    currentWorkspace?.name,
    workspaceMenus,
    platformMenus,
    menusQuery.data,
    t,
  ])

  const displayName =
    user?.full_name?.trim() || user?.email || t('shell.account')

  // 督办页面要满屏铺满（与独立访问 ?embed=1 一致），
  // 因此命中该路径时跳过外壳的侧边栏、头部与面包屑。
  const isFullBleedSupervision = /^\/w\/[^/]+\/supervision\/?$/.test(
    location.pathname,
  )
  if (isFullBleedSupervision) {
    return <Outlet />
  }

  return (
    <>
      <Sidebar collapsible={collapsible} variant={variant}>
        <SidebarHeader>
          <DualSwitcher onPartialSwitchError={setPartialSwitchError} />
        </SidebarHeader>

        <SidebarContent>
          {/* Group 1: Active Workspace business modules */}
          {workspaceNavItems.length > 0 && activeWorkspaceId && (
            <NavGroup
              title={currentWorkspace?.name ?? t('shell.workspaceSection')}
              items={workspaceNavItems}
            />
          )}

          {/* Group 2: Organization & System (tenant-scoped) */}
          {menusQuery.isLoading ? (
            <SidebarGroup>
              <SidebarGroupLabel>{t('shell.tenantSection')}</SidebarGroupLabel>
              <SidebarGroupContent>
                <div className='space-y-2 px-2 py-1'>
                  <Skeleton className='h-8 w-full' />
                  <Skeleton className='h-8 w-4/5' />
                  <Skeleton className='h-8 w-3/4' />
                </div>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : menusQuery.isError ? (
            <SidebarGroup>
              <SidebarGroupLabel>{t('shell.tenantSection')}</SidebarGroupLabel>
              <SidebarGroupContent>
                <div className='space-y-2 px-2 py-1'>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        asChild
                        isActive={location.pathname === '/dashboard'}
                        tooltip={t('menu.dashboard')}
                      >
                        <Link to='/dashboard'>
                          <LayoutDashboard aria-hidden='true' />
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
              </SidebarGroupContent>
            </SidebarGroup>
          ) : tenantNavItems.length === 0 ? (
            <SidebarGroup>
              <SidebarGroupLabel>{t('shell.tenantSection')}</SidebarGroupLabel>
              <SidebarGroupContent>
                <div className='space-y-2 px-2'>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        asChild
                        isActive={location.pathname === '/dashboard'}
                        tooltip={t('menu.dashboard')}
                      >
                        <Link to='/dashboard'>
                          <LayoutDashboard aria-hidden='true' />
                          <span>{t('menu.dashboard')}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                  <p className='px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden'>
                    {t('shell.menuEmpty')}
                  </p>
                </div>
              </SidebarGroupContent>
            </SidebarGroup>
          ) : (
            <NavGroup
              title={t('shell.tenantSection')}
              items={tenantNavItems}
            />
          )}

          {/* Group 3: Platform Governance (superuser only) */}
          {!menusQuery.isLoading &&
            !menusQuery.isError &&
            governanceNavItems.length > 0 && (
              <NavGroup
                title={t('shell.governanceSection')}
                items={governanceNavItems}
              />
            )}
        </SidebarContent>

        <SidebarFooter>
          <NavUser
            user={{
              name: displayName,
              email: user?.email ?? '',
              avatar: '',
            }}
          />
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset
        className={cn(
          'min-w-0',
          '@container/content',
          'has-data-[layout=fixed]:h-svh',
          'peer-data-[variant=inset]:has-data-[layout=fixed]:h-[calc(100svh-(var(--spacing)*4))]',
        )}
      >
        <Header fixed className='border-b bg-background/95 backdrop-blur'>
          <RouteBackButton pathname={location.pathname} />
          <nav
            aria-label={t('shell.breadcrumb')}
            className='min-w-0 flex-1'
          >
            <ol className='flex items-center gap-1 whitespace-nowrap text-sm'>
              {breadcrumbs.map((segment, index) => {
                const isLast = index === breadcrumbs.length - 1
                return (
                  <li
                    key={`${segment.title}-${segment.url ?? index}`}
                    className={cn(
                      'min-w-0 items-center gap-1',
                      isLast
                        ? 'flex'
                        : 'hidden max-w-40 shrink @4xl/content:flex',
                    )}
                  >
                    {index > 0 ? (
                      <ChevronRight
                        aria-hidden='true'
                        className='hidden size-3 shrink-0 text-muted-foreground @4xl/content:block'
                      />
                    ) : null}
                    {isLast || !segment.url ? (
                      <span
                        aria-current={isLast ? 'page' : undefined}
                        title={segment.title}
                        className={cn(
                          'truncate',
                          isLast
                            ? 'font-medium text-foreground'
                            : 'text-muted-foreground',
                        )}
                      >
                        {segment.title}
                      </span>
                    ) : (
                      <Link
                        to={segment.url as never}
                        title={segment.title}
                        className='truncate text-muted-foreground transition-colors hover:text-foreground'
                      >
                        {segment.title}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ol>
          </nav>

          <div className='ms-auto flex shrink-0 items-center gap-1 sm:gap-2 xl:gap-4'>
            <Search />
            <LanguageSwitch />
            <ThemeSwitch />
            <ConfigDrawer />
          </div>
        </Header>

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

        <Main id='content' className='min-w-0 flex-1 overflow-x-hidden'>
          <Outlet />
        </Main>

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
    </>
  )
}
