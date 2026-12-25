import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertTriangle,
  Archive,
  Layers,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { useContextStore } from '@/stores/context-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type { WorkspaceRecoveryClassification } from './workspace-error'

export interface WorkspaceRecoveryProps {
  classification: WorkspaceRecoveryClassification
  failedWorkspaceId: string
  onRetry?: () => void
}

export function WorkspaceRecovery({
  classification,
  failedWorkspaceId,
  onRetry,
}: WorkspaceRecoveryProps) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const workspaces = useContextStore((s) => s.workspaces)
  const setWorkspaceId = useContextStore((s) => s.setWorkspaceId)

  const alternativeWorkspaces = workspaces.filter(
    (ws) => ws.id !== failedWorkspaceId && ws.status !== 'archived',
  )

  const meta = {
    access_revoked: {
      icon: ShieldAlert,
      title: t('workspace.recovery.accessRevokedTitle'),
      description: t('workspace.recovery.accessRevokedDesc'),
    },
    resource_unavailable: {
      icon: Layers,
      title: t('workspace.recovery.unavailableTitle'),
      description: t('workspace.recovery.unavailableDesc'),
    },
    workspace_inactive: {
      icon: Archive,
      title: t('workspace.recovery.inactiveTitle'),
      description: t('workspace.recovery.inactiveDesc'),
    },
    context_invalid: {
      icon: AlertTriangle,
      title: t('workspace.recovery.contextInvalidTitle'),
      description: t('workspace.recovery.contextInvalidDesc'),
    },
    context_unverified: {
      icon: WifiOff,
      title: t('workspace.recovery.unverifiedTitle'),
      description: t('workspace.recovery.unverifiedDesc'),
    },
  }[classification.kind]

  const Icon = meta.icon

  return (
    <Card className='mx-auto max-w-xl' role='alert'>
      <CardHeader>
        <div className='flex items-center gap-2 text-destructive'>
          <Icon className='size-5 shrink-0' aria-hidden='true' />
          <CardTitle className='text-lg'>{meta.title}</CardTitle>
        </div>
        <CardDescription>{meta.description}</CardDescription>
      </CardHeader>

      {alternativeWorkspaces.length > 0 && !classification.retryable && (
        <CardContent className='space-y-2'>
          <p className='text-xs font-medium text-muted-foreground'>
            {t('workspace.recovery.chooseAnother')}
          </p>
          <div className='space-y-1.5'>
            {alternativeWorkspaces.slice(0, 5).map((ws) => (
              <button
                key={ws.id}
                type='button'
                onClick={() => {
                  setWorkspaceId(ws.id)
                  void navigate({ to: `/w/${ws.id}/items` as '/dashboard' })
                }}
                className='flex min-h-11 w-full items-center justify-between rounded-md border px-3 py-2 text-start text-sm hover:bg-accent'
              >
                <span className='truncate font-medium'>{ws.name}</span>
                <Badge variant='secondary' className='text-[11px]'>
                  {t(`role.${ws.my_role}`)}
                </Badge>
              </button>
            ))}
          </div>
        </CardContent>
      )}

      <CardFooter className='flex flex-wrap gap-2'>
        {classification.retryable && onRetry && (
          <Button type='button' onClick={onRetry} className='h-11'>
            <RefreshCw className='me-1.5 size-4' aria-hidden='true' />
            {t('common.retry')}
          </Button>
        )}
        <Button asChild variant='outline' className='h-11'>
          <Link to='/dashboard'>{t('common.goDashboard')}</Link>
        </Button>
      </CardFooter>
    </Card>
  )
}
