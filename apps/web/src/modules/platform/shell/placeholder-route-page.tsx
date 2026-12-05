import { Link } from '@tanstack/react-router'
import { Construction, ShieldOff } from 'lucide-react'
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
  scopeLabel = 'Tenant Scope',
  waveLabel = 'Wave 2–4',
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
      <Card className='mx-auto max-w-xl'>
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
            <Link to='/dashboard'>{t('common.goDashboard')}</Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className='mx-auto max-w-2xl'>
      <CardHeader>
        <div className='flex flex-wrap items-center gap-2'>
          <Badge variant='secondary'>{scopeLabel}</Badge>
          <Badge variant='outline'>{waveLabel}</Badge>
        </div>
        <CardTitle className='mt-2 flex items-center gap-2 text-xl'>
          <Construction className='size-5 text-primary' aria-hidden='true' />
          {t(titleKey)}
        </CardTitle>
        <CardDescription>{t('placeholder.desc')}</CardDescription>
      </CardHeader>
      <CardContent className='flex flex-wrap items-center justify-between gap-3'>
        {permissionCode && (
          <code className='rounded bg-muted px-2 py-1 text-xs'>
            {permissionCode}
          </code>
        )}
        <Button asChild variant='outline' size='sm'>
          <Link to='/dashboard'>{t('common.goDashboard')}</Link>
        </Button>
      </CardContent>
    </Card>
  )
}
