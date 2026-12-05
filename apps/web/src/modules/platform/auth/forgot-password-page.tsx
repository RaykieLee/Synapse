import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, MailWarning } from 'lucide-react'
import { z } from 'zod'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getLoginConfig, recoverPassword } from '@/modules/platform/api/auth'
import { AuthLayout } from './auth-layout'

const emailSchema = z.string().trim().email()

export function ForgotPasswordPage() {
  const { t } = useI18n()
  const configQuery = useQuery({
    queryKey: ['synapse', 'public', 'login-config'],
    queryFn: getLoginConfig,
    staleTime: 60_000,
    retry: 1,
  })

  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sent, setSent] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [emailUnavailable, setEmailUnavailable] = useState(false)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldown])

  const emailsDisabled =
    emailUnavailable || configQuery.data?.emails_enabled === false

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting || cooldown > 0 || emailsDisabled) return
    const parsed = emailSchema.safeParse(email)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid email')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await recoverPassword(parsed.data)
      setSent(true)
      setCooldown(60)
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 503 || err.code === 'EMAIL_DELIVERY_UNAVAILABLE') {
          setEmailUnavailable(true)
        } else {
          setError(err.message)
        }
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
          <CardTitle className='text-xl'>{t('auth.forgot.title')}</CardTitle>
          <CardDescription>{t('auth.forgot.subtitle')}</CardDescription>
        </CardHeader>

        <CardContent className='space-y-4'>
          {emailsDisabled && (
            <Alert role='alert'>
              <MailWarning className='size-4' aria-hidden='true' />
              <AlertDescription>{t('auth.forgot.disabled')}</AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {sent && (
            <Alert role='status'>
              <CheckCircle2 className='size-4' aria-hidden='true' />
              <AlertDescription>{t('auth.forgot.sent')}</AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleSubmit} className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='forgot-email'>{t('auth.login.email')}</Label>
              <Input
                id='forgot-email'
                type='email'
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('auth.login.emailPlaceholder')}
                autoComplete='email'
                disabled={submitting || emailsDisabled}
                className='h-11'
              />
            </div>

            <Button
              type='submit'
              className='h-11 w-full'
              disabled={submitting || cooldown > 0 || emailsDisabled}
              aria-busy={submitting}
            >
              {submitting && (
                <Loader2
                  className='me-2 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              {cooldown > 0
                ? t('auth.forgot.resendIn', { seconds: cooldown })
                : t('auth.forgot.submit')}
            </Button>
          </form>
        </CardContent>

        <CardFooter className='justify-center'>
          <Button variant='ghost' size='sm' asChild>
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
