import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react'
import type { UserMfaSetup } from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { PasswordInput } from '@/components/password-input'
import { getLoginConfig } from '@/modules/platform/api/auth'
import {
  disableMyMfa,
  enableMyMfa,
  getMyMfaStatus,
  setupMyMfa,
} from '@/modules/platform/api/users'

export function MfaTab() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const announce = useContextStore((s) => s.announce)

  const mfaQueryKey = synapseQueryKey(user?.id ?? 'me', tenantId, null, 'mfa')

  const configQuery = useQuery({
    queryKey: ['synapse', 'public', 'login-config'],
    queryFn: getLoginConfig,
    staleTime: 60_000,
  })

  const mfaQuery = useQuery({
    queryKey: mfaQueryKey,
    queryFn: getMyMfaStatus,
    retry: false,
  })

  const [serverDisabled, setServerDisabled] = useState(false)

  // Setup wizard dialog
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupStep, setSetupStep] = useState<1 | 2 | 3>(1)
  const [setupData, setSetupData] = useState<UserMfaSetup | null>(null)
  const [qrSvg, setQrSvg] = useState<string>('')
  const [verifyCode, setVerifyCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [savedCodesAck, setSavedCodesAck] = useState(false)
  const [setupError, setSetupError] = useState<string | null>(null)

  // Disable dialog
  const [disableOpen, setDisableOpen] = useState(false)
  const [disablePassword, setDisablePassword] = useState('')
  const [disableCode, setDisableCode] = useState('')
  const [disableError, setDisableError] = useState<string | null>(null)

  useEffect(() => {
    const uri = setupData?.otpauth_uri
    if (!uri) return
    let cancelled = false
    QRCode.toString(uri, {
      type: 'svg',
      margin: 1,
      width: 200,
    })
      .then((svg) => {
        if (!cancelled) setQrSvg(svg)
      })
      .catch(() => {
        if (!cancelled) setQrSvg('')
      })
    return () => {
      cancelled = true
    }
  }, [setupData?.otpauth_uri])

  const setupMutation = useMutation({
    mutationFn: setupMyMfa,
    onSuccess: (data) => {
      setSetupData(data)
      setSetupStep(1)
      setVerifyCode('')
      setRecoveryCodes([])
      setSavedCodesAck(false)
      setSetupError(null)
      setSetupOpen(true)
      void queryClient.invalidateQueries({ queryKey: mfaQueryKey })
    },
    onError: (err) => {
      if (
        err instanceof ApiError &&
        (err.status === 404 || err.code === 'AUTH_MFA_DISABLED')
      ) {
        setServerDisabled(true)
        return
      }
      setSetupError(err instanceof ApiError ? err.message : t('common.retry'))
    },
  })

  const enableMutation = useMutation({
    mutationFn: enableMyMfa,
    onSuccess: (result) => {
      setRecoveryCodes(result.recovery_codes)
      setSetupStep(3)
      setSetupError(null)
      void queryClient.invalidateQueries({ queryKey: mfaQueryKey })
    },
    onError: (err) => {
      setSetupError(err instanceof ApiError ? err.message : t('common.retry'))
    },
  })

  const disableMutation = useMutation({
    mutationFn: disableMyMfa,
    onSuccess: () => {
      setDisableOpen(false)
      setDisablePassword('')
      setDisableCode('')
      setDisableError(null)
      void queryClient.invalidateQueries({ queryKey: mfaQueryKey })
    },
    onError: (err) => {
      setDisableError(err instanceof ApiError ? err.message : t('common.retry'))
    },
  })

  const isMfaDisabledByServer =
    serverDisabled || configQuery.data?.mfa_enabled === false

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      announce(t('common.copied'))
    } catch {
      // Clipboard API unavailable
    }
  }

  const downloadRecoveryCodes = () => {
    const content = [
      'Synapse MFA Recovery Codes (One-Time Use)',
      `Account: ${user?.email ?? ''}`,
      '',
      ...recoveryCodes,
      '',
    ].join('\n')
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'synapse-mfa-recovery-codes.txt'
    link.click()
    URL.revokeObjectURL(url)
  }

  const handleSetupDialogOpenChange = (open: boolean) => {
    // On Step 3, require explicit confirmation checkbox before closing
    if (!open && setupStep === 3 && !savedCodesAck) {
      return
    }
    setSetupOpen(open)
    if (!open) {
      setSetupData(null)
      setRecoveryCodes([])
      setSavedCodesAck(false)
      setVerifyCode('')
      setSetupError(null)
    }
  }

  if (mfaQuery.isLoading) {
    return (
      <Card>
        <CardContent className='space-y-3 pt-6'>
          <Skeleton className='h-8 w-52' />
          <Skeleton className='h-20 w-full' />
        </CardContent>
      </Card>
    )
  }

  const status = mfaQuery.data
  const remaining = status?.recovery_codes_remaining ?? 0

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('profile.tab.mfa')}</CardTitle>
        <CardDescription>{t('profile.globalHint')}</CardDescription>
      </CardHeader>

      <CardContent className='space-y-4'>
        {isMfaDisabledByServer && (
          <Alert>
            <ShieldOff className='size-4' aria-hidden='true' />
            <AlertDescription>{t('profile.mfa.serverDisabled')}</AlertDescription>
          </Alert>
        )}

        {setupError && !setupOpen && (
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription>{setupError}</AlertDescription>
          </Alert>
        )}

        {!isMfaDisabledByServer && status && (
          <div className='space-y-4'>
            <div className='flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4'>
              <div className='flex items-center gap-3'>
                <div
                  className={`flex size-10 items-center justify-center rounded-full ${
                    status.enabled
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {status.enabled ? (
                    <ShieldCheck className='size-5' aria-hidden='true' />
                  ) : (
                    <ShieldOff className='size-5' aria-hidden='true' />
                  )}
                </div>
                <div>
                  <div className='flex items-center gap-2'>
                    <p className='font-medium'>
                      {status.enabled
                        ? t('profile.mfa.enabled')
                        : status.pending_setup
                          ? t('profile.mfa.pending')
                          : t('profile.mfa.disabled')}
                    </p>
                    <Badge variant={status.enabled ? 'default' : 'secondary'}>
                      {status.enabled ? 'TOTP' : 'OFF'}
                    </Badge>
                  </div>
                  {status.enabled && (
                    <p className='text-xs text-muted-foreground'>
                      {t('profile.mfa.recoveryRemaining', { count: remaining })}
                    </p>
                  )}
                </div>
              </div>

              <div>
                {status.enabled ? (
                  <Button
                    type='button'
                    variant='destructive'
                    className='h-11'
                    onClick={() => {
                      setDisableError(null)
                      setDisableOpen(true)
                    }}
                  >
                    {t('profile.mfa.disableBtn')}
                  </Button>
                ) : (
                  <Button
                    type='button'
                    className='h-11'
                    disabled={setupMutation.isPending}
                    onClick={() => setupMutation.mutate()}
                  >
                    {setupMutation.isPending && (
                      <Loader2
                        className='me-2 size-4 animate-spin'
                        aria-hidden='true'
                      />
                    )}
                    {status.pending_setup
                      ? t('profile.mfa.continueBtn')
                      : t('profile.mfa.enableBtn')}
                  </Button>
                )}
              </div>
            </div>

            {status.enabled && remaining === 0 && (
              <Alert variant='destructive' role='alert'>
                <AlertTriangle className='size-4' aria-hidden='true' />
                <AlertDescription>
                  {t('profile.mfa.recoveryEmpty')}
                </AlertDescription>
              </Alert>
            )}

            {status.enabled && remaining > 0 && remaining <= 3 && (
              <Alert className='border-amber-500/40 bg-amber-500/10'>
                <AlertTriangle className='size-4' aria-hidden='true' />
                <AlertDescription>
                  {t('profile.mfa.recoveryLow')}
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}
      </CardContent>

      {/* 3-Step MFA Setup Wizard Dialog */}
      <Dialog open={setupOpen} onOpenChange={handleSetupDialogOpenChange}>
        <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>
              {setupStep === 3
                ? t('profile.mfa.step3Title')
                : t('profile.mfa.setupTitle')}
            </DialogTitle>
            <DialogDescription>
              {setupStep === 1
                ? t('profile.mfa.step1Desc')
                : setupStep === 2
                  ? t('profile.mfa.step2Desc')
                  : t('profile.mfa.step3Desc')}
            </DialogDescription>
          </DialogHeader>

          {setupError && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{setupError}</AlertDescription>
            </Alert>
          )}

          {setupStep === 1 && setupData && (
            <div className='space-y-4'>
              {qrSvg && (
                <div
                  className='mx-auto flex w-fit items-center justify-center rounded-lg border bg-white p-3'
                  dangerouslySetInnerHTML={{ __html: qrSvg }}
                />
              )}

              <div className='space-y-1.5'>
                <Label>{t('profile.mfa.manualSecret')}</Label>
                <div className='flex items-center gap-2'>
                  <code className='flex-1 rounded-md border bg-muted px-3 py-2 font-mono text-xs break-all'>
                    {setupData.secret}
                  </code>
                  <Button
                    type='button'
                    variant='outline'
                    size='icon'
                    className='h-11 w-11 shrink-0'
                    aria-label={t('common.copy')}
                    onClick={() => void copyText(setupData.secret)}
                  >
                    <Copy className='size-4' aria-hidden='true' />
                  </Button>
                </div>
              </div>

              <DialogFooter>
                <Button
                  type='button'
                  className='h-11 w-full'
                  onClick={() => {
                    setSetupError(null)
                    setSetupStep(2)
                  }}
                >
                  {t('profile.mfa.nextStep')}
                </Button>
              </DialogFooter>
            </div>
          )}

          {setupStep === 2 && (
            <form
              className='space-y-4'
              onSubmit={(e) => {
                e.preventDefault()
                if (enableMutation.isPending) return
                enableMutation.mutate({ code: verifyCode.trim() })
              }}
            >
              <div className='space-y-1.5'>
                <Label htmlFor='mfa-setup-code'>
                  {t('auth.login.mfaCodeLabel')}
                </Label>
                <Input
                  id='mfa-setup-code'
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                  inputMode='numeric'
                  autoComplete='one-time-code'
                  maxLength={6}
                  placeholder='000000'
                  disabled={enableMutation.isPending}
                  className='h-11 font-mono tracking-widest'
                />
              </div>

              <DialogFooter className='gap-2 sm:justify-between'>
                <Button
                  type='button'
                  variant='outline'
                  className='h-11'
                  disabled={enableMutation.isPending}
                  onClick={() => setSetupStep(1)}
                >
                  {t('common.back')}
                </Button>
                <Button
                  type='submit'
                  className='h-11'
                  disabled={enableMutation.isPending || verifyCode.trim().length < 6}
                  aria-busy={enableMutation.isPending}
                >
                  {enableMutation.isPending && (
                    <Loader2
                      className='me-2 size-4 animate-spin'
                      aria-hidden='true'
                    />
                  )}
                  {t('common.confirm')}
                </Button>
              </DialogFooter>
            </form>
          )}

          {setupStep === 3 && (
            <div className='space-y-4'>
              <Alert role='status'>
                <CheckCircle2 className='size-4' aria-hidden='true' />
                <AlertTitle>{t('profile.mfa.enabled')}</AlertTitle>
              </Alert>

              <div className='grid grid-cols-2 gap-2 rounded-lg border bg-muted/40 p-3 font-mono text-xs'>
                {recoveryCodes.map((code) => (
                  <div
                    key={code}
                    className='rounded bg-background px-2.5 py-1.5 text-center'
                  >
                    {code}
                  </div>
                ))}
              </div>

              <div className='flex flex-wrap gap-2'>
                <Button
                  type='button'
                  variant='outline'
                  className='h-11 flex-1'
                  onClick={() => void copyText(recoveryCodes.join('\n'))}
                >
                  <Copy className='me-1.5 size-4' aria-hidden='true' />
                  {t('profile.mfa.copyAll')}
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  className='h-11 flex-1'
                  onClick={downloadRecoveryCodes}
                >
                  <Download className='me-1.5 size-4' aria-hidden='true' />
                  {t('profile.mfa.downloadTxt')}
                </Button>
              </div>

              <div className='flex items-center gap-2 pt-1'>
                <Checkbox
                  id='saved-recovery-codes'
                  checked={savedCodesAck}
                  onCheckedChange={(checked) =>
                    setSavedCodesAck(checked === true)
                  }
                />
                <Label
                  htmlFor='saved-recovery-codes'
                  className='cursor-pointer text-sm font-normal'
                >
                  {t('profile.mfa.savedCheckbox')}
                </Label>
              </div>

              <DialogFooter>
                <Button
                  type='button'
                  className='h-11 w-full'
                  disabled={!savedCodesAck}
                  onClick={() => handleSetupDialogOpenChange(false)}
                >
                  {t('common.close')}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Disable MFA Dialog */}
      <Dialog open={disableOpen} onOpenChange={setDisableOpen}>
        <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>{t('profile.mfa.disableTitle')}</DialogTitle>
            <DialogDescription>
              {t('profile.mfa.disableDesc')}
            </DialogDescription>
          </DialogHeader>

          {disableError && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{disableError}</AlertDescription>
            </Alert>
          )}

          <form
            className='space-y-4'
            onSubmit={(e) => {
              e.preventDefault()
              if (disableMutation.isPending) return
              disableMutation.mutate({
                current_password: disablePassword,
                code: disableCode.trim(),
              })
            }}
          >
            <div className='space-y-1.5'>
              <Label htmlFor='disable-mfa-password'>
                {t('profile.password.current')}
              </Label>
              <PasswordInput
                id='disable-mfa-password'
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                autoComplete='current-password'
                disabled={disableMutation.isPending}
                className='[&_input]:h-11'
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='disable-mfa-code'>
                {t('auth.login.mfaCodeLabel')}
              </Label>
              <Input
                id='disable-mfa-code'
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                inputMode='numeric'
                autoComplete='one-time-code'
                maxLength={6}
                placeholder='000000'
                disabled={disableMutation.isPending}
                className='h-11 font-mono tracking-widest'
              />
            </div>

            <DialogFooter className='gap-2'>
              <Button
                type='button'
                variant='outline'
                className='h-11'
                disabled={disableMutation.isPending}
                onClick={() => setDisableOpen(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type='submit'
                variant='destructive'
                className='h-11'
                disabled={
                  disableMutation.isPending ||
                  disablePassword.length < 8 ||
                  disableCode.trim().length < 6
                }
                aria-busy={disableMutation.isPending}
              >
                {disableMutation.isPending && (
                  <Loader2
                    className='me-2 size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {t('profile.mfa.disableBtn')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
