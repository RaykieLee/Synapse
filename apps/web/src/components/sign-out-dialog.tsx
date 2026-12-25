import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { logoutSession } from '@/modules/platform/api/auth'
import { ConfirmDialog } from '@/components/confirm-dialog'

interface SignOutDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm?: () => Promise<void> | void
}

export function SignOutDialog({
  open,
  onOpenChange,
  onConfirm,
}: SignOutDialogProps) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const clearSession = useAuthStore((s) => s.clearSession)
  const resetContext = useContextStore((s) => s.resetContext)
  const [signingOut, setSigningOut] = useState(false)

  const handleSignOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    try {
      if (onConfirm) {
        await onConfirm()
      } else {
        try {
          await logoutSession()
        } catch {
          // Logout is idempotent; proceed with local cleanup even if network fails
        } finally {
          clearSession()
          resetContext()
          queryClient.clear()
          onOpenChange(false)
          await navigate({ to: '/auth/login', replace: true })
        }
      }
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('shell.signOutTitle')}
      desc={t('shell.signOutDesc')}
      confirmText={t('shell.signOut')}
      cancelBtnText={t('common.cancel')}
      destructive
      isLoading={signingOut}
      handleConfirm={() => void handleSignOut()}
      className='sm:max-w-sm'
    />
  )
}
