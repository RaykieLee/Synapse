import { type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ShieldOff } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

export function PermissionGuard({
  permission,
  children,
}: {
  permission: string
  children: ReactNode
}) {
  const { t } = useI18n()
  const user = useAuthStore((s) => s.user)
  const permissions = useContextStore((s) => s.permissions)
  const menus = useContextStore((s) => s.menus)

  const permissionsLoaded =
    Boolean(user) &&
    (permissions.length > 0 || menus.length > 0 || Boolean(user?.is_superuser))
  const allowed = Boolean(user?.is_superuser) || permissions.includes(permission)

  if (permissionsLoaded && !allowed) {
    return (
      <Card className='mx-auto max-w-xl'>
        <CardHeader>
          <div className='flex items-center gap-2 text-destructive'>
            <ShieldOff className='size-5' aria-hidden='true' />
            <CardTitle>{t('rbac.forbiddenTitle')}</CardTitle>
          </div>
          <CardDescription>
            {t('rbac.forbiddenDesc', { permission })}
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

  return <>{children}</>
}
