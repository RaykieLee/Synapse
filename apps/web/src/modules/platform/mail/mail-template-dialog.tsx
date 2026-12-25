import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createMailTemplate,
  sendTestMail,
  updateMailTemplate,
} from '@/modules/platform/api/mail'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { MailAccountPublic, MailTemplatePublic } from '@/api/generated'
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
  extractMailTemplateVariables,
  getMailErrorMessage,
  mailTemplatesQueryKey,
} from './mail-helpers'

export type MailTemplateFormState = {
  open: boolean
  mode: 'create' | 'edit'
  template?: MailTemplatePublic | null
}

export const closedMailTemplateForm: MailTemplateFormState = {
  open: false,
  mode: 'create',
}

export function MailTemplateDialog({
  form,
  accounts,
  onOpenChange,
}: {
  form: MailTemplateFormState
  accounts: MailAccountPublic[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('mail.templates.createTitle')
              : t('mail.templates.editTitle')}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <MailTemplateFormBody
            key={`${form.mode}-${form.template?.id ?? 'new'}`}
            form={form}
            accounts={accounts}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MailTemplateFormBody({
  form,
  accounts,
  onClose,
}: {
  form: MailTemplateFormState
  accounts: MailAccountPublic[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.template : null

  const [name, setName] = useState(existing?.name ?? '')
  const [code, setCode] = useState(existing?.code ?? '')
  const [accountId, setAccountId] = useState(existing?.account_id ?? '')
  const [nickname, setNickname] = useState(existing?.nickname ?? '')
  const [title, setTitle] = useState(existing?.title ?? '')
  const [content, setContent] = useState(existing?.content ?? '')
  const [remark, setRemark] = useState(existing?.remark ?? '')
  const [isActive, setIsActive] = useState(existing?.is_active !== false)
  const [formError, setFormError] = useState<string | null>(null)
  const variables = extractMailTemplateVariables(content)

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!name.trim()) return Promise.reject(new Error('NAME_REQUIRED'))
      if (!code.trim()) return Promise.reject(new Error('CODE_REQUIRED'))
      if (!title.trim()) return Promise.reject(new Error('TITLE_REQUIRED'))
      if (!content.trim()) return Promise.reject(new Error('CONTENT_REQUIRED'))
      const payload = {
        name: name.trim(),
        code: code.trim(),
        account_id: accountId || null,
        nickname: nickname.trim() || null,
        title: title.trim(),
        content,
        remark: remark.trim() || null,
        is_active: isActive,
      }
      return existing
        ? updateMailTemplate(existing.id, payload)
        : createMailTemplate(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: mailTemplatesQueryKey(actorId, tenantId),
      })
      toast.success(
        existing
          ? t('mail.templates.updated', { name: saved.name })
          : t('mail.templates.created', { name: saved.name })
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
          <Label htmlFor='mail-template-name'>
            {t('mail.templates.form.name')} *
          </Label>
          <Input
            id='mail-template-name'
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-template-code'>
            {t('mail.templates.form.code')} *
          </Label>
          <Input
            id='mail-template-code'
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
          <Label htmlFor='mail-template-account'>
            {t('mail.templates.form.account')}
          </Label>
          <Select
            value={accountId || '__default__'}
            onValueChange={(value) =>
              setAccountId(value === '__default__' ? '' : value)
            }
          >
            <SelectTrigger id='mail-template-account'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className='max-h-64'>
              <SelectItem value='__default__'>
                {t('mail.templates.form.accountDefault')}
              </SelectItem>
              {accounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.name} ({account.email})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='mail-template-nickname'>
            {t('mail.templates.form.nickname')}
          </Label>
          <Input
            id='mail-template-nickname'
            maxLength={100}
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='mail-template-title'>
          {t('mail.templates.form.title')} *
        </Label>
        <Input
          id='mail-template-title'
          required
          maxLength={255}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='mail-template-content'>
          {t('mail.templates.form.content')} *
        </Label>
        <Textarea
          id='mail-template-content'
          required
          rows={10}
          maxLength={20_000}
          value={content}
          onChange={(event) => setContent(event.target.value)}
        />
        <p className='text-xs text-muted-foreground'>
          {t('mail.templates.form.contentHint')}
        </p>
        {variables.length > 0 && (
          <p className='font-mono text-xs text-muted-foreground'>
            {variables.join(', ')}
          </p>
        )}
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='mail-template-remark'>
          {t('mail.templates.form.remark')}
        </Label>
        <Textarea
          id='mail-template-remark'
          rows={2}
          maxLength={255}
          value={remark}
          onChange={(event) => setRemark(event.target.value)}
        />
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <Label htmlFor='mail-template-active' className='text-sm font-normal'>
          {t('mail.templates.form.isActive')}
        </Label>
        <Switch
          id='mail-template-active'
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

export function SendTestMailDialog({
  template,
  onClose,
}: {
  template: MailTemplatePublic | null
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
            {t('mail.templates.sendTestTitle', { name: template?.name ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {t('mail.templates.sendTestDesc')}
          </DialogDescription>
        </DialogHeader>
        {template && (
          <SendTestMailBody
            key={template.id}
            template={template}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SendTestMailBody({
  template,
  onClose,
}: {
  template: MailTemplatePublic
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const variables = extractMailTemplateVariables(template.content)
  const [toEmail, setToEmail] = useState('')
  const [params, setParams] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const sendMutation = useMutation({
    mutationFn: () =>
      sendTestMail(template.id, {
        to_email: toEmail.trim(),
        template_params: params,
      }),
    onSuccess: async (log) => {
      if (log.send_status !== 'success') {
        setFormError(t('mail.logs.deliveryFailed'))
        return
      }
      await queryClient.invalidateQueries({
        queryKey: mailTemplatesQueryKey(actorId, tenantId),
      })
      toast.success(t('mail.templates.sent'))
      onClose()
    },
    onError: (error) => setFormError(getMailErrorMessage(error, t)),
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
        <Label htmlFor='mail-test-to'>{t('mail.logs.colTo')} *</Label>
        <Input
          id='mail-test-to'
          type='email'
          required
          value={toEmail}
          onChange={(event) => setToEmail(event.target.value)}
        />
      </div>
      {variables.length > 0 && (
        <div className='grid gap-4 sm:grid-cols-2'>
          {variables.map((name) => (
            <div key={name} className='space-y-1.5'>
              <Label htmlFor={`mail-test-param-${name}`} className='font-mono'>
                {`{{${name}}}`}
              </Label>
              <Input
                id={`mail-test-param-${name}`}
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
          {t('mail.templates.sendTest')}
        </Button>
      </DialogFooter>
    </form>
  )
}
