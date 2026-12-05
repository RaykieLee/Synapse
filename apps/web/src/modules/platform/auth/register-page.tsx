import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { AlertCircle, ArrowLeft, Info, Loader2 } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/password-input'
import {
  getLoginConfig,
  registerTenant,
  sendRegisterSmsCode,
} from '@/modules/platform/api/auth'
import { AuthLayout } from './auth-layout'

const registerSchema = z
  .object({
    tenant_name: z.string().trim().min(1).max(100),
    tenant_code: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z][a-z0-9-]{2,31}$/),
    full_name: z.string().trim().min(1).max(255),
    email: z.string().trim().email(),
    mobile: z.string().trim().min(11).max(32),
    sms_code: z.string().trim().length(6),
    password: z.string().min(8).max(128),
    confirm_password: z.string().min(8).max(128),
  })
  .refine((data) => data.password === data.confirm_password, {
    path: ['confirm_password'],
    message: 'Passwords do not match',
  })

type FieldErrors = Partial<
  Record<
    | 'tenant_name'
    | 'tenant_code'
    | 'full_name'
    | 'email'
    | 'mobile'
    | 'sms_code'
    | 'password'
    | 'confirm_password',
    string
  >
>

export function RegisterPage() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const setSession = useAuthStore((s) => s.setSession)
  const resetContext = useContextStore((s) => s.resetContext)

  const configQuery = useQuery({
    queryKey: ['synapse', 'public', 'login-config'],
    queryFn: getLoginConfig,
    staleTime: 60_000,
    retry: 1,
  })

  const [tenantName, setTenantName] = useState('')
  const [tenantCode, setTenantCode] = useState('')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [mobile, setMobile] = useState('')
  const [smsCode, setSmsCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [debugCode, setDebugCode] = useState<string | null>(null)
  const [smsCooldown, setSmsCooldown] = useState(0)
  const [sendingSms, setSendingSms] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (smsCooldown <= 0) return
    const timer = window.setInterval(() => {
      setSmsCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [smsCooldown])

  if (configQuery.isLoading) {
    return (
      <AuthLayout>
        <Card>
          <CardContent className='flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground'>
            <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            <span>{t('common.loading')}</span>
          </CardContent>
        </Card>
      </AuthLayout>
    )
  }

  if (configQuery.data && !configQuery.data.registration_enabled) {
    return (
      <AuthLayout>
        <Card>
          <CardHeader>
            <CardTitle className='text-xl'>
              {t('auth.register.disabledTitle')}
            </CardTitle>
            <CardDescription>
              {t('auth.register.disabledDesc')}
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button asChild className='h-11 w-full'>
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

  const handleSendSms = async () => {
    if (sendingSms || smsCooldown > 0) return
    const trimmedMobile = mobile.trim()
    if (trimmedMobile.length < 11) {
      setFieldErrors((prev) => ({ ...prev, mobile: 'Invalid mobile number' }))
      return
    }
    setSendingSms(true)
    setFormError(null)
    setFieldErrors((prev) => ({ ...prev, mobile: undefined }))
    try {
      const response = await sendRegisterSmsCode({
        tenant_code: configQuery.data?.default_tenant_code || 'default',
        mobile: trimmedMobile,
        scene: 'register',
      })
      setSmsCooldown(response.retry_after_seconds || 60)
      setDebugCode(response.debug_code ?? null)
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'AUTH_MOBILE_INVALID') {
          setFieldErrors((prev) => ({ ...prev, mobile: err.message }))
        } else if (
          err.status === 429 ||
          err.code === 'AUTH_SMS_RESEND_LIMITED' ||
          err.code === 'AUTH_SMS_RATE_LIMITED'
        ) {
          setSmsCooldown(60)
          setFormError(err.message)
        } else {
          setFormError(err.message)
        }
      } else {
        setFormError(t('common.retry'))
      }
    } finally {
      setSendingSms(false)
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (submitting) return
    const parsed = registerSchema.safeParse({
      tenant_name: tenantName,
      tenant_code: tenantCode,
      full_name: fullName,
      email,
      mobile,
      sms_code: smsCode,
      password,
      confirm_password: confirmPassword,
    })
    if (!parsed.success) {
      const next: FieldErrors = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof FieldErrors
        if (key && !next[key]) next[key] = issue.message
      }
      setFieldErrors(next)
      return
    }

    setFieldErrors({})
    setFormError(null)
    setSubmitting(true)
    try {
      const token = await registerTenant({
        tenant_name: parsed.data.tenant_name,
        tenant_code: parsed.data.tenant_code,
        full_name: parsed.data.full_name,
        email: parsed.data.email,
        mobile: parsed.data.mobile,
        sms_code: parsed.data.sms_code,
        password: parsed.data.password,
      })
      resetContext()
      queryClient.clear()
      setSession({
        accessToken: token.access_token,
        tenantId: token.tenant_id ?? null,
      })
      await navigate({ to: '/dashboard', replace: true })
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'TENANT_CODE_CONFLICT' || err.code === 'TENANT_CODE_INVALID') {
          setFieldErrors((prev) => ({ ...prev, tenant_code: err.message }))
        } else if (err.code === 'USER_EMAIL_CONFLICT') {
          setFieldErrors((prev) => ({ ...prev, email: err.message }))
        } else if (err.code === 'USER_MOBILE_CONFLICT' || err.code === 'AUTH_MOBILE_INVALID') {
          setFieldErrors((prev) => ({ ...prev, mobile: err.message }))
        } else if (err.code === 'AUTH_SMS_CODE_INVALID') {
          setFieldErrors((prev) => ({ ...prev, sms_code: err.message }))
        } else {
          setFormError(err.message)
        }
      } else {
        setFormError(t('common.retry'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout>
      <Card>
        <CardHeader>
          <CardTitle className='text-xl'>{t('auth.register.title')}</CardTitle>
          <CardDescription>{t('auth.register.subtitle')}</CardDescription>
        </CardHeader>

        <CardContent className='space-y-4'>
          {formError && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          {debugCode && (
            <Alert role='status'>
              <Info className='size-4' aria-hidden='true' />
              <AlertTitle>{t('auth.register.smsCode')}</AlertTitle>
              <AlertDescription>
                {t('auth.register.debugHint', { code: debugCode })}
              </AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleSubmit} className='space-y-3.5'>
            <div className='grid gap-3.5 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='reg-tenant-name'>
                  {t('auth.register.tenantName')}
                </Label>
                <Input
                  id='reg-tenant-name'
                  value={tenantName}
                  onChange={(e) => setTenantName(e.target.value)}
                  disabled={submitting}
                  className='h-11'
                />
                {fieldErrors.tenant_name && (
                  <p className='text-xs text-destructive'>
                    {fieldErrors.tenant_name}
                  </p>
                )}
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='reg-tenant-code'>
                  {t('auth.register.tenantCode')}
                </Label>
                <Input
                  id='reg-tenant-code'
                  value={tenantCode}
                  onChange={(e) => setTenantCode(e.target.value)}
                  placeholder='acme-corp'
                  disabled={submitting}
                  className='h-11'
                />
                <p className='text-[11px] text-muted-foreground'>
                  {t('auth.register.tenantCodeHint')}
                </p>
                {fieldErrors.tenant_code && (
                  <p className='text-xs text-destructive'>
                    {fieldErrors.tenant_code}
                  </p>
                )}
              </div>
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='reg-full-name'>
                {t('auth.register.fullName')}
              </Label>
              <Input
                id='reg-full-name'
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                disabled={submitting}
                className='h-11'
              />
              {fieldErrors.full_name && (
                <p className='text-xs text-destructive'>
                  {fieldErrors.full_name}
                </p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='reg-email'>{t('auth.login.email')}</Label>
              <Input
                id='reg-email'
                type='email'
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete='email'
                disabled={submitting}
                className='h-11'
              />
              {fieldErrors.email && (
                <p className='text-xs text-destructive'>{fieldErrors.email}</p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='reg-mobile'>{t('auth.register.mobile')}</Label>
              <div className='flex gap-2'>
                <Input
                  id='reg-mobile'
                  type='tel'
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder='13800138000'
                  disabled={submitting}
                  className='h-11 flex-1'
                />
                <Button
                  type='button'
                  variant='outline'
                  className='h-11 shrink-0'
                  disabled={sendingSms || smsCooldown > 0 || submitting}
                  onClick={() => void handleSendSms()}
                >
                  {sendingSms && (
                    <Loader2
                      className='me-1.5 size-4 animate-spin'
                      aria-hidden='true'
                    />
                  )}
                  {smsCooldown > 0
                    ? `${smsCooldown}s`
                    : t('auth.register.sendCode')}
                </Button>
              </div>
              {fieldErrors.mobile && (
                <p className='text-xs text-destructive'>{fieldErrors.mobile}</p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='reg-sms-code'>{t('auth.register.smsCode')}</Label>
              <Input
                id='reg-sms-code'
                value={smsCode}
                onChange={(e) => setSmsCode(e.target.value)}
                inputMode='numeric'
                maxLength={6}
                placeholder='000000'
                disabled={submitting}
                className='h-11 font-mono tracking-widest'
              />
              {fieldErrors.sms_code && (
                <p className='text-xs text-destructive'>
                  {fieldErrors.sms_code}
                </p>
              )}
            </div>

            <div className='grid gap-3.5 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='reg-password'>{t('auth.login.password')}</Label>
                <PasswordInput
                  id='reg-password'
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete='new-password'
                  disabled={submitting}
                  className='[&_input]:h-11'
                />
                {fieldErrors.password && (
                  <p className='text-xs text-destructive'>
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='reg-confirm-password'>
                  {t('auth.reset.confirmPassword')}
                </Label>
                <PasswordInput
                  id='reg-confirm-password'
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete='new-password'
                  disabled={submitting}
                  className='[&_input]:h-11'
                />
                {fieldErrors.confirm_password && (
                  <p className='text-xs text-destructive'>
                    {fieldErrors.confirm_password}
                  </p>
                )}
              </div>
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
              {t('auth.register.submit')}
            </Button>
          </form>
        </CardContent>

        <CardFooter className='justify-center text-sm text-muted-foreground'>
          <span>{t('auth.register.hasAccount')}</span>
          <Link
            to='/auth/login'
            className='ms-1 font-medium text-primary underline-offset-4 hover:underline'
          >
            {t('auth.login.submit')}
          </Link>
        </CardFooter>
      </Card>
    </AuthLayout>
  )
}
