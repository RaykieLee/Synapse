import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2 } from 'lucide-react'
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
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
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
        <Card>
          <CardHeader>
            <CardTitle className='text-xl'>
              {t('auth.reset.invalidLinkTitle')}
            </CardTitle>
            <CardDescription>
              {t('auth.reset.invalidLinkDesc')}
            </CardDescription>
          </CardHeader>
          <CardFooter className='flex flex-wrap gap-2'>
            <Button asChild className='h-11 flex-1'>
              <Link to='/auth/forgot-password'>{t('auth.forgot.title')}</Link>
            </Button>
            <Button variant='outline' asChild className='h-11 flex-1'>
              <Link to='/auth/login'>{t('auth.login.backToLogin')}</Link>
            </Button>
          </CardFooter>
        </Card>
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
      <Card>
        <CardHeader>
          <CardTitle className='text-xl'>{t('auth.reset.title')}</CardTitle>
          <CardDescription>{t('auth.reset.subtitle')}</CardDescription>
        </CardHeader>

        <CardContent className='space-y-4'>
          {error && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {completed ? (
            <Alert role='status'>
              <CheckCircle2 className='size-4' aria-hidden='true' />
              <AlertTitle>{t('auth.reset.title')}</AlertTitle>
              <AlertDescription>{t('auth.reset.success')}</AlertDescription>
            </Alert>
          ) : (
            <form onSubmit={handleSubmit} className='space-y-4'>
              <div className='space-y-2'>
                <Label htmlFor='new-password'>
                  {t('auth.reset.newPassword')}
                </Label>
                <PasswordInput
                  id='new-password'
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete='new-password'
                  disabled={submitting}
                  className='[&_input]:h-11'
                />
              </div>

              <div className='space-y-2'>
                <Label htmlFor='confirm-password'>
                  {t('auth.reset.confirmPassword')}
                </Label>
                <PasswordInput
                  id='confirm-password'
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete='new-password'
                  disabled={submitting}
                  className='[&_input]:h-11'
                />
                {fieldError && (
                  <p className='text-xs text-destructive'>{fieldError}</p>
                )}
              </div>

              <Button
                type='submit'
                className='h-11 w-full'
                disabled={submitting}
                aria-busy={submitting}
              >
                {submitting && (
                  <Loader2
                    className='me-2 size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {t('auth.reset.submit')}
              </Button>
            </form>
          )}
        </CardContent>

        <CardFooter className='justify-center'>
          <Button variant={completed ? 'default' : 'ghost'} size='sm' asChild>
            <Link to='/auth/login'>
              <ArrowLeft className='me-1 size-4' aria-hidden='true' />
              {t('auth.login.backToLogin')}
            </Link>
          </Button>
        </CardFooter>
      </Card>
    </AuthLayout>
  )
}
