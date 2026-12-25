import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
} from 'lucide-react'
import { z } from 'zod'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/password-input'
import { resetPassword } from '@/modules/platform/api/auth'
import { AuthLayout } from './auth-layout'

const resetSchema = z
  .object({
    newPassword: z.string().min(8).max(128),
    confirmPassword: z.string().min(8).max(128),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  })

export function ResetPasswordPage({ token }: { token?: string }) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const clearSession = useAuthStore((s) => s.clearSession)
  const resetContext = useContextStore((s) => s.resetContext)

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [completed, setCompleted] = useState(false)

  const trimmedToken = token?.trim() ?? ''

  if (!trimmedToken) {
    return (
      <AuthLayout>
        <div className='login-panel-heading'>
          <h2>{t('auth.reset.invalidLinkTitle')}</h2>
          <p>{t('auth.reset.invalidLinkDesc')}</p>
        </div>

        <div className='login-form grid gap-4'>
          <Button asChild className='login-submit'>
            <Link to='/auth/forgot-password'>
              {t('auth.forgot.title')}
              <ArrowRight aria-hidden='true' />
            </Link>
          </Button>
          <Button variant='outline' asChild className='login-secondary-button'>
            <Link to='/auth/login'>
              <ArrowLeft aria-hidden='true' />
              {t('auth.login.backToLogin')}
            </Link>
          </Button>
        </div>
      </AuthLayout>
    )
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting) return
    const parsed = resetSchema.safeParse({ newPassword, confirmPassword })
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? 'Invalid password')
      return
    }
    setFieldError(null)
    setError(null)
    setSubmitting(true)
    try {
      await resetPassword({
        token: trimmedToken,
        new_password: parsed.data.newPassword,
      })
      clearSession()
      resetContext()
      queryClient.clear()
      setCompleted(true)
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message)
      } else {
        setError(t('common.retry'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout>
      <div className='login-panel-heading'>
        <h2>{t('auth.reset.title')}</h2>
        <p>{t('auth.reset.subtitle')}</p>
      </div>

      <div className='login-form grid gap-5'>
        {error && (
          <p className='login-error' role='alert'>
            <AlertCircle
              className='me-1.5 inline size-4 align-text-bottom'
              aria-hidden='true'
            />
            {error}
          </p>
        )}

        {completed ? (
          <>
            <Alert role='status'>
              <CheckCircle2 className='size-4' aria-hidden='true' />
              <AlertTitle>{t('auth.reset.title')}</AlertTitle>
              <AlertDescription>{t('auth.reset.success')}</AlertDescription>
            </Alert>
            <Button asChild className='login-submit'>
              <Link to='/auth/login'>
                <ArrowLeft aria-hidden='true' />
                {t('auth.login.backToLogin')}
              </Link>
            </Button>
          </>
        ) : (
          <form onSubmit={handleSubmit} className='grid gap-5'>
            <div className='login-field'>
              <Label htmlFor='new-password' className='login-field-label'>
                {t('auth.reset.newPassword')}
              </Label>
              <PasswordInput
                id='new-password'
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete='new-password'
                disabled={submitting}
                className='[&_input]:h-12'
              />
            </div>

            <div className='login-field'>
              <Label htmlFor='confirm-password' className='login-field-label'>
                {t('auth.reset.confirmPassword')}
              </Label>
              <PasswordInput
                id='confirm-password'
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete='new-password'
                disabled={submitting}
                className='[&_input]:h-12'
              />
              {fieldError && <p className='login-field-error'>{fieldError}</p>}
            </div>

            <Button
              type='submit'
              className='login-submit'
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting ? (
                <>
                  <Loader2 className='animate-spin' aria-hidden='true' />
                  {t('common.saving')}
                </>
              ) : (
                <>
                  {t('auth.reset.submit')}
                  <ArrowRight aria-hidden='true' />
                </>
              )}
            </Button>

            <p className='login-admin-help'>
              <Link
                to='/auth/login'
                className='login-text-button inline-flex items-center gap-1.5'
              >
                <ArrowLeft className='size-4' aria-hidden='true' />
                {t('auth.login.backToLogin')}
              </Link>
            </p>
          </form>
        )}
      </div>
    </AuthLayout>
  )
}
