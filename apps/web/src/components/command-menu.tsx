import { useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { ArrowRight, ChevronRight, Laptop, Moon, Sun, X } from 'lucide-react'
import { type Locale, translate, useI18n } from '@/lib/i18n'
import { workspaceQueryPrefix } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import {
  resolveWorkspaceSwitchPath,
  setRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import { useSearch } from '@/context/search-provider'
import { useTheme } from '@/context/theme-provider'
import {
  buildDynamicMenuTree,
  resolveMenuRoutePath,
  type MenuTreeNode,
} from '@/modules/platform/shell/menu-tree'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useSidebar } from '@/components/ui/sidebar'

export type QuickNavigationEntry = {
  id: string
  kind: 'route' | 'workspace-switch' | 'command'
  title: string
  aliases: string[]
  breadcrumbs: string[]
  href?: string
  workspaceId?: string
  current?: boolean
  run?: () => void
}

export function filterQuickNavigationEntries(
  entries: QuickNavigationEntry[],
  query: string,
): QuickNavigationEntry[] {
  const search = query.trim()
  if (!search) return entries
  const lowerSearch = search.toLocaleLowerCase()
  return entries.filter((entry) =>
    [entry.title, ...entry.aliases, ...entry.breadcrumbs].some(
      (label) =>
        label.includes(search) ||
        label.toLocaleLowerCase().includes(lowerSearch),
    ),
  )
}

function bilingualAliases(keyOrText: string, extra: string[] = []): string[] {
  return Array.from(
    new Set([
      keyOrText,
      translate(keyOrText, 'zh-CN'),
      translate(keyOrText, 'en-US'),
      ...extra,
    ]),
  )
}

function isInternalRoute(href: string): boolean {
  return (
    href.startsWith('/') &&
    !href.startsWith('//') &&
    href.indexOf(String.fromCharCode(92)) === -1
  )
}

function isActiveRoute(pathname: string, href: string): boolean {
  if (href === '/dashboard' || href === '/') {
    return pathname === href
  }
  return pathname === href || pathname.startsWith(`${href}/`)
}

function flattenMenuTree(
  nodes: readonly MenuTreeNode[],
  activeWorkspaceId: string | null,
  sectionLabel: string,
  locale: Locale,
  pathname: string,
  ancestors: string[] = [],
): QuickNavigationEntry[] {
  const entries: QuickNavigationEntry[] = []
  for (const node of nodes) {
    const title = translate(node.title, locale)
    if (node.children.length > 0) {
      entries.push(
        ...flattenMenuTree(
          node.children,
          activeWorkspaceId,
          sectionLabel,
          locale,
          pathname,
          [...ancestors, title],
        ),
      )
      continue
    }

    const href = resolveMenuRoutePath(node.routePath, activeWorkspaceId)
    if (!href || !isInternalRoute(href)) continue
    entries.push({
      id: `route:${node.id}:${href}`,
      kind: 'route',
      title,
      aliases: bilingualAliases(node.title, [href]),
      breadcrumbs: [sectionLabel, ...ancestors],
      href,
      current: isActiveRoute(pathname, href),
    })
  }
  return entries
}

export function CommandMenu() {
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()
  const { t, locale, setLocale } = useI18n()
  const { setTheme } = useTheme()
  const { open, setOpen, triggerRef } = useSearch()
  const { setOpenMobile } = useSidebar()

  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const menus = useContextStore((s) => s.menus)
  const tenants = useContextStore((s) => s.tenants)
  const workspaces = useContextStore((s) => s.workspaces)
  const activeWorkspaceId = useContextStore((s) => s.workspaceId)
  const setWorkspaceId = useContextStore((s) => s.setWorkspaceId)
  const announce = useContextStore((s) => s.announce)

  const [query, setQuery] = useState('')
  const [activeEntryId, setActiveEntryId] = useState('')
  const closeReason = useRef<'dismiss' | 'destination'>('dismiss')

  const pathname = location.pathname

  const currentTenant =
    tenants.find((item) => item.is_current) ??
    tenants.find((item) => item.tenant.id === tenantId)
  const currentWorkspace = workspaces.find((ws) => ws.id === activeWorkspaceId)

  const navigationEntries = useMemo(() => {
    const { platformMenus, workspaceMenus } = buildDynamicMenuTree(menus)
    const entries: QuickNavigationEntry[] = []

    if (activeWorkspaceId && workspaceMenus.length > 0) {
      entries.push(
        ...flattenMenuTree(
          workspaceMenus,
          activeWorkspaceId,
          currentWorkspace?.name ?? t('shell.workspaceSection'),
          locale,
          pathname,
        ),
      )
    }

    entries.push(
      ...flattenMenuTree(
        platformMenus,
        activeWorkspaceId,
        t('shell.platformSection'),
        locale,
        pathname,
      ),
    )

    const seenHrefs = new Set(entries.map((entry) => entry.href))
    const fallbackRoutes: Array<{
      href: string
      titleKey: string
      sectionKey: string
    }> = [
      {
        href: '/dashboard',
        titleKey: 'menu.dashboard',
        sectionKey: 'shell.platformSection',
      },
      {
        href: '/workspaces',
        titleKey: 'menu.workspaces',
        sectionKey: 'shell.platformSection',
      },
      {
        href: '/profile',
        titleKey: 'profile.title',
        sectionKey: 'shell.nav.personal',
      },
    ]

    for (const fallback of fallbackRoutes) {
      if (seenHrefs.has(fallback.href)) continue
      seenHrefs.add(fallback.href)
      entries.push({
        id: `route:core:${fallback.href}`,
        kind: 'route',
        title: t(fallback.titleKey),
        aliases: bilingualAliases(fallback.titleKey, [fallback.href]),
        breadcrumbs: [t(fallback.sectionKey)],
        href: fallback.href,
        current: isActiveRoute(pathname, fallback.href),
      })
    }

    return entries
  }, [menus, activeWorkspaceId, currentWorkspace?.name, locale, pathname, t])

  const workspaceEntries = useMemo<QuickNavigationEntry[]>(() => {
    const tenantName = currentTenant?.tenant.name ?? t('shell.tenant')
    return workspaces.map((ws) => ({
      id: `workspace:${ws.id}`,
      kind: 'workspace-switch',
      title: ws.name,
      aliases: [ws.slug, t(`role.${ws.my_role}`)],
      breadcrumbs: [
        tenantName,
        t(`role.${ws.my_role}`),
        ...(ws.status === 'archived' ? [t('common.archived')] : []),
      ],
      workspaceId: ws.id,
      current: ws.id === activeWorkspaceId,
    }))
  }, [workspaces, currentTenant?.tenant.name, activeWorkspaceId, t])

  const commandEntries = useMemo<QuickNavigationEntry[]>(
    () => [
      {
        id: 'command:theme-light',
        kind: 'command',
        title: t('common.light'),
        aliases: bilingualAliases('common.light', ['light', 'theme']),
        breadcrumbs: [t('shell.quickNavGroupCommands'), t('shell.quickNavTheme')],
        run: () => setTheme('light'),
      },
      {
        id: 'command:theme-dark',
        kind: 'command',
        title: t('common.dark'),
        aliases: bilingualAliases('common.dark', ['dark', 'theme']),
        breadcrumbs: [t('shell.quickNavGroupCommands'), t('shell.quickNavTheme')],
        run: () => setTheme('dark'),
      },
      {
        id: 'command:theme-system',
        kind: 'command',
        title: t('common.system'),
        aliases: bilingualAliases('common.system', ['system', 'theme']),
        breadcrumbs: [t('shell.quickNavGroupCommands'), t('shell.quickNavTheme')],
        run: () => setTheme('system'),
      },
      {
        id: 'command:language-zh',
        kind: 'command',
        title: t('shell.quickNavLangZh'),
        aliases: bilingualAliases('shell.quickNavLangZh', ['中文', 'zh-CN']),
        breadcrumbs: [
          t('shell.quickNavGroupCommands'),
          t('shell.quickNavLanguage'),
        ],
        run: () => setLocale('zh-CN'),
      },
      {
        id: 'command:language-en',
        kind: 'command',
        title: t('shell.quickNavLangEn'),
        aliases: bilingualAliases('shell.quickNavLangEn', [
          'English',
          'en-US',
        ]),
        breadcrumbs: [
          t('shell.quickNavGroupCommands'),
          t('shell.quickNavLanguage'),
        ],
        run: () => setLocale('en-US'),
      },
    ],
    [setLocale, setTheme, t],
  )

  const navigationResults = useMemo(
    () => filterQuickNavigationEntries(navigationEntries, query),
    [navigationEntries, query],
  )
  const switchResults = useMemo(
    () => filterQuickNavigationEntries(workspaceEntries, query),
    [workspaceEntries, query],
  )
  const commandResults = useMemo(
    () => filterQuickNavigationEntries(commandEntries, query),
    [commandEntries, query],
  )
  const allVisibleEntries = useMemo(
    () => [...navigationResults, ...switchResults, ...commandResults],
    [navigationResults, switchResults, commandResults],
  )

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen)
    if (!nextOpen) {
      setQuery('')
      setActiveEntryId('')
    }
  }

  const activateEntry = (entry: QuickNavigationEntry) => {
    if (entry.kind === 'command') {
      closeReason.current = 'dismiss'
      handleOpenChange(false)
      entry.run?.()
      return
    }

    if (entry.kind === 'workspace-switch' && entry.workspaceId) {
      const targetWs = workspaces.find((ws) => ws.id === entry.workspaceId)
      if (!targetWs) return
      const oldWorkspaceId = activeWorkspaceId
      if (targetWs.id !== activeWorkspaceId) {
        setWorkspaceId(targetWs.id)
        if (user?.id && tenantId) {
          if (targetWs.status !== 'archived') {
            setRecentWorkspaceId(user.id, tenantId, targetWs.id)
          }
          if (oldWorkspaceId) {
            queryClient.removeQueries({
              queryKey: workspaceQueryPrefix(user.id, tenantId, oldWorkspaceId),
            })
          }
        }
        announce(t('shell.switchedWorkspace', { name: targetWs.name }))
      }
      closeReason.current = 'destination'
      handleOpenChange(false)
      setOpenMobile(false)
      const targetPath = resolveWorkspaceSwitchPath(pathname, targetWs.id)
      if (targetPath) {
        void navigate({ to: targetPath as '/dashboard' })
      }
      return
    }

    if (!entry.href || !isInternalRoute(entry.href)) return
    closeReason.current = 'destination'
    handleOpenChange(false)
    setOpenMobile(false)
    void navigate({ to: entry.href as '/dashboard' })
  }

  const scopeLabel = currentTenant
    ? currentWorkspace
      ? `${currentWorkspace.name} · ${currentTenant.tenant.name}`
      : currentTenant.tenant.name
    : t('shell.quickNav')

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-quick-navigation='true'
        className='max-h-[calc(100dvh-1rem)] w-[min(36rem,calc(100vw-1rem))] gap-0 overflow-hidden p-0 sm:max-w-xl'
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (closeReason.current !== 'destination') {
            triggerRef.current?.focus()
          }
          closeReason.current = 'dismiss'
        }}
      >
        <DialogHeader className='sr-only'>
          <DialogTitle>{t('shell.quickNav')}</DialogTitle>
          <DialogDescription>{t('shell.quickNavDesc')}</DialogDescription>
        </DialogHeader>
        <Command
          shouldFilter={false}
          value={activeEntryId}
          onValueChange={setActiveEntryId}
          className='max-h-[calc(100dvh-1rem)]'
        >
          <div className='relative'>
            <CommandInput
              aria-label={t('shell.quickNavPlaceholder')}
              placeholder={t('shell.quickNavPlaceholder')}
              value={query}
              onValueChange={setQuery}
              onKeyDown={(event) => {
                if (
                  (event.key === 'Home' || event.key === 'End') &&
                  !event.nativeEvent.isComposing &&
                  allVisibleEntries.length
                ) {
                  event.preventDefault()
                  setActiveEntryId(
                    event.key === 'Home'
                      ? allVisibleEntries[0].id
                      : allVisibleEntries[allVisibleEntries.length - 1].id,
                  )
                }
              }}
              className='pe-12'
            />
            <DialogClose asChild>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='absolute inset-e-2 top-1/2 size-8 -translate-y-1/2'
                aria-label={t('shell.quickNavClose')}
              >
                <X aria-hidden='true' className='size-4' />
              </Button>
            </DialogClose>
          </div>
          <div className='border-b px-4 py-2'>
            <p className='truncate text-xs font-medium text-foreground'>
              {scopeLabel}
            </p>
            <p className='text-xs text-muted-foreground'>
              {t('shell.quickNavDesc')}
            </p>
          </div>
          {query.trim() && allVisibleEntries.length === 0 ? (
            <div
              role='status'
              aria-live='polite'
              className='flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm text-muted-foreground'
            >
              <span>{t('shell.quickNavNoResults')}</span>
              <Button
                type='button'
                size='sm'
                variant='ghost'
                onClick={() => setQuery('')}
              >
                {t('shell.quickNavClear')}
              </Button>
            </div>
          ) : null}
          <CommandList className='max-h-[min(65dvh,28rem)] overflow-y-auto px-1'>
            {navigationResults.length > 0 && (
              <CommandGroup heading={t('shell.quickNavGroupRoutes')}>
                {navigationResults.map((entry) => (
                  <CommandItem
                    key={entry.id}
                    value={entry.id}
                    aria-label={
                      entry.title +
                      ', ' +
                      entry.breadcrumbs.join(' / ') +
                      (entry.current ? `, ${t('shell.quickNavCurrent')}` : '')
                    }
                    aria-current={entry.current ? 'page' : undefined}
                    onSelect={() => activateEntry(entry)}
                    className='items-start py-3'
                  >
                    <ArrowRight
                      aria-hidden='true'
                      className='mt-0.5 size-4 shrink-0'
                    />
                    <span className='min-w-0 flex-1'>
                      <span className='block break-words'>{entry.title}</span>
                      <span className='block break-words text-xs text-muted-foreground'>
                        {entry.breadcrumbs.join(' / ')}
                      </span>
                    </span>
                    {entry.current ? (
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {t('shell.quickNavCurrent')}
                      </span>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {switchResults.length > 0 && (
              <CommandGroup heading={t('shell.quickNavGroupWorkspaces')}>
                {switchResults.map((entry) => (
                  <CommandItem
                    key={entry.id}
                    value={entry.id}
                    aria-label={`${entry.title}, ${entry.breadcrumbs.join(' / ')}`}
                    aria-current={entry.current ? 'page' : undefined}
                    onSelect={() => activateEntry(entry)}
                    className='items-start py-3'
                  >
                    <ChevronRight
                      aria-hidden='true'
                      className='mt-0.5 size-4 shrink-0'
                    />
                    <span className='min-w-0 flex-1'>
                      <span className='block break-words'>{entry.title}</span>
                      <span className='block break-words text-xs text-muted-foreground'>
                        {entry.breadcrumbs.join(' / ')}
                      </span>
                    </span>
                    {entry.current ? (
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {t('shell.quickNavCurrent')}
                      </span>
                    ) : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {commandResults.length > 0 && (
              <>
                {(navigationResults.length > 0 || switchResults.length > 0) && (
                  <CommandSeparator />
                )}
                <CommandGroup heading={t('shell.quickNavGroupCommands')}>
                  {commandResults.some((entry) =>
                    entry.id.startsWith('command:theme-'),
                  ) && (
                    <div className='px-2 pb-1 text-xs font-medium text-muted-foreground'>
                      {t('shell.quickNavTheme')}
                    </div>
                  )}
                  {commandResults
                    .filter((entry) => entry.id.startsWith('command:theme-'))
                    .map((entry) => (
                      <CommandItem
                        key={entry.id}
                        value={entry.id}
                        onSelect={() => activateEntry(entry)}
                      >
                        {entry.id === 'command:theme-light' ? (
                          <Sun aria-hidden='true' />
                        ) : null}
                        {entry.id === 'command:theme-dark' ? (
                          <Moon aria-hidden='true' />
                        ) : null}
                        {entry.id === 'command:theme-system' ? (
                          <Laptop aria-hidden='true' />
                        ) : null}
                        <span>{entry.title}</span>
                      </CommandItem>
                    ))}
                  {commandResults.some((entry) =>
                    entry.id.startsWith('command:language-'),
                  ) && (
                    <div className='px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground'>
                      {t('shell.quickNavLanguage')}
                    </div>
                  )}
                  {commandResults
                    .filter((entry) => entry.id.startsWith('command:language-'))
                    .map((entry) => (
                      <CommandItem
                        key={entry.id}
                        value={entry.id}
                        onSelect={() => activateEntry(entry)}
                      >
                        <span>{entry.title}</span>
                      </CommandItem>
                    ))}
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
