import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createSmsChannel, updateSmsChannel } from '@/modules/platform/api/sms'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { SmsChannelPublic } from '@/api/generated'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  buildSmsChannelPayload,
  getSmsErrorMessage,
  smsChannelToDraft,
  SMS_PROVIDERS,
  smsChannelsQueryKey,
  validateSmsChannelDraft,
} from './sms-helpers'

export type SmsChannelFormState = {
  open: boolean
  mode: 'create' | 'edit'
  channel?: SmsChannelPublic | null
}

export const closedSmsChannelForm: SmsChannelFormState = {
  open: false,
  mode: 'create',
}

export function SmsChannelDialog({
  form,
  onOpenChange,
}: {
  form: SmsChannelFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('sms.channels.createTitle')
              : t('sms.channels.editTitle', { name: form.channel?.name ?? '' })}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <SmsChannelFormBody
            key={`${form.mode}-${form.channel?.id ?? 'new'}`}
            form={form}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SmsChannelFormBody({
  form,
  onClose,
}: {
  form: SmsChannelFormState
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.channel : null
  const initial = existing
    ? smsChannelToDraft(existing)
    : smsChannelToDraft({
        name: '',
        code: '',
        signature: '',
        provider: 'debug',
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
      const validationError = validateSmsChannelDraft(draft)
      if (validationError) throw new Error(validationError)
      const payload = buildSmsChannelPayload(draft) as {
        name: string
        code: string
        provider: string
        signature: string
        api_key: string | null
        api_secret?: string
        callback_url: string | null
        is_default: boolean
        is_active: boolean
        remark: string | null
      }
      return existing
        ? updateSmsChannel(existing.id, payload)
        : createSmsChannel(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: smsChannelsQueryKey(actorId, tenantId),
      })
      toast.success(
        existing
          ? t('sms.channels.updated', { name: saved.name })
          : t('sms.channels.created', { name: saved.name })
      )
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && /^[A-Z_]+$/.test(error.message)) {
        const errorCode = error.message
          .toLowerCase()
          .replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
        setFormError(t(`sms.error.${errorCode}`))
        return
      }
      setFormError(getSmsErrorMessage(error, t))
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
          <Label htmlFor='sms-channel-name'>
            {t('sms.channels.form.name')} *
          </Label>
          <Input
            id='sms-channel-name'
            required
            maxLength={100}
            value={draft.name}
            onChange={(event) => update('name', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='sms-channel-code'>
            {t('sms.channels.form.code')} *
          </Label>
          <Input
            id='sms-channel-code'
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
          <Label htmlFor='sms-channel-provider'>
            {t('sms.channels.form.provider')}
          </Label>
          <Select
            value={draft.provider}
            onValueChange={(value) => update('provider', value)}
          >
            <SelectTrigger id='sms-channel-provider' className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SMS_PROVIDERS.map((provider) => (
                <SelectItem key={provider} value={provider}>
                  {t(`sms.channels.form.provider.${provider}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='sms-channel-signature'>
            {t('sms.channels.form.signature')} *
          </Label>
          <Input
            id='sms-channel-signature'
            required
            maxLength={100}
            value={draft.signature}
            onChange={(event) => update('signature', event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='sms-channel-api-key'>
            {t('sms.channels.form.apiKey')}
          </Label>
          <Input
            id='sms-channel-api-key'
            className='font-mono'
            value={draft.api_key}
            onChange={(event) => update('api_key', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='sms-channel-api-secret'>
            {t('sms.channels.form.apiSecret')}
          </Label>
          <Input
            id='sms-channel-api-secret'
            type='password'
            autoComplete='new-password'
            className='font-mono'
            placeholder={t('sms.channels.form.apiSecretPlaceholder')}
            value={draft.api_secret}
            onChange={(event) => update('api_secret', event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='sms-channel-callback'>
          {t('sms.channels.form.callbackUrl')}
        </Label>
        <Input
          id='sms-channel-callback'
          value={draft.callback_url}
          onChange={(event) => update('callback_url', event.target.value)}
        />
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='sms-channel-remark'>
          {t('sms.channels.form.remark')}
        </Label>
        <Textarea
          id='sms-channel-remark'
          rows={2}
          maxLength={255}
          value={draft.remark}
          onChange={(event) => update('remark', event.target.value)}
        />
      </div>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='sms-channel-default' className='text-sm font-normal'>
            {t('sms.channels.form.isDefault')}
          </Label>
          <Switch
            id='sms-channel-default'
            checked={draft.is_default}
            onCheckedChange={(value) => update('is_default', value)}
          />
        </div>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='sms-channel-active' className='text-sm font-normal'>
            {t('sms.channels.form.isActive')}
          </Label>
          <Switch
            id='sms-channel-active'
            checked={draft.is_active}
            onCheckedChange={(value) => update('is_active', value)}
          />
        </div>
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
