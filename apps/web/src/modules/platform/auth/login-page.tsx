import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { z } from 'zod'
import type { LoginCaptchaChallenge, LoginConfig } from '@/api/generated'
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
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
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

type LoginConfigWithOidc = LoginConfig & { oidc_enabled?: boolean }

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
  const loginConfig = loginConfigQuery.data as LoginConfigWithOidc | undefined

  const [tenantCode, setTenantCode] = useState('')
  const [email, setEmail] = useState(() => getRememberedEmail())
  const [rememberEmail, setRememberEmail] = useState(() =>
    Boolean(getRememberedEmail()),
  )
  const [password, setPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string
    password?: string
  }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [infoDialog, setInfoDialog] = useState<{
    title: string
    description: string
  } | null>(null)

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
      <div className='login-panel-heading'>
        <h2 id='login-title'>
          {isMfaStep ? t('auth.login.mfaTitle') : t('auth.login.welcomeTitle')}
        </h2>
        <p>
          {isMfaStep
            ? mfaRecoveryMode
              ? t('auth.login.mfaRecoverySubtitle')
              : t('auth.login.mfaSubtitle')
            : t('auth.login.welcomeSubtitle')}
        </p>
      </div>

      {isMfaStep ? (
        <form onSubmit={handleMfaSubmit} className='login-form grid gap-5'>
          {mfaSetupBroken && (
            <Alert variant='destructive' role='alert'>
              <ShieldAlert className='size-4' aria-hidden='true' />
              <AlertTitle>{t('auth.login.mfaTitle')}</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          {formError && !mfaSetupBroken && (
            <p className='login-error' role='alert'>
              {cooldownSeconds > 0
                ? t('auth.login.rateLimited', { seconds: cooldownSeconds })
                : formError}
            </p>
          )}

          <div className='login-field'>
            <label htmlFor='mfa-code' className='login-field-label'>
              {mfaRecoveryMode
                ? t('auth.login.mfaRecoveryLabel')
                : t('auth.login.mfaCodeLabel')}
            </label>
            <span className='login-input-wrap'>
              <KeyRound aria-hidden='true' className='login-input-icon' />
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
                className='login-field-input font-mono tracking-widest'
              />
            </span>
          </div>

          <div className='login-form-options'>
            <button
              type='button'
              className='login-text-button'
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
            </button>
            <button
              type='button'
              className='login-text-button inline-flex items-center gap-1'
              onClick={handleBackToCredentials}
            >
              <ArrowLeft className='size-3.5' aria-hidden='true' />
              {t('auth.login.backToLogin')}
            </button>
          </div>

          <Button
            type='submit'
            className='login-submit'
            disabled={submitting || cooldownSeconds > 0 || mfaSetupBroken}
            aria-busy={submitting}
          >
            {submitting ? (
              <>
                <Loader2 className='animate-spin' aria-hidden='true' />
                {t('auth.login.submitting')}
              </>
            ) : (
              <>
                {t('auth.login.verifyAndSignIn')}
                <ArrowRight aria-hidden='true' />
              </>
            )}
          </Button>
        </form>
      ) : (
        <form onSubmit={handlePrimarySubmit} className='login-form grid gap-5'>
          <div className='login-tabs' aria-label={t('auth.login.methodsAria')}>
            <button type='button' className='login-tab' aria-current='page'>
              {t('auth.login.tabPassword')}
            </button>
            <button
              type='button'
              className='login-tab'
              onClick={() =>
                setInfoDialog({
                  title: t('auth.login.smsUnavailableTitle'),
                  description: t('auth.login.smsUnavailableDesc'),
                })
              }
            >
              {t('auth.login.tabSms')}
            </button>
          </div>

          {reason === 'session_expired' && !formError && (
            <Alert role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>
                {t('auth.login.sessionExpired')}
              </AlertDescription>
            </Alert>
          )}

          {reason === 'password_changed' && !formError && (
            <Alert role='status'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>
                {t('auth.login.passwordChanged')}
              </AlertDescription>
            </Alert>
          )}

          <div className='login-field'>
            <label htmlFor='tenant-code' className='login-field-label'>
              {t('auth.login.tenantCode')}
            </label>
            <span className='login-input-wrap'>
              <Building2 aria-hidden='true' className='login-input-icon' />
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
                className='login-field-input'
              />
            </span>
          </div>

          <div className='login-field'>
            <label htmlFor='login-email' className='login-field-label'>
              {t('auth.login.email')}
            </label>
            <span className='login-input-wrap'>
              <UserRound aria-hidden='true' className='login-input-icon' />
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
                className='login-field-input'
              />
            </span>
            {fieldErrors.email && (
              <p className='login-field-error'>{fieldErrors.email}</p>
            )}
          </div>

          <div className='login-field'>
            <label htmlFor='login-password' className='login-field-label'>
              {t('auth.login.password')}
            </label>
            <span className='login-input-wrap'>
              <LockKeyhole aria-hidden='true' className='login-input-icon' />
              <Input
                id='login-password'
                name='password'
                type={passwordVisible ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.login.passwordPlaceholder')}
                autoComplete='current-password'
                aria-invalid={Boolean(fieldErrors.password)}
                disabled={submitting}
                className='login-field-input login-password-input'
              />
              <button
                type='button'
                className='login-password-toggle'
                aria-label={
                  passwordVisible
                    ? t('common.hidePassword')
                    : t('common.showPassword')
                }
                aria-pressed={passwordVisible}
                disabled={submitting}
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                {passwordVisible ? (
                  <EyeOff aria-hidden='true' />
                ) : (
                  <Eye aria-hidden='true' />
                )}
              </button>
            </span>
            {fieldErrors.password && (
              <p className='login-field-error'>{fieldErrors.password}</p>
            )}
          </div>

          {mathCaptcha && (
            <div className='login-field'>
              <label htmlFor='math-captcha' className='login-field-label'>
                {t('auth.login.mathCaptchaLabel')}
              </label>
              <div className='flex items-center gap-2'>
                <div className='flex h-[54px] shrink-0 items-center rounded-lg border border-[#d9dbde] bg-muted/40 px-3 font-mono text-sm font-semibold text-[#202320]'>
                  {mathCaptcha.challenge_text}
                </div>
                <span className='login-input-wrap flex-1'>
                  <ShieldCheck aria-hidden='true' className='login-input-icon' />
                  <Input
                    ref={mathInputRef}
                    id='math-captcha'
                    name='captcha_code'
                    value={mathCaptchaCode}
                    onChange={(e) => setMathCaptchaCode(e.target.value)}
                    placeholder={t('auth.login.mathCaptchaPlaceholder')}
                    inputMode='numeric'
                    disabled={submitting}
                    className='login-field-input'
                  />
                </span>
                <Button
                  type='button'
                  variant='outline'
                  size='icon'
                  className='h-[54px] w-[54px] shrink-0 rounded-lg border-[#d9dbde]'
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

          <div className='login-form-options'>
            <label htmlFor='remember-email' className='login-remember-label'>
              <Checkbox
                id='remember-email'
                checked={rememberEmail}
                onCheckedChange={(checked) =>
                  setRememberEmail(checked === true)
                }
                aria-label={t('auth.login.rememberEmail')}
              />
              <span>{t('auth.login.rememberEmail')}</span>
            </label>
            <Link to='/auth/forgot-password' className='login-text-button'>
              {t('auth.login.forgotPassword')}
            </Link>
          </div>

          {formError && (
            <p className='login-error' role='alert'>
              {cooldownSeconds > 0
                ? t('auth.login.rateLimited', { seconds: cooldownSeconds })
                : formError}
            </p>
          )}

          <Button
            type='submit'
            className='login-submit'
            disabled={submitting || cooldownSeconds > 0}
            aria-busy={submitting}
          >
            {submitting ? (
              <>
                <Loader2 aria-hidden='true' className='animate-spin' />
                {t('auth.login.submitting')}
              </>
            ) : cooldownSeconds > 0 ? (
              t('auth.forgot.resendIn', { seconds: cooldownSeconds })
            ) : (
              <>
                {t('auth.login.submit')}
                <ArrowRight aria-hidden='true' />
              </>
            )}
          </Button>

          <div className='login-divider' aria-hidden='true'>
            <span>{t('auth.login.or')}</span>
          </div>

          <Button
            type='button'
            variant='outline'
            className='login-secondary-button'
            onClick={() => {
              if (!loginConfig?.oidc_enabled) {
                setInfoDialog({
                  title: t('auth.login.ssoUnavailableTitle'),
                  description: t('auth.login.ssoUnavailableDesc'),
                })
                return
              }
              setInfoDialog({
                title: t('auth.login.ssoUnavailableTitle'),
                description: t('auth.login.ssoUnavailableDesc'),
              })
            }}
          >
            <Building2 aria-hidden='true' />
            {t('auth.login.ssoButton')}
          </Button>

          {loginConfig?.registration_enabled ? (
            <p className='login-admin-help'>
              {t('auth.login.noAccount')}{' '}
              <Link to='/auth/register' className='login-text-button font-medium'>
                {t('auth.login.createAccount')}
              </Link>
            </p>
          ) : (
            <p className='login-admin-help'>
              {t('auth.login.needHelp')}{' '}
              <button
                type='button'
                className='login-text-button'
                onClick={() =>
                  setInfoDialog({
                    title: t('auth.login.contactAdminTitle'),
                    description: t('auth.login.contactAdminDesc'),
                  })
                }
              >
                {t('auth.login.contactAdmin')}
              </button>
            </p>
          )}
        </form>
      )}

      <SliderCaptchaModal
        open={sliderOpen}
        onOpenChange={setSliderOpen}
        onVerified={(verification) => {
          setSliderOpen(false)
          void executeLogin({ captchaVerification: verification })
        }}
      />

      <Dialog
        open={Boolean(infoDialog)}
        onOpenChange={(open) => !open && setInfoDialog(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{infoDialog?.title}</DialogTitle>
            <DialogDescription>{infoDialog?.description}</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </AuthLayout>
  )
}
