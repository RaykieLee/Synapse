import { Link } from '@tanstack/react-router'
import { ArrowLeft, ShieldOff, Sparkles } from 'lucide-react'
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
  const user = useAuthStore((s) => s.user)
  const permissions = useContextStore((s) => s.permissions)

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

  return (
    <div className='space-y-6'>
      <div className='flex flex-wrap items-start justify-between gap-4'>
        <div className='space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-bold tracking-tight'>{t(titleKey)}</h1>
            <Badge variant='secondary' className='gap-1'>
              <Sparkles className='size-3.5' aria-hidden='true' />
              {t('shell.comingSoonTitle')}
            </Badge>
          </div>
          <p className='text-sm text-muted-foreground'>
            {t('placeholder.desc')}
          </p>
        </div>
        <Button asChild variant='outline' size='sm'>
          <Link to='/dashboard'>
            <ArrowLeft className='me-1.5 size-4' aria-hidden='true' />
            {t('common.goDashboard')}
          </Link>
        </Button>
      </div>

      <Card className='border-dashed'>
        <CardHeader>
          <CardTitle className='text-base'>{t('shell.comingSoonTitle')}</CardTitle>
          <CardDescription>{t('placeholder.desc')}</CardDescription>
        </CardHeader>
        {(scopeLabel || permissionCode) && (
          <CardContent className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
            {scopeLabel && <Badge variant='outline'>{scopeLabel}</Badge>}
            {permissionCode && (
              <code className='rounded bg-muted px-2 py-0.5 text-foreground'>
                {permissionCode}
              </code>
            )}
          </CardContent>
        )}
      </Card>
    </div>
  )
}
