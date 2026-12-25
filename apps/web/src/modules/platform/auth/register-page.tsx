import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Info,
  Loader2,
} from 'lucide-react'
import { z } from 'zod'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
        <div className='flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground'>
          <Loader2 className='size-4 animate-spin' aria-hidden='true' />
          <span>{t('common.loading')}</span>
        </div>
      </AuthLayout>
    )
  }

  if (configQuery.data && !configQuery.data.registration_enabled) {
    return (
      <AuthLayout>
        <div className='login-panel-heading'>
          <h2>{t('auth.register.disabledTitle')}</h2>
          <p>{t('auth.register.disabledDesc')}</p>
        </div>

        <div className='login-form grid gap-4'>
          <Button asChild className='login-submit'>
            <Link to='/auth/login'>
              <ArrowLeft aria-hidden='true' />
              {t('auth.login.backToLogin')}
            </Link>
          </Button>
        </div>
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
        if (
          err.code === 'TENANT_CODE_CONFLICT' ||
          err.code === 'TENANT_CODE_INVALID'
        ) {
          setFieldErrors((prev) => ({ ...prev, tenant_code: err.message }))
        } else if (err.code === 'USER_EMAIL_CONFLICT') {
          setFieldErrors((prev) => ({ ...prev, email: err.message }))
        } else if (
          err.code === 'USER_MOBILE_CONFLICT' ||
          err.code === 'AUTH_MOBILE_INVALID'
        ) {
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
      <div className='login-panel-heading'>
        <h2>{t('auth.register.title')}</h2>
        <p>{t('auth.register.subtitle')}</p>
      </div>

      <form onSubmit={handleSubmit} className='login-form grid gap-4'>
        {formError && (
          <p className='login-error' role='alert'>
            <AlertCircle
              className='me-1.5 inline size-4 align-text-bottom'
              aria-hidden='true'
            />
            {formError}
          </p>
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

        <div className='grid gap-3.5 sm:grid-cols-2'>
          <div className='login-field'>
            <Label htmlFor='reg-tenant-name' className='login-field-label'>
              {t('auth.register.tenantName')}
            </Label>
            <Input
              id='reg-tenant-name'
              value={tenantName}
              onChange={(e) => setTenantName(e.target.value)}
              disabled={submitting}
              className=''
            />
            {fieldErrors.tenant_name && (
              <p className='login-field-error'>{fieldErrors.tenant_name}</p>
            )}
          </div>

          <div className='login-field'>
            <Label htmlFor='reg-tenant-code' className='login-field-label'>
              {t('auth.register.tenantCode')}
            </Label>
            <Input
              id='reg-tenant-code'
              value={tenantCode}
              onChange={(e) => setTenantCode(e.target.value)}
              placeholder='acme-corp'
              disabled={submitting}
              className=''
            />
            <p className='text-[11px] text-[#737986]'>
              {t('auth.register.tenantCodeHint')}
            </p>
            {fieldErrors.tenant_code && (
              <p className='login-field-error'>{fieldErrors.tenant_code}</p>
            )}
          </div>
        </div>

        <div className='login-field'>
          <Label htmlFor='reg-full-name' className='login-field-label'>
            {t('auth.register.fullName')}
          </Label>
          <Input
            id='reg-full-name'
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            disabled={submitting}
            className=''
          />
          {fieldErrors.full_name && (
            <p className='login-field-error'>{fieldErrors.full_name}</p>
          )}
        </div>

        <div className='login-field'>
          <Label htmlFor='reg-email' className='login-field-label'>
            {t('auth.login.email')}
          </Label>
          <Input
            id='reg-email'
            type='email'
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete='email'
            disabled={submitting}
            className=''
          />
          {fieldErrors.email && (
            <p className='login-field-error'>{fieldErrors.email}</p>
          )}
        </div>

        <div className='login-field'>
          <Label htmlFor='reg-mobile' className='login-field-label'>
            {t('auth.register.mobile')}
          </Label>
          <div className='flex gap-2'>
            <Input
              id='reg-mobile'
              type='tel'
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder='13800138000'
              disabled={submitting}
              className='flex-1'
            />
            <Button
              type='button'
              variant='outline'
              className='h-12 shrink-0 rounded-lg border-[#989fa8] bg-transparent text-[#222] hover:bg-[#f1f3ef]'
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
            <p className='login-field-error'>{fieldErrors.mobile}</p>
          )}
        </div>

        <div className='login-field'>
          <Label htmlFor='reg-sms-code' className='login-field-label'>
            {t('auth.register.smsCode')}
          </Label>
          <Input
            id='reg-sms-code'
            value={smsCode}
            onChange={(e) => setSmsCode(e.target.value)}
            inputMode='numeric'
            maxLength={6}
            placeholder='000000'
            disabled={submitting}
            className='font-mono tracking-widest'
          />
          {fieldErrors.sms_code && (
            <p className='login-field-error'>{fieldErrors.sms_code}</p>
          )}
        </div>

        <div className='grid gap-3.5 sm:grid-cols-2'>
          <div className='login-field'>
            <Label htmlFor='reg-password' className='login-field-label'>
              {t('auth.login.password')}
            </Label>
            <PasswordInput
              id='reg-password'
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete='new-password'
              disabled={submitting}
              className='[&_input]:h-12'
            />
            {fieldErrors.password && (
              <p className='login-field-error'>{fieldErrors.password}</p>
            )}
          </div>

          <div className='login-field'>
            <Label htmlFor='reg-confirm-password' className='login-field-label'>
              {t('auth.reset.confirmPassword')}
            </Label>
            <PasswordInput
              id='reg-confirm-password'
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete='new-password'
              disabled={submitting}
              className='[&_input]:h-12'
            />
            {fieldErrors.confirm_password && (
              <p className='login-field-error'>
                {fieldErrors.confirm_password}
              </p>
            )}
          </div>
        </div>

        <Button
          type='submit'
          className='login-submit mt-1'
          disabled={submitting}
          aria-busy={submitting}
        >
          {submitting ? (
            <>
              <Loader2 className='animate-spin' aria-hidden='true' />
              {t('common.loading')}
            </>
          ) : (
            <>
              {t('auth.register.submit')}
              <ArrowRight aria-hidden='true' />
            </>
          )}
        </Button>

        <p className='login-admin-help'>
          {t('auth.register.hasAccount')}{' '}
          <Link to='/auth/login' className='login-text-button font-medium'>
            {t('auth.login.submit')}
          </Link>
        </p>
      </form>
    </AuthLayout>
  )
}
