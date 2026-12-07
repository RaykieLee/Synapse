import { useMemo } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { ArrowLeft, ChevronRight, ShieldOff } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { resolveMenuIcon } from './icon-map'
import { buildDynamicMenuTree, findMenuBreadcrumbChain } from './menu-tree'

export interface PlaceholderRoutePageProps {
  titleKey: string
  permissionCode?: string
  scopeLabel?: string
  waveLabel?: string
}

export function PlaceholderRoutePage({
  titleKey,
  permissionCode,
  scopeLabel,
}: PlaceholderRoutePageProps) {
  const { t } = useI18n()
  const pathname = useLocation({ select: (location) => location.pathname })
  const user = useAuthStore((s) => s.user)
  const menus = useContextStore((s) => s.menus)
  const permissions = useContextStore((s) => s.permissions)
  const { platformMenus } = useMemo(() => buildDynamicMenuTree(menus), [menus])
  const chain = findMenuBreadcrumbChain(platformMenus, pathname, null)
  const matchingMenu = chain[chain.length - 1]
  const category =
    matchingMenu?.routePath === pathname.replace(/\/+$/, '') ? matchingMenu : undefined
  const entries = category?.children.filter((child) => child.routePath)

  const allowed = hasPermission(
    permissions,
    permissionCode,
    Boolean(user?.is_superuser),
  )

  if (!allowed && permissionCode) {
    return (
      <div className='mx-auto flex max-w-xl flex-col gap-4 py-8'>
        <Card>
          <CardHeader>
            <div className='flex items-center gap-2 text-destructive'>
              <ShieldOff className='size-5' aria-hidden='true' />
              <CardTitle>{t('placeholder.forbiddenTitle')}</CardTitle>
            </div>
            <CardDescription>
              {t('placeholder.forbiddenDesc', { permission: permissionCode })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant='outline'>
              <Link to='/dashboard'>
                <ArrowLeft className='me-1.5 size-4' aria-hidden='true' />
                {t('common.goDashboard')}
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (category && entries?.length) {
    return (
      <section className='space-y-4'>
        <h1 className='text-2xl font-semibold tracking-tight'>{t(category.title)}</h1>
        <ul className='grid gap-3 @xl/content:grid-cols-2 @4xl/content:grid-cols-3'>
          {entries.map((entry) => {
            const Icon = resolveMenuIcon(entry.icon)
            return (
              <li key={entry.id}>
                <Link
                  to={entry.routePath as never}
                  className='flex h-full min-h-14 items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring'
                >
                  {Icon && <Icon aria-hidden='true' className='size-4 shrink-0 text-muted-foreground' />}
                  <span className='flex-1 wrap-anywhere'>{t(entry.title)}</span>
                  <ChevronRight aria-hidden='true' className='size-4 shrink-0 text-muted-foreground' />
                </Link>
              </li>
            )
          })}
        </ul>
      </section>
    )
  }

  return (
    <div className='space-y-4'>
      <h1 className='text-2xl font-semibold tracking-tight'>{t(titleKey)}</h1>
      <Card className='max-w-xl'>
        <CardHeader>
          <CardTitle className='text-base'>{t('shell.comingSoonTitle')}</CardTitle>
          <CardDescription>{t('placeholder.desc')}</CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          {(scopeLabel || permissionCode) && (
            <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
              {scopeLabel && <Badge variant='outline'>{scopeLabel}</Badge>}
              {permissionCode && (
                <code className='rounded bg-muted px-2 py-0.5 text-foreground'>
                  {permissionCode}
                </code>
              )}
            </div>
          )}
          <Button asChild variant='outline' size='sm'>
            <Link to='/dashboard'>
              <ArrowLeft className='size-4' aria-hidden='true' />
              {t('common.goDashboard')}
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
