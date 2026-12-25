import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createMailAccount,
  updateMailAccount,
} from '@/modules/platform/api/mail'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { MailAccountPublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  buildMailAccountPayload,
  getMailErrorMessage,
  mailAccountToDraft,
  mailAccountsQueryKey,
  validateMailAccountDraft,
} from './mail-helpers'

export type MailAccountFormState = {
  open: boolean
  mode: 'create' | 'edit'
  account?: MailAccountPublic | null
}

export const closedMailAccountForm: MailAccountFormState = {
  open: false,
  mode: 'create',
}

export function MailAccountDialog({
  form,
  onOpenChange,
}: {
  form: MailAccountFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('mail.accounts.createTitle')
              : t('mail.accounts.editTitle', {
                  name: form.account?.name ?? '',
                })}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <MailAccountFormBody
            key={`${form.mode}-${form.account?.id ?? 'new'}`}
            form={form}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MailAccountFormBody({
  form,
  onClose,
}: {
  form: MailAccountFormState
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.account : null
  const initial = existing
    ? mailAccountToDraft(existing)
    : mailAccountToDraft({
        name: '',
        code: '',
        email: '',
        host: '',
        port: 465,
      })
  const [draft, setDraft] = useState(initial)
  const [formError, setFormError] = useState<string | null>(null)

  function update<K extends keyof typeof initial>(
    key: K,
    value: (typeof initial)[K]
  ) {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const validationError = validateMailAccountDraft(draft)
      if (validationError) throw new Error(validationError)
      const payload = buildMailAccountPayload(draft) as {
        name: string
        code: string
        email: string
        host: string
        port: number
        username: string | null
        password?: string
        ssl_enable: boolean
        starttls_enable: boolean
        is_default: boolean
        is_active: boolean
        remark: string | null
      }
      return existing
        ? updateMailAccount(existing.id, payload)
        : createMailAccount(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: mailAccountsQueryKey(actorId, tenantId),
      })
      toast.success(
        existing
          ? t('mail.accounts.updated', { name: saved.name })
          : t('mail.accounts.created', { name: saved.name })
      )
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && /^[A-Z_]+$/.test(error.message)) {
        const errorCode = error.message
          .toLowerCase()
          .replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
        setFormError(t(`mail.error.${errorCode}`))
        return
      }
      setFormError(getMailErrorMessage(error, t))
    },
  })

  return (
    <form
      className='min-w-0 space-y-4'
      onSubmit={(event) => {
        event.preventDefault()
        setFormError(null)
        saveMutation.mutate()
      }}
    >
      {formError && <ErrorBox message={formError} />}
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-account-name'>
            {t('mail.accounts.form.name')} *
          </Label>
          <Input
            id='mail-account-name'
            required
            maxLength={100}
            value={draft.name}
            onChange={(event) => update('name', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-account-code'>
            {t('mail.accounts.form.code')} *
          </Label>
          <Input
            id='mail-account-code'
            required
            maxLength={100}
            className='font-mono'
            value={draft.code}
            onChange={(event) => update('code', event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-account-email'>
            {t('mail.accounts.form.email')} *
          </Label>
          <Input
            id='mail-account-email'
            type='email'
            required
            value={draft.email}
            onChange={(event) => update('email', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-account-username'>
            {t('mail.accounts.form.username')}
          </Label>
          <Input
            id='mail-account-username'
            value={draft.username}
            onChange={(event) => update('username', event.target.value)}
          />
          <p className='text-xs text-muted-foreground'>
            {t('mail.accounts.form.usernameHint')}
          </p>
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-account-password'>
            {t('mail.accounts.form.password')}
          </Label>
          <Input
            id='mail-account-password'
            type='password'
            autoComplete='new-password'
            placeholder={t('mail.accounts.form.passwordPlaceholder')}
            value={draft.password}
            onChange={(event) => update('password', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-account-host'>
            {t('mail.accounts.form.host')} *
          </Label>
          <Input
            id='mail-account-host'
            required
            placeholder={t('mail.accounts.form.hostPlaceholder')}
            value={draft.host}
            onChange={(event) => update('host', event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-account-port'>
            {t('mail.accounts.form.port')}
          </Label>
          <Input
            id='mail-account-port'
            type='number'
            min={1}
            max={65535}
            value={draft.port}
            onChange={(event) => update('port', event.target.value)}
          />
        </div>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='mail-account-ssl' className='text-sm font-normal'>
            {t('mail.accounts.form.ssl')}
          </Label>
          <Switch
            id='mail-account-ssl'
            checked={draft.ssl_enable}
            onCheckedChange={(value) => update('ssl_enable', value)}
          />
        </div>
      </div>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label
            htmlFor='mail-account-starttls'
            className='text-sm font-normal'
          >
            {t('mail.accounts.form.starttls')}
          </Label>
          <Switch
            id='mail-account-starttls'
            checked={draft.starttls_enable}
            onCheckedChange={(value) => update('starttls_enable', value)}
          />
        </div>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='mail-account-active' className='text-sm font-normal'>
            {t('mail.accounts.form.isActive')}
          </Label>
          <Switch
            id='mail-account-active'
            checked={draft.is_active}
            onCheckedChange={(value) => update('is_active', value)}
          />
        </div>
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <Label htmlFor='mail-account-default' className='text-sm font-normal'>
          {t('mail.accounts.form.isDefault')}
        </Label>
        <Switch
          id='mail-account-default'
          checked={draft.is_default}
          onCheckedChange={(value) => update('is_default', value)}
        />
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='mail-account-remark'>
          {t('mail.accounts.form.remark')}
        </Label>
        <Textarea
          id='mail-account-remark'
          rows={2}
          maxLength={255}
          value={draft.remark}
          onChange={(event) => update('remark', event.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type='submit' disabled={saveMutation.isPending}>
          {saveMutation.isPending && (
            <Loader2
              className='me-1.5 size-4 animate-spin'
              aria-hidden='true'
            />
          )}
          {t('common.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}
