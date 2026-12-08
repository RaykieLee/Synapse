import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  exchangeOidcTicket,
  getOidcLoginConnections,
  getPublicSettings,
  getLoginConfig,
  getMathCaptcha,
  loginAccessToken,
  type LoginPayload,
  type OidcLoginConnection,
} from '@/modules/platform/api/auth'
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
  LogIn,
  UserRound,
} from 'lucide-react'
import type { LoginCaptchaChallenge, LoginConfig } from '@/api/generated'
import {
  getRememberedEmail,
  setRememberedEmail,
  useAuthStore,
} from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { ApiError, isSafeRedirectPath } from '@/lib/api-client'
import { getLocale, translate, useI18n } from '@/lib/i18n'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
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
import { AuthLayout } from './auth-layout'
import {
  cacheLoginRoutePreferences,
  readLoginRoutePreferences,
  resolvePostLoginPath,
} from './login-preferences'
import { SliderCaptchaModal } from './slider-captcha-modal'

const OIDC_REDIRECT_KEY = 'synapse:oidc-redirect'

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
})

export interface LoginPageProps {
  redirect?: string
  reason?: string
  enterpriseTicket?: string
  oidcError?: string
  manualLogin?: boolean
}

export function LoginPage({
  redirect,
  reason,
  enterpriseTicket,
  oidcError,
  manualLogin = false,
}: LoginPageProps) {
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
  const loginConfig: LoginConfig | undefined = loginConfigQuery.data
  const oidcConnectionsQuery = useQuery({
    queryKey: ['synapse', 'public', 'oidc-login-connections'],
    queryFn: getOidcLoginConnections,
    staleTime: 60_000,
    retry: false,
  })
  const publicSettingsQuery = useQuery({
    queryKey: ['synapse', 'public', 'login-route-settings'],
    queryFn: getPublicSettings,
    staleTime: 60_000,
    retry: false,
  })
  const loginRoutePreferences = readLoginRoutePreferences(
    publicSettingsQuery.data
  )
  const publicSettingsRef = useRef(publicSettingsQuery.data)

  const [email, setEmail] = useState(() => getRememberedEmail())
  const [rememberEmail, setRememberEmail] = useState(() =>
    Boolean(getRememberedEmail())
  )
  const [password, setPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string
    password?: string
  }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [autoRedirectCancelled, setAutoRedirectCancelled] = useState(false)
  const [infoDialog, setInfoDialog] = useState<{
    title: string
    description: string
  } | null>(null)
  const exchangedTicketRef = useRef<{
    ticket: string
    promise: ReturnType<typeof exchangeOidcTicket>
  } | null>(null)
  const autoRedirectedRef = useRef(false)

  // Slider captcha state
  const [sliderOpen, setSliderOpen] = useState(false)

  // Math captcha fallback state
  const [mathCaptcha, setMathCaptcha] = useState<LoginCaptchaChallenge | null>(
    null
  )
  const [mathCaptchaCode, setMathCaptchaCode] = useState('')
  const [loadingMathCaptcha, setLoadingMathCaptcha] = useState(false)
  const mathInputRef = useRef<HTMLInputElement | null>(null)

  // MFA step state
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(
    null
  )
  const [mfaCode, setMfaCode] = useState('')
  const [mfaRecoveryMode, setMfaRecoveryMode] = useState(false)
  const [mfaSetupBroken, setMfaSetupBroken] = useState(false)
  const mfaInputRef = useRef<HTMLInputElement | null>(null)

  // Rate limit countdown (seconds)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)

  const isExchangingOidc = Boolean(enterpriseTicket) && !formError

  const beginOidcLogin = useCallback(
    (connection: OidcLoginConnection): boolean => {
      const returnPath = resolvePostLoginPath(
        redirect,
        publicSettingsQuery.data
      )
      try {
        if (returnPath) {
          window.sessionStorage.setItem(OIDC_REDIRECT_KEY, returnPath)
        } else {
          window.sessionStorage.removeItem(OIDC_REDIRECT_KEY)
        }
      } catch {
        return false
      }

      const startUrl = new URL(connection.login_url, window.location.origin)
      if (returnPath) startUrl.searchParams.set('return_path', returnPath)
      window.location.assign(startUrl.toString())
      return true
    },
    [publicSettingsQuery.data, redirect]
  )

  useEffect(() => {
    publicSettingsRef.current = publicSettingsQuery.data
    if (publicSettingsQuery.data) {
      cacheLoginRoutePreferences(publicSettingsQuery.data)
    }
  }, [publicSettingsQuery.data])

  useEffect(() => {
    const connections = oidcConnectionsQuery.data
    if (
      manualLogin ||
      oidcError ||
      enterpriseTicket ||
      autoRedirectCancelled ||
      autoRedirectedRef.current ||
      !loginRoutePreferences.auto_redirect_oidc ||
      !connections ||
      !publicSettingsQuery.isSuccess
    ) {
      return
    }

    const connection = loginRoutePreferences.oidc_connection_code
      ? connections.find(
          (item) => item.code === loginRoutePreferences.oidc_connection_code
        )
      : connections.length === 1
        ? connections[0]
        : undefined
    if (!connection) return

    autoRedirectedRef.current = beginOidcLogin(connection)
  }, [
    autoRedirectCancelled,
    beginOidcLogin,
    enterpriseTicket,
    loginRoutePreferences.auto_redirect_oidc,
    loginRoutePreferences.oidc_connection_code,
    manualLogin,
    oidcConnectionsQuery.data,
    oidcError,
    publicSettingsQuery.isSuccess,
  ])

  useEffect(() => {
    if (!enterpriseTicket) return
    let exchange = exchangedTicketRef.current
    if (!exchange || exchange.ticket !== enterpriseTicket) {
      exchange = {
        ticket: enterpriseTicket,
        promise: exchangeOidcTicket(enterpriseTicket),
      }
      exchangedTicketRef.current = exchange
    }
    const exchangePromise = exchange.promise
    let active = true

    const runExchange = async () => {
      try {
        const token = await exchangePromise
        if (!active) return
        const publicSettings =
          publicSettingsRef.current ??
          (await getPublicSettings().catch(() => []))
        if (!active) return
        let savedRedirect: string | null = null
        try {
          savedRedirect = window.sessionStorage.getItem(OIDC_REDIRECT_KEY)
          window.sessionStorage.removeItem(OIDC_REDIRECT_KEY)
        } catch {
          savedRedirect = null
        }
        resetContext()
        queryClient.clear()
        setSession({
          accessToken: token.access_token,
          tenantId: token.tenant_id ?? null,
        })
        const target = resolvePostLoginPath(
          redirect ?? savedRedirect,
          publicSettings
        )
        await navigate({ to: target as '/dashboard', replace: true })
      } catch (err) {
        if (!active) return
        if (exchangedTicketRef.current?.ticket === enterpriseTicket) {
          exchangedTicketRef.current = null
        }
        const locale = getLocale()
        if (err instanceof ApiError) {
          const codeKey = `auth.oidc.error.${err.code}`
          const translated = translate(codeKey, locale)
          setFormError(
            translated !== codeKey
              ? translated
              : translate('identity.login.errorFallback', locale)
          )
        } else {
          setFormError(translate('common.retry', locale))
        }
        void navigate({
          to: '/auth/login',
          search: redirect ? { redirect } : {},
          replace: true,
        })
      }
    }

    void runExchange()
    return () => {
      active = false
    }
  }, [
    enterpriseTicket,
    navigate,
    queryClient,
    redirect,
    resetContext,
    setSession,
  ])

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
    const payload: LoginPayload = {
      username: normalizedEmail,
      password,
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

      const publicSettings =
        publicSettingsQuery.data ?? (await getPublicSettings().catch(() => []))
      const target = resolvePostLoginPath(redirect, publicSettings)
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

    const parsed = loginSchema.safeParse({ email, password })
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

          {isExchangingOidc && (
            <Alert role='status'>
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
              <AlertDescription>{t('auth.oidc.exchanging')}</AlertDescription>
            </Alert>
          )}

          {oidcError && !formError && !isExchangingOidc && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>
                {(() => {
                  const key = `auth.oidc.error.${oidcError}`
                  const translated = t(key)
                  return translated !== key
                    ? translated
                    : t('identity.login.errorFallback')
                })()}
              </AlertDescription>
            </Alert>
          )}

          {reason === 'session_expired' &&
            !formError &&
            !oidcError &&
            !enterpriseTicket && (
              <Alert role='alert'>
                <AlertCircle className='size-4' aria-hidden='true' />
                <AlertDescription>
                  {t('auth.login.sessionExpired')}
                </AlertDescription>
              </Alert>
            )}

          {reason === 'password_changed' &&
            !formError &&
            !oidcError &&
            !enterpriseTicket && (
              <Alert role='status'>
                <AlertCircle className='size-4' aria-hidden='true' />
                <AlertDescription>
                  {t('auth.login.passwordChanged')}
                </AlertDescription>
              </Alert>
            )}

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

            {!manualLogin &&
              !autoRedirectCancelled &&
              !enterpriseTicket &&
              !oidcError &&
              loginRoutePreferences.auto_redirect_oidc &&
              publicSettingsQuery.isSuccess &&
              oidcConnectionsQuery.data?.some(
                (connection) =>
                  connection.code ===
                    loginRoutePreferences.oidc_connection_code ||
                  (!loginRoutePreferences.oidc_connection_code &&
                    oidcConnectionsQuery.data?.length === 1)
              ) && (
                <Alert role='status'>
                  <LogIn className='size-4' aria-hidden='true' />
                  <AlertDescription className='flex flex-wrap items-center justify-between gap-3'>
                    <span>{t('identity.login.redirecting')}</span>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => setAutoRedirectCancelled(true)}
                    >
                      {t('identity.login.passwordInstead')}
                    </Button>
                  </AlertDescription>
                </Alert>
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
                  <ShieldCheck
                    aria-hidden='true'
                    className='login-input-icon'
                  />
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

          {(loginConfig?.oidc_enabled ||
            (oidcConnectionsQuery.data?.length ?? 0) > 0) && (
            <>
              <div className='login-divider' aria-hidden='true'>
                <span>{t('auth.login.or')}</span>
              </div>

              <div
                className='grid gap-2'
                aria-label={t('identity.login.chooseConnection')}
              >
                {oidcConnectionsQuery.isLoading && (
                  <p
                    className='text-center text-xs text-muted-foreground'
                    role='status'
                  >
                    {t('identity.login.loadingConnections')}
                  </p>
                )}
                {oidcConnectionsQuery.isError && loginConfig?.oidc_enabled && (
                  <p
                    className='text-center text-xs text-muted-foreground'
                    role='status'
                  >
                    {t('identity.login.connectionsFailed')}
                  </p>
                )}
                {(oidcConnectionsQuery.data?.length ?? 0) > 0
                  ? oidcConnectionsQuery.data?.map((connection) => (
                      <Button
                        key={connection.id}
                        type='button'
                        variant='outline'
                        className='login-secondary-button'
                        disabled={submitting || isExchangingOidc}
                        onClick={() => {
                          if (!beginOidcLogin(connection)) {
                            setFormError(t('identity.login.errorFallback'))
                          }
                        }}
                      >
                        <Building2 aria-hidden='true' />
                        <span>
                          {t('identity.login.continueWith', {
                            name: connection.name,
                          })}
                        </span>
                        <Badge
                          variant='secondary'
                          className='ms-1.5 h-5 px-1.5 text-[10px] font-normal'
                        >
                          OIDC
                        </Badge>
                      </Button>
                    ))
                  : loginConfig?.oidc_enabled && (
                      <Button
                        type='button'
                        variant='outline'
                        className='login-secondary-button'
                        disabled={submitting || isExchangingOidc}
                        onClick={() => {
                          try {
                            if (isSafeRedirectPath(redirect)) {
                              window.sessionStorage.setItem(
                                OIDC_REDIRECT_KEY,
                                redirect!
                              )
                            } else {
                              window.sessionStorage.removeItem(
                                OIDC_REDIRECT_KEY
                              )
                            }
                          } catch {
                            setFormError(t('identity.login.errorFallback'))
                          }
                          window.location.assign(
                            loginConfig.oidc_login_url ||
                              '/api/v1/login/enterprise-oidc'
                          )
                        }}
                      >
                        <Building2 aria-hidden='true' />
                        <span>{t('auth.login.ssoButton')}</span>
                        <Badge
                          variant='secondary'
                          className='ms-1.5 h-5 px-1.5 text-[10px] font-normal'
                        >
                          OIDC
                        </Badge>
                      </Button>
                    )}
              </div>
            </>
          )}

          {loginConfig?.registration_enabled ? (
            <p className='login-admin-help'>
              {t('auth.login.noAccount')}{' '}
              <Link
                to='/auth/register'
                className='login-text-button font-medium'
              >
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
