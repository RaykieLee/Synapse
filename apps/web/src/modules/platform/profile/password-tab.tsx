import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { AlertCircle, AlertTriangle, Loader2 } from 'lucide-react'
import { z } from 'zod'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/password-input'
import { updateMyPassword } from '@/modules/platform/api/users'

const passwordSchema = z
  .object({
    current_password: z.string().min(8).max(128),
    new_password: z.string().min(8).max(128),
    confirm_password: z.string().min(8).max(128),
  })
  .refine((data) => data.new_password === data.confirm_password, {
    path: ['confirm_password'],
    message: 'Passwords do not match',
  })

export function PasswordTab() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const clearSession = useAuthStore((s) => s.clearSession)
  const resetContext = useContextStore((s) => s.resetContext)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    current_password?: string
    new_password?: string
    confirm_password?: string
  }>({})
  const [formError, setFormError] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: updateMyPassword,
    onSuccess: async () => {
      clearSession()
      resetContext()
      queryClient.clear()
      await navigate({
        to: '/auth/login',
        search: { reason: 'password_changed' },
        replace: true,
      })
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.code === 'AUTH_CURRENT_PASSWORD_INVALID') {
          setFieldErrors((prev) => ({ ...prev, current_password: err.message }))
          return
        }
        if (err.code === 'AUTH_PASSWORD_UNCHANGED') {
          setFieldErrors((prev) => ({ ...prev, new_password: err.message }))
          return
        }
        setFormError(err.message)
      } else {
        setFormError(t('common.retry'))
      }
    },
  })

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (mutation.isPending) return
    const parsed = passwordSchema.safeParse({
      current_password: currentPassword,
      new_password: newPassword,
      confirm_password: confirmPassword,
    })
    if (!parsed.success) {
      const next: typeof fieldErrors = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof typeof fieldErrors
        if (key && !next[key]) next[key] = issue.message
      }
      setFieldErrors(next)
      return
    }
    setFieldErrors({})
    setFormError(null)
    mutation.mutate({
      current_password: parsed.data.current_password,
      new_password: parsed.data.new_password,
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.tab.password')}</CardTitle>
        <CardDescription>{t('profile.globalHint')}</CardDescription>
      </CardHeader>

      <CardContent className='space-y-4'>
        <Alert className='border-amber-500/40 bg-amber-500/10'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertTitle>{t('profile.password.warningTitle')}</AlertTitle>
          <AlertDescription>
            {t('profile.password.warningDesc')}
          </AlertDescription>
        </Alert>

        {formError && (
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit} className='max-w-lg space-y-4'>
          <div className='space-y-1.5'>
            <Label htmlFor='current-password'>
              {t('profile.password.current')}
            </Label>
            <PasswordInput
              id='current-password'
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value)
                setFieldErrors((prev) => ({
                  ...prev,
                  current_password: undefined,
                }))
              }}
              autoComplete='current-password'
              aria-invalid={Boolean(fieldErrors.current_password)}
              disabled={mutation.isPending}
              className='[&_input]:h-11'
            />
            {fieldErrors.current_password && (
              <p className='text-xs text-destructive'>
                {fieldErrors.current_password}
              </p>
            )}
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='new-password'>{t('profile.password.new')}</Label>
            <PasswordInput
              id='new-password'
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value)
                setFieldErrors((prev) => ({ ...prev, new_password: undefined }))
              }}
              autoComplete='new-password'
              aria-invalid={Boolean(fieldErrors.new_password)}
              disabled={mutation.isPending}
              className='[&_input]:h-11'
            />
            {fieldErrors.new_password && (
              <p className='text-xs text-destructive'>
                {fieldErrors.new_password}
              </p>
            )}
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='confirm-new-password'>
              {t('profile.password.confirm')}
            </Label>
            <PasswordInput
              id='confirm-new-password'
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value)
                setFieldErrors((prev) => ({
                  ...prev,
                  confirm_password: undefined,
                }))
              }}
              autoComplete='new-password'
              aria-invalid={Boolean(fieldErrors.confirm_password)}
              disabled={mutation.isPending}
              className='[&_input]:h-11'
            />
            {fieldErrors.confirm_password && (
              <p className='text-xs text-destructive'>
                {fieldErrors.confirm_password}
              </p>
            )}
          </div>

          <Button
            type='submit'
            className='h-11'
            disabled={mutation.isPending}
            aria-busy={mutation.isPending}
          >
            {mutation.isPending && (
              <Loader2
                className='me-2 size-4 animate-spin'
                aria-hidden='true'
              />
            )}
            {t('profile.password.submit')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
