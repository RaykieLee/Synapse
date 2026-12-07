import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createSmsTemplate,
  sendTestSms,
  updateSmsTemplate,
} from '@/modules/platform/api/sms'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { SmsChannelPublic, SmsTemplatePublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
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
  extractSmsTemplateVariables,
  getSmsErrorMessage,
  smsTemplatesQueryKey,
} from './sms-helpers'

export type SmsTemplateFormState = {
  open: boolean
  mode: 'create' | 'edit'
  template?: SmsTemplatePublic | null
}

export const closedSmsTemplateForm: SmsTemplateFormState = {
  open: false,
  mode: 'create',
}

export function SmsTemplateDialog({
  form,
  channels,
  onOpenChange,
}: {
  form: SmsTemplateFormState
  channels: SmsChannelPublic[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('sms.templates.createTitle')
              : t('sms.templates.editTitle')}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <SmsTemplateFormBody
            key={`${form.mode}-${form.template?.id ?? 'new'}`}
            form={form}
            channels={channels}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SmsTemplateFormBody({
  form,
  channels,
  onClose,
}: {
  form: SmsTemplateFormState
  channels: SmsChannelPublic[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.template : null

  const [type, setType] = useState(existing?.type ?? 'notification')
  const [code, setCode] = useState(existing?.code ?? '')
  const [name, setName] = useState(existing?.name ?? '')
  const [content, setContent] = useState(existing?.content ?? '')
  const [apiTemplateId, setApiTemplateId] = useState(
    existing?.api_template_id ?? ''
  )
  const [channelId, setChannelId] = useState(existing?.channel_id ?? '')
  const [remark, setRemark] = useState(existing?.remark ?? '')
  const [isActive, setIsActive] = useState(existing?.is_active !== false)
  const [formError, setFormError] = useState<string | null>(null)
  const variables = extractSmsTemplateVariables(content)

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!code.trim()) return Promise.reject(new Error('CODE_REQUIRED'))
      if (!name.trim()) return Promise.reject(new Error('NAME_REQUIRED'))
      if (!content.trim()) return Promise.reject(new Error('CONTENT_REQUIRED'))
      const payload = {
        type: type.trim() || 'notification',
        code: code.trim(),
        name: name.trim(),
        content,
        api_template_id: apiTemplateId.trim() || null,
        channel_id: channelId || null,
        remark: remark.trim() || null,
        is_active: isActive,
      }
      return existing
        ? updateSmsTemplate(existing.id, payload)
        : createSmsTemplate(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: smsTemplatesQueryKey(actorId, tenantId),
      })
      toast.success(
        existing
          ? t('sms.templates.updated', { name: saved.name })
          : t('sms.templates.created', { name: saved.name })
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
          <Label htmlFor='sms-template-name'>
            {t('sms.templates.form.name')} *
          </Label>
          <Input
            id='sms-template-name'
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='sms-template-code'>
            {t('sms.templates.form.code')} *
          </Label>
          <Input
            id='sms-template-code'
            required
            maxLength={100}
            className='font-mono'
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='sms-template-type'>
            {t('sms.templates.form.type')}
          </Label>
          <Input
            id='sms-template-type'
            maxLength={50}
            value={type}
            onChange={(event) => setType(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='sms-template-api-id'>
            {t('sms.templates.form.apiTemplateId')}
          </Label>
          <Input
            id='sms-template-api-id'
            maxLength={100}
            value={apiTemplateId}
            onChange={(event) => setApiTemplateId(event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='sms-template-channel'>
          {t('sms.templates.form.channel')}
        </Label>
        <Select
          value={channelId || '__default__'}
          onValueChange={(value) =>
            setChannelId(value === '__default__' ? '' : value)
          }
        >
          <SelectTrigger id='sms-template-channel'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className='max-h-64'>
            <SelectItem value='__default__'>
              {t('sms.templates.form.channelDefault')}
            </SelectItem>
            {channels.map((channel) => (
              <SelectItem key={channel.id} value={channel.id}>
                {channel.name} ({channel.code})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='sms-template-content'>
          {t('sms.templates.form.content')} *
        </Label>
        <Textarea
          id='sms-template-content'
          required
          rows={5}
          maxLength={1000}
          value={content}
          onChange={(event) => setContent(event.target.value)}
        />
        <p className='text-xs text-muted-foreground'>
          {t('sms.templates.form.contentHint')}
        </p>
        {variables.length > 0 && (
          <p className='font-mono text-xs text-muted-foreground'>
            {variables.join(', ')}
          </p>
        )}
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='sms-template-remark'>
          {t('sms.templates.form.remark')}
        </Label>
        <Textarea
          id='sms-template-remark'
          rows={2}
          maxLength={255}
          value={remark}
          onChange={(event) => setRemark(event.target.value)}
        />
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <Label htmlFor='sms-template-active' className='text-sm font-normal'>
          {t('sms.templates.form.isActive')}
        </Label>
        <Switch
          id='sms-template-active'
          checked={isActive}
          onCheckedChange={setIsActive}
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

export function SendTestSmsDialog({
  template,
  onClose,
}: {
  template: SmsTemplatePublic | null
  onClose: () => void
}) {
  const { t } = useI18n()

  return (
    <Dialog
      open={Boolean(template)}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {t('sms.templates.sendTestTitle', { name: template?.name ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {t('sms.templates.sendTestDesc')}
          </DialogDescription>
        </DialogHeader>
        {template && (
          <SendTestSmsBody
            key={template.id}
            template={template}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SendTestSmsBody({
  template,
  onClose,
}: {
  template: SmsTemplatePublic
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const variables = extractSmsTemplateVariables(template.content)
  const [mobile, setMobile] = useState('')
  const [params, setParams] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const sendMutation = useMutation({
    mutationFn: () =>
      sendTestSms(template.id, {
        mobile: mobile.trim(),
        template_params: params,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: smsTemplatesQueryKey(actorId, tenantId),
      })
      toast.success(t('sms.templates.sent'))
      onClose()
    },
    onError: (error) => setFormError(getSmsErrorMessage(error, t)),
  })

  return (
    <form
      className='min-w-0 space-y-4'
      onSubmit={(event) => {
        event.preventDefault()
        setFormError(null)
        sendMutation.mutate()
      }}
    >
      {formError && <ErrorBox message={formError} />}
      <div className='space-y-1.5'>
        <Label htmlFor='sms-test-mobile'>{t('sms.logs.colMobile')} *</Label>
        <Input
          id='sms-test-mobile'
          required
          minLength={6}
          maxLength={32}
          inputMode='tel'
          value={mobile}
          onChange={(event) => setMobile(event.target.value)}
        />
      </div>
      {variables.length > 0 && (
        <div className='grid gap-4 sm:grid-cols-2'>
          {variables.map((name) => (
            <div key={name} className='space-y-1.5'>
              <Label htmlFor={`sms-test-param-${name}`} className='font-mono'>
                {`{{${name}}}`}
              </Label>
              <Input
                id={`sms-test-param-${name}`}
                value={params[name] ?? ''}
                onChange={(event) =>
                  setParams((prev) => ({
                    ...prev,
                    [name]: event.target.value,
                  }))
                }
              />
            </div>
          ))}
        </div>
      )}
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type='submit' disabled={sendMutation.isPending}>
          {sendMutation.isPending && (
            <Loader2
              className='me-1.5 size-4 animate-spin'
              aria-hidden='true'
            />
          )}
          {t('sms.templates.sendTest')}
        </Button>
      </DialogFooter>
    </form>
  )
}
