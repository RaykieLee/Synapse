import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createSiteMessageTemplate,
  sendTestSiteMessage,
  updateSiteMessageTemplate,
} from '@/modules/platform/api/notices'
import { listUsers } from '@/modules/platform/api/users'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { SiteMessageTemplatePublic } from '@/api/generated'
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
  extractTemplateVariables,
  getNoticesErrorMessage,
  siteMessageTemplatesQueryKey,
} from './notice-helpers'

export type TemplateFormState = {
  open: boolean
  mode: 'create' | 'edit'
  template?: SiteMessageTemplatePublic | null
}

export const closedTemplateForm: TemplateFormState = {
  open: false,
  mode: 'create',
}

export function SiteMessageTemplateDialog({
  form,
  onOpenChange,
}: {
  form: TemplateFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('notices.templates.createTitle')
              : t('notices.templates.editTitle')}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <TemplateFormBody
            key={`${form.mode}-${form.template?.id ?? 'new'}`}
            form={form}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function TemplateFormBody({
  form,
  onClose,
}: {
  form: TemplateFormState
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.template : null

  const [name, setName] = useState(existing?.name ?? '')
  const [code, setCode] = useState(existing?.code ?? '')
  const [senderName, setSenderName] = useState(
    existing?.sender_name ?? '系统通知'
  )
  const [type, setType] = useState(existing?.type ?? 'notification')
  const [content, setContent] = useState(existing?.content ?? '')
  const [remark, setRemark] = useState(existing?.remark ?? '')
  const [isActive, setIsActive] = useState(existing?.is_active !== false)
  const [formError, setFormError] = useState<string | null>(null)
  const variables = extractTemplateVariables(content)

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!name.trim()) return Promise.reject(new Error('NAME_REQUIRED'))
      if (!code.trim()) return Promise.reject(new Error('CODE_REQUIRED'))
      if (!content.trim()) return Promise.reject(new Error('CONTENT_REQUIRED'))
      const payload = {
        name: name.trim(),
        code: code.trim(),
        sender_name: senderName.trim() || '系统通知',
        type: type.trim() || 'notification',
        content,
        remark: remark.trim() || null,
        is_active: isActive,
      }
      return existing
        ? updateSiteMessageTemplate(existing.id, payload)
        : createSiteMessageTemplate(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: siteMessageTemplatesQueryKey(actorId, tenantId),
      })
      toast.success(
        existing
          ? t('notices.templates.updated', { name: saved.name })
          : t('notices.templates.created', { name: saved.name })
      )
      onClose()
    },
    onError: (error) => {
      if (
        error instanceof Error &&
        /^(NAME|CODE|CONTENT)_REQUIRED$/.test(error.message)
      ) {
        const errorCode = error.message
          .toLowerCase()
          .replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
        setFormError(t(`notices.error.${errorCode}`))
        return
      }
      setFormError(getNoticesErrorMessage(error, t))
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
          <Label htmlFor='template-name'>
            {t('notices.templates.form.name')} *
          </Label>
          <Input
            id='template-name'
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='template-code'>
            {t('notices.templates.form.code')} *
          </Label>
          <Input
            id='template-code'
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
          <Label htmlFor='template-sender'>
            {t('notices.templates.form.sender')}
          </Label>
          <Input
            id='template-sender'
            maxLength={100}
            value={senderName}
            onChange={(event) => setSenderName(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='template-type'>
            {t('notices.templates.form.type')}
          </Label>
          <Input
            id='template-type'
            maxLength={50}
            value={type}
            onChange={(event) => setType(event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='template-content'>
          {t('notices.templates.form.content')} *
        </Label>
        <Textarea
          id='template-content'
          required
          rows={8}
          maxLength={10_000}
          value={content}
          onChange={(event) => setContent(event.target.value)}
        />
        <p className='text-xs text-muted-foreground'>
          {t('notices.templates.form.contentHint')}
        </p>
        {variables.length > 0 && (
          <p className='font-mono text-xs text-muted-foreground'>
            {variables.join(', ')}
          </p>
        )}
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='template-remark'>
          {t('notices.templates.form.remark')}
        </Label>
        <Textarea
          id='template-remark'
          rows={2}
          maxLength={255}
          value={remark}
          onChange={(event) => setRemark(event.target.value)}
        />
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <Label htmlFor='template-active' className='text-sm font-normal'>
          {t('notices.templates.form.isActive')}
        </Label>
        <Switch
          id='template-active'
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

export function SendTestMessageDialog({
  template,
  onClose,
}: {
  template: SiteMessageTemplatePublic | null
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
            {t('notices.templates.sendTestTitle', {
              name: template?.name ?? '',
            })}
          </DialogTitle>
          <DialogDescription>
            {t('notices.templates.sendTestDesc')}
          </DialogDescription>
        </DialogHeader>
        {template && (
          <SendTestMessageBody
            key={template.id}
            template={template}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SendTestMessageBody({
  template,
  onClose,
}: {
  template: SiteMessageTemplatePublic
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const variables = extractTemplateVariables(template.content)
  const [userId, setUserId] = useState('')
  const [params, setParams] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  const usersQuery = useQuery({
    queryKey: [
      'synapse',
      actorId ?? 'anonymous',
      tenantId ?? 'global',
      'recipient-users',
    ],
    queryFn: () => listUsers({ page: 1, page_size: 100, is_active: true }),
  })

  const sendMutation = useMutation({
    mutationFn: () => {
      if (!userId) throw new Error('NO_USER')
      const missing = variables.filter((name) => !(name in params))
      if (missing.length > 0) throw new Error('MISSING_PARAMS')
      return sendTestSiteMessage(template.id, {
        user_id: userId,
        template_params: params,
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: siteMessageTemplatesQueryKey(actorId, tenantId),
      })
      toast.success(t('notices.templates.sent'))
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'NO_USER') {
        setFormError(t('notices.error.generic'))
        return
      }
      if (error instanceof Error && error.message === 'MISSING_PARAMS') {
        setFormError(t('notices.error.templateParams'))
        return
      }
      setFormError(getNoticesErrorMessage(error, t))
    },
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
        <Label htmlFor='test-recipient'>
          {t('notices.siteMessages.colRecipient')} *
        </Label>
        <Select value={userId} onValueChange={setUserId}>
          <SelectTrigger id='test-recipient'>
            <SelectValue placeholder='—' />
          </SelectTrigger>
          <SelectContent className='max-h-64'>
            {(usersQuery.data?.items ?? []).map((user) => (
              <SelectItem key={user.id} value={user.id}>
                {user.full_name || user.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {variables.length > 0 && (
        <div className='grid gap-4 sm:grid-cols-2'>
          {variables.map((name) => (
            <div key={name} className='space-y-1.5'>
              <Label htmlFor={`test-param-${name}`} className='font-mono'>
                {`{{${name}}}`}
              </Label>
              <Input
                id={`test-param-${name}`}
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
          {t('notices.templates.sendTest')}
        </Button>
      </DialogFooter>
    </form>
  )
}
