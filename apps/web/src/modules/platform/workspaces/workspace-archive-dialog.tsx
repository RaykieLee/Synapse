import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, AlertTriangle, Archive, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import type { WorkspacePublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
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
import { updateWorkspace } from '@/modules/platform/api/workspaces'
import {
  getWorkspaceErrorMessage,
  invalidateWorkspaceMutationCaches,
} from './workspace-helpers'

export interface WorkspaceArchiveDialogProps {
  open: boolean
  workspace: WorkspacePublic | null
  mode: 'archive' | 'restore'
  onOpenChange: (open: boolean) => void
}

export function WorkspaceArchiveDialog({
  open,
  workspace,
  mode,
  onOpenChange,
}: WorkspaceArchiveDialogProps) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const activeWorkspaceId = useContextStore((s) => s.workspaceId)
  const announce = useContextStore((s) => s.announce)

  const scopeKey = `${workspace?.id ?? ''}:${mode}:${open}`
  const [errorState, setErrorState] = useState<{
    scopeKey: string
    message: string
  } | null>(null)
  const errorMessage =
    errorState?.scopeKey === scopeKey ? errorState.message : null

  const mutation = useMutation({
    mutationFn: () => {
      if (!workspace) throw new Error('Workspace is required')
      return updateWorkspace(workspace.id, {
        status: mode === 'archive' ? 'archived' : 'active',
      })
    },
    onSuccess: async (updated) => {
      await invalidateWorkspaceMutationCaches(queryClient, {
        actorId,
        tenantId,
        workspaceId: updated.id,
      })
      const message =
        mode === 'archive'
          ? t('workspaces.archive.successToast', { name: updated.name })
          : t('workspaces.restore.successToast', { name: updated.name })
      announce(message)
      toast.success(message)
      setErrorState(null)
      onOpenChange(false)
    },
    onError: (err) => {
      setErrorState({
        scopeKey,
        message: getWorkspaceErrorMessage(err, t),
      })
    },
  })

  if (!workspace) return null

  const isCurrentlyActive = workspace.id === activeWorkspaceId

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && mutation.isPending) return
        onOpenChange(nextOpen)
      }}
    >
      <AlertDialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-lg'>
        <AlertDialogHeader>
          <AlertDialogTitle className='flex items-center gap-2'>
            {mode === 'archive' ? (
              <Archive
                className='size-5 shrink-0 text-amber-600 dark:text-amber-400'
                aria-hidden='true'
              />
            ) : (
              <RotateCcw
                className='size-5 shrink-0 text-primary'
                aria-hidden='true'
              />
            )}
            <span>
              {mode === 'archive'
                ? t('workspaces.archive.title', { name: workspace.name })
                : t('workspaces.restore.title', { name: workspace.name })}
            </span>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {mode === 'archive'
              ? t('workspaces.archive.desc')
              : t('workspaces.restore.desc')}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {mode === 'archive' && (
          <div className='space-y-2.5 text-sm'>
            <ul className='list-disc space-y-1.5 ps-5 text-muted-foreground'>
              <li>{t('workspaces.archive.impactReadOnly')}</li>
              <li>{t('workspaces.archive.impactVisibility')}</li>
            </ul>

            {workspace.is_default && (
              <Alert className='border-amber-500/40 bg-amber-500/10'>
                <AlertTriangle
                  className='size-4 text-amber-600 dark:text-amber-400'
                  aria-hidden='true'
                />
                <AlertDescription className='text-xs'>
                  {t('workspaces.archive.defaultWarning')}
                </AlertDescription>
              </Alert>
            )}

            {isCurrentlyActive && (
              <Alert className='border-amber-500/40 bg-amber-500/10'>
                <AlertTriangle
                  className='size-4 text-amber-600 dark:text-amber-400'
                  aria-hidden='true'
                />
                <AlertDescription className='text-xs'>
                  {t('workspaces.archive.activeWarning')}
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {errorMessage && (
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel
            className='min-h-11'
            disabled={mutation.isPending}
          >
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            className={
              mode === 'archive'
                ? 'min-h-11 bg-amber-600 text-white hover:bg-amber-700'
                : 'min-h-11'
            }
            disabled={mutation.isPending}
            onClick={(e) => {
              e.preventDefault()
              mutation.mutate()
            }}
          >
            {mutation.isPending
              ? mode === 'archive'
                ? t('workspaces.archive.archiving')
                : t('workspaces.restore.restoring')
              : mode === 'archive'
                ? t('workspaces.archive.confirm')
                : t('workspaces.restore.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
