import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Mail,
  MailWarning,
} from 'lucide-react'
import { z } from 'zod'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
      <div className='login-panel-heading'>
        <h2>{t('auth.forgot.title')}</h2>
        <p>{t('auth.forgot.subtitle')}</p>
      </div>

      <form onSubmit={handleSubmit} className='login-form grid gap-5'>
        {emailsDisabled && (
          <Alert role='alert'>
            <MailWarning className='size-4' aria-hidden='true' />
            <AlertDescription>{t('auth.forgot.disabled')}</AlertDescription>
          </Alert>
        )}

        {error && (
          <p className='login-error' role='alert'>
            <AlertCircle
              className='me-1.5 inline size-4 align-text-bottom'
              aria-hidden='true'
            />
            {error}
          </p>
        )}

        {sent && (
          <Alert role='status'>
            <CheckCircle2 className='size-4' aria-hidden='true' />
            <AlertDescription>{t('auth.forgot.sent')}</AlertDescription>
          </Alert>
        )}

        <div className='login-field'>
          <label htmlFor='forgot-email' className='login-field-label'>
            {t('auth.login.email')}
          </label>
          <span className='login-input-wrap'>
            <Mail aria-hidden='true' className='login-input-icon' />
            <Input
              id='forgot-email'
              type='email'
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('auth.login.emailPlaceholder')}
              autoComplete='email'
              disabled={submitting || emailsDisabled}
              className='login-field-input'
            />
          </span>
        </div>

        <Button
          type='submit'
          className='login-submit'
          disabled={submitting || cooldown > 0 || emailsDisabled}
          aria-busy={submitting}
        >
          {submitting ? (
            <>
              <Loader2 className='animate-spin' aria-hidden='true' />
              {t('common.loading')}
            </>
          ) : cooldown > 0 ? (
            t('auth.forgot.resendIn', { seconds: cooldown })
          ) : (
            <>
              {t('auth.forgot.submit')}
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
    </AuthLayout>
  )
}
