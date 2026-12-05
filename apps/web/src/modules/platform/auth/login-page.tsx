import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { AlertCircle, ArrowLeft, Loader2, RefreshCw, ShieldAlert } from 'lucide-react'
import { z } from 'zod'
import type { LoginCaptchaChallenge } from '@/api/generated'
import { ApiError, isSafeRedirectPath } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import {
  getRememberedEmail,
  setRememberedEmail,
  useAuthStore,
} from '@/stores/auth-store'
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
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/password-input'
import {
  getLoginConfig,
  getMathCaptcha,
  loginAccessToken,
  type LoginPayload,
} from '@/modules/platform/api/auth'
import { AuthLayout } from './auth-layout'
import { SliderCaptchaModal } from './slider-captcha-modal'

const loginSchema = z.object({
  tenantCode: z.string().trim().max(100),
  email: z.string().trim().email(),
  password: z.string().min(1),
})

export interface LoginPageProps {
  redirect?: string
  reason?: string
}

export function LoginPage({ redirect, reason }: LoginPageProps) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const setSession = useAuthStore((s) => s.setSession)
  const resetContext = useContextStore((s) => s.resetContext)

  const loginConfigQuery = useQuery({
    queryKey: ['synapse', 'public', 'login-config'],
    queryFn: getLoginConfig,
    staleTime: 60_000,
    retry: 1,
  })
  const loginConfig = loginConfigQuery.data

  const [tenantCode, setTenantCode] = useState('')
  const [email, setEmail] = useState(() => getRememberedEmail())
  const [rememberEmail, setRememberEmail] = useState(() =>
    Boolean(getRememberedEmail()),
  )
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string
    password?: string
  }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Slider captcha state
  const [sliderOpen, setSliderOpen] = useState(false)

  // Math captcha fallback state
  const [mathCaptcha, setMathCaptcha] = useState<LoginCaptchaChallenge | null>(
    null,
  )
  const [mathCaptchaCode, setMathCaptchaCode] = useState('')
  const [loadingMathCaptcha, setLoadingMathCaptcha] = useState(false)
  const mathInputRef = useRef<HTMLInputElement | null>(null)

  // MFA step state
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(
    null,
  )
  const [mfaCode, setMfaCode] = useState('')
  const [mfaRecoveryMode, setMfaRecoveryMode] = useState(false)
  const [mfaSetupBroken, setMfaSetupBroken] = useState(false)
  const mfaInputRef = useRef<HTMLInputElement | null>(null)

  // Rate limit countdown (seconds)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)

  useEffect(() => {
    if (cooldownSeconds <= 0) return
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldownSeconds])

  const refreshMathCaptcha = async (username: string) => {
    setLoadingMathCaptcha(true)
    try {
      const challenge = await getMathCaptcha(username.trim().toLowerCase())
      setMathCaptcha(challenge)
      setMathCaptchaCode('')
      window.setTimeout(() => mathInputRef.current?.focus(), 50)
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message)
      }
    } finally {
      setLoadingMathCaptcha(false)
    }
  }

  const handleEmailChange = (value: string) => {
    setEmail(value)
    // UX spec §2.1: changing username clears stale captcha_id
    if (mathCaptcha) {
      setMathCaptcha(null)
      setMathCaptchaCode('')
    }
  }

  const executeLogin = async (options?: {
    captchaVerification?: string
    mfaCodeOverride?: string
    mfaTokenOverride?: string
  }) => {
    const normalizedEmail = email.trim().toLowerCase()
    const normalizedTenant = tenantCode.trim().toLowerCase()
    const payload: LoginPayload = {
      username: normalizedEmail,
      password,
      tenant_code: normalizedTenant || undefined,
      captcha_verification: options?.captchaVerification,
      captcha_id: mathCaptcha?.captcha_id,
      captcha_code: mathCaptcha ? mathCaptchaCode.trim() : undefined,
      mfa_code: options?.mfaCodeOverride,
      mfa_challenge_token: options?.mfaTokenOverride,
    }

    setSubmitting(true)
    setFormError(null)
    setMfaSetupBroken(false)

    try {
      const token = await loginAccessToken(payload)
      setRememberedEmail(rememberEmail ? normalizedEmail : null)
      resetContext()
      queryClient.clear()
      setSession({
        accessToken: token.access_token,
        tenantId: token.tenant_id ?? null,
      })

      const target = isSafeRedirectPath(redirect) ? redirect! : '/dashboard'
      await navigate({ to: target as '/dashboard', replace: true })
    } catch (err) {
      if (!(err instanceof ApiError)) {
        setFormError(t('common.retry'))
        return
      }

      if (err.code === 'AUTH_MFA_REQUIRED') {
        const challengeToken =
          typeof err.details.mfa_challenge_token === 'string'
            ? err.details.mfa_challenge_token
            : null
        if (challengeToken) {
          setMfaChallengeToken(challengeToken)
          setMfaCode('')
          setMfaRecoveryMode(false)
          window.setTimeout(() => mfaInputRef.current?.focus(), 50)
          return
        }
      }

      if (err.code === 'AUTH_MFA_INVALID') {
        setFormError(err.message)
        setMfaCode('')
        window.setTimeout(() => mfaInputRef.current?.focus(), 50)
        return
      }

      if (err.code === 'AUTH_MFA_SETUP_INVALID') {
        setMfaSetupBroken(true)
        setFormError(err.message)
        return
      }

      if (
        err.code === 'AUTH_CAPTCHA_REQUIRED' ||
        err.code === 'AUTH_CAPTCHA_INVALID'
      ) {
        setFormError(err.message)
        await refreshMathCaptcha(normalizedEmail)
        return
      }

      if (err.status === 429 || err.code === 'AUTH_RATE_LIMITED') {
        setCooldownSeconds(30)
        setFormError(err.message)
        return
      }

      if (err.code === 'AUTH_SLIDER_CAPTCHA_INVALID') {
        setFormError(err.message)
        if (loginConfig?.slider_captcha_enabled) {
          setSliderOpen(true)
        }
        return
      }

      setFormError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const handlePrimarySubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting || cooldownSeconds > 0) return

    const parsed = loginSchema.safeParse({ tenantCode, email, password })
    if (!parsed.success) {
      const nextErrors: { email?: string; password?: string } = {}
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === 'email') nextErrors.email = issue.message
        if (issue.path[0] === 'password') nextErrors.password = issue.message
      }
      setFieldErrors(nextErrors)
      return
    }
    setFieldErrors({})
    setFormError(null)

    if (mathCaptcha && !mathCaptchaCode.trim()) {
      setFormError(t('auth.login.mathCaptchaPlaceholder'))
      mathInputRef.current?.focus()
      return
    }

    if (loginConfig?.slider_captcha_enabled) {
      setSliderOpen(true)
      return
    }

    await executeLogin()
  }

  const handleMfaSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting || cooldownSeconds > 0 || !mfaChallengeToken) return
    const trimmedCode = mfaCode.trim()
    if (!trimmedCode) {
      mfaInputRef.current?.focus()
      return
    }
    await executeLogin({
      mfaCodeOverride: trimmedCode,
      mfaTokenOverride: mfaChallengeToken,
    })
  }

  const handleBackToCredentials = () => {
    setMfaChallengeToken(null)
    setMfaCode('')
    setMfaRecoveryMode(false)
    setMfaSetupBroken(false)
    setFormError(null)
  }

  const isMfaStep = Boolean(mfaChallengeToken)

  return (
    <AuthLayout>
      <Card>
        <CardHeader>
          <CardTitle className='text-xl'>
            {isMfaStep ? t('auth.login.mfaTitle') : t('auth.login.title')}
          </CardTitle>
          <CardDescription>
            {isMfaStep
              ? mfaRecoveryMode
                ? t('auth.login.mfaRecoverySubtitle')
                : t('auth.login.mfaSubtitle')
              : t('auth.login.subtitle')}
          </CardDescription>
        </CardHeader>

        <CardContent className='space-y-4'>
          {reason === 'session_expired' && !formError && (
            <Alert role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>
                {t('auth.login.sessionExpired')}
              </AlertDescription>
            </Alert>
          )}

          {reason === 'password_changed' && !formError && (
            <Alert>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>
                {t('auth.login.passwordChanged')}
              </AlertDescription>
            </Alert>
          )}

          {mfaSetupBroken && (
            <Alert variant='destructive' role='alert'>
              <ShieldAlert className='size-4' aria-hidden='true' />
              <AlertTitle>{t('auth.login.mfaTitle')}</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          {formError && !mfaSetupBroken && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>
                {cooldownSeconds > 0
                  ? t('auth.login.rateLimited', { seconds: cooldownSeconds })
                  : formError}
              </AlertDescription>
            </Alert>
          )}

          {isMfaStep ? (
            <form onSubmit={handleMfaSubmit} className='space-y-4'>
              <div className='space-y-2'>
                <Label htmlFor='mfa-code'>
                  {mfaRecoveryMode
                    ? t('auth.login.mfaRecoveryLabel')
                    : t('auth.login.mfaCodeLabel')}
                </Label>
                <Input
                  ref={mfaInputRef}
                  id='mfa-code'
                  name='mfa_code'
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  inputMode={mfaRecoveryMode ? 'text' : 'numeric'}
                  autoComplete='one-time-code'
                  maxLength={mfaRecoveryMode ? 32 : 6}
                  placeholder={mfaRecoveryMode ? 'XXXX-XXXX' : '000000'}
                  disabled={submitting || mfaSetupBroken}
                  className='h-11 font-mono tracking-widest'
                />
              </div>

              <div className='flex flex-wrap items-center justify-between gap-2 text-sm'>
                <Button
                  type='button'
                  variant='link'
                  className='h-auto p-0'
                  onClick={() => {
                    setMfaRecoveryMode((prev) => !prev)
                    setMfaCode('')
                    setFormError(null)
                    window.setTimeout(() => mfaInputRef.current?.focus(), 20)
                  }}
                >
                  {mfaRecoveryMode
                    ? t('auth.login.useTotpCode')
                    : t('auth.login.useRecoveryCode')}
                </Button>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  onClick={handleBackToCredentials}
                >
                  <ArrowLeft className='me-1 size-4' aria-hidden='true' />
                  {t('auth.login.backToLogin')}
                </Button>
              </div>

              <Button
                type='submit'
                className='h-11 w-full'
                disabled={submitting || cooldownSeconds > 0 || mfaSetupBroken}
                aria-busy={submitting}
              >
                {submitting && (
                  <Loader2
                    className='me-2 size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {t('auth.login.verifyAndSignIn')}
              </Button>
            </form>
          ) : (
            <form onSubmit={handlePrimarySubmit} className='space-y-4'>
              <div className='space-y-2'>
                <Label htmlFor='tenant-code'>
                  {t('auth.login.tenantCode')}
                </Label>
                <Input
                  id='tenant-code'
                  name='tenant_code'
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value)}
                  placeholder={
                    loginConfig?.default_tenant_code ||
                    t('auth.login.tenantCodePlaceholder')
                  }
                  autoComplete='organization'
                  disabled={submitting}
                  className='h-11'
                />
              </div>

              <div className='space-y-2'>
                <Label htmlFor='login-email'>{t('auth.login.email')}</Label>
                <Input
                  id='login-email'
                  name='username'
                  type='email'
                  value={email}
                  onChange={(e) => handleEmailChange(e.target.value)}
                  placeholder={t('auth.login.emailPlaceholder')}
                  autoComplete='username'
                  aria-invalid={Boolean(fieldErrors.email)}
                  disabled={submitting}
                  className='h-11'
                />
                {fieldErrors.email && (
                  <p className='text-xs text-destructive'>{fieldErrors.email}</p>
                )}
              </div>

              <div className='space-y-2'>
                <div className='flex items-center justify-between gap-2'>
                  <Label htmlFor='login-password'>
                    {t('auth.login.password')}
                  </Label>
                  <Link
                    to='/auth/forgot-password'
                    className='text-xs text-primary underline-offset-4 hover:underline'
                  >
                    {t('auth.login.forgotPassword')}
                  </Link>
                </div>
                <PasswordInput
                  id='login-password'
                  name='password'
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete='current-password'
                  aria-invalid={Boolean(fieldErrors.password)}
                  disabled={submitting}
                  className='[&_input]:h-11'
                />
                {fieldErrors.password && (
                  <p className='text-xs text-destructive'>
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              {mathCaptcha && (
                <div className='space-y-2 rounded-lg border bg-muted/40 p-3'>
                  <Label htmlFor='math-captcha'>
                    {t('auth.login.mathCaptchaLabel')}
                  </Label>
                  <div className='flex items-center gap-2'>
                    <div className='flex h-11 shrink-0 items-center rounded-md border bg-background px-3 font-mono text-sm font-semibold'>
                      {mathCaptcha.challenge_text}
                    </div>
                    <Input
                      ref={mathInputRef}
                      id='math-captcha'
                      name='captcha_code'
                      value={mathCaptchaCode}
                      onChange={(e) => setMathCaptchaCode(e.target.value)}
                      placeholder={t('auth.login.mathCaptchaPlaceholder')}
                      inputMode='numeric'
                      disabled={submitting}
                      className='h-11'
                    />
                    <Button
                      type='button'
                      variant='outline'
                      size='icon'
                      className='h-11 w-11 shrink-0'
                      aria-label={t('common.refresh')}
                      disabled={loadingMathCaptcha || submitting}
                      onClick={() => void refreshMathCaptcha(email)}
                    >
                      <RefreshCw
                        className={`size-4 ${loadingMathCaptcha ? 'animate-spin' : ''}`}
                        aria-hidden='true'
                      />
                    </Button>
                  </div>
                </div>
              )}

              <div className='flex items-center gap-2'>
                <Checkbox
                  id='remember-email'
                  checked={rememberEmail}
                  onCheckedChange={(checked) =>
                    setRememberEmail(checked === true)
                  }
                />
                <Label
                  htmlFor='remember-email'
                  className='cursor-pointer text-sm font-normal'
                >
                  {t('auth.login.rememberEmail')}
                </Label>
              </div>

              <Button
                type='submit'
                className='h-11 w-full'
                disabled={submitting || cooldownSeconds > 0}
                aria-busy={submitting}
              >
                {submitting && (
                  <Loader2
                    className='me-2 size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {submitting
                  ? t('auth.login.submitting')
                  : cooldownSeconds > 0
                    ? t('auth.forgot.resendIn', { seconds: cooldownSeconds })
                    : t('auth.login.submit')}
              </Button>
            </form>
          )}
        </CardContent>

        {!isMfaStep && loginConfig?.registration_enabled && (
          <CardFooter className='justify-center text-sm text-muted-foreground'>
            <span>{t('auth.login.noAccount')}</span>
            <Link
              to='/auth/register'
              className='ms-1 font-medium text-primary underline-offset-4 hover:underline'
            >
              {t('auth.login.createAccount')}
            </Link>
          </CardFooter>
        )}
      </Card>

      <SliderCaptchaModal
        open={sliderOpen}
        onOpenChange={setSliderOpen}
        onVerified={(verification) => {
          setSliderOpen(false)
          void executeLogin({ captchaVerification: verification })
        }}
      />
    </AuthLayout>
  )
}
