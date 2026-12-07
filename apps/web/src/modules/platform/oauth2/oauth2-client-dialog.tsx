import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createOAuth2Client,
  updateOAuth2Client,
} from '@/modules/platform/api/oauth2'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import type { OAuth2ClientPublic } from '@/api/generated'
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
  buildOAuth2ClientPayload,
  getOAuth2ErrorMessage,
  oauth2ClientToDraft,
  oauth2ClientsQueryKey,
  validateOAuth2ClientDraft,
} from './oauth2-helpers'

export type OAuth2ClientFormState = {
  open: boolean
  mode: 'create' | 'edit'
  client?: OAuth2ClientPublic | null
}

export const closedOAuth2ClientForm: OAuth2ClientFormState = {
  open: false,
  mode: 'create',
}

export function OAuth2ClientDialog({
  form,
  onOpenChange,
}: {
  form: OAuth2ClientFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('oauth2.clients.createTitle')
              : t('oauth2.clients.editTitle', {
                  name: form.client?.name ?? '',
                })}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <OAuth2ClientFormBody
            key={`${form.mode}-${form.client?.id ?? 'new'}`}
            form={form}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function OAuth2ClientFormBody({
  form,
  onClose,
}: {
  form: OAuth2ClientFormState
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.client : null
  const initial = existing
    ? oauth2ClientToDraft(existing)
    : oauth2ClientToDraft({
        client_id: '',
        name: '',
      })
  const [draft, setDraft] = useState(initial)
  const [currentPassword, setCurrentPassword] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const isRotatingSecret = Boolean(existing && draft.client_secret.trim())

  function update<K extends keyof typeof initial>(
    key: K,
    value: (typeof initial)[K]
  ) {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      const validationError = validateOAuth2ClientDraft(draft)
      if (validationError) throw new Error(validationError)
      if (isRotatingSecret && !currentPassword.trim()) {
        throw new Error('PASSWORD_INVALID')
      }
      const payload = buildOAuth2ClientPayload(draft) as {
        client_id: string
        name: string
        logo: string | null
        description: string | null
        access_token_validity_seconds: number
        refresh_token_validity_seconds: number
        authorized_grant_types: string
        scopes: string | null
        auto_approve_scopes: string | null
        redirect_uris: string
        authorities: string | null
        resource_ids: string | null
        additional_information: string | null
        is_active: boolean
        current_password?: string
      }
      if (isRotatingSecret) {
        payload.current_password = currentPassword.trim()
      }
      return existing
        ? updateOAuth2Client(existing.id, payload)
        : createOAuth2Client(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: oauth2ClientsQueryKey(actorId, tenantId),
      })
      toast.success(
        existing
          ? t('oauth2.clients.updated', { name: saved.name })
          : t('oauth2.clients.created', { name: saved.name })
      )
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && /^[A-Z_]+$/.test(error.message)) {
        const errorCode = error.message
          .toLowerCase()
          .replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
        setFormError(t(`oauth2.error.${errorCode}`))
        return
      }
      setFormError(getOAuth2ErrorMessage(error, t))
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
          <Label htmlFor='oauth2-client-id'>
            {t('oauth2.clients.form.clientId')} *
          </Label>
          <Input
            id='oauth2-client-id'
            required
            maxLength={100}
            className='font-mono'
            value={draft.client_id}
            onChange={(event) => update('client_id', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-client-secret'>
            {t('oauth2.clients.form.clientSecret')}
          </Label>
          <Input
            id='oauth2-client-secret'
            type='password'
            autoComplete='new-password'
            className='font-mono'
            placeholder={t('oauth2.clients.form.clientSecretPlaceholder')}
            value={draft.client_secret}
            onChange={(event) => update('client_secret', event.target.value)}
          />
        </div>
      </div>
      {isRotatingSecret && (
        <div className='space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900 dark:bg-amber-950/40'>
          <div className='flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200'>
            <ShieldAlert className='mt-0.5 size-4 shrink-0' />
            <span>{t('identity.form.secretRotationHint')}</span>
          </div>
          <div className='space-y-1'>
            <Label htmlFor='oauth2-current-password'>
              {t('identity.form.currentPassword')} *
            </Label>
            <Input
              id='oauth2-current-password'
              type='password'
              autoComplete='current-password'
              required
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </div>
        </div>
      )}
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-client-name'>
            {t('oauth2.clients.form.name')} *
          </Label>
          <Input
            id='oauth2-client-name'
            required
            maxLength={100}
            value={draft.name}
            onChange={(event) => update('name', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-client-logo'>
            {t('oauth2.clients.form.logo')}
          </Label>
          <Input
            id='oauth2-client-logo'
            value={draft.logo}
            onChange={(event) => update('logo', event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='oauth2-client-desc'>
          {t('oauth2.clients.form.description')}
        </Label>
        <Textarea
          id='oauth2-client-desc'
          rows={2}
          maxLength={500}
          value={draft.description}
          onChange={(event) => update('description', event.target.value)}
        />
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-access-ttl'>
            {t('oauth2.clients.form.accessTokenTtl')}
          </Label>
          <Input
            id='oauth2-access-ttl'
            type='number'
            min={60}
            value={draft.access_token_validity_seconds}
            onChange={(event) =>
              update('access_token_validity_seconds', event.target.value)
            }
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-refresh-ttl'>
            {t('oauth2.clients.form.refreshTokenTtl')}
          </Label>
          <Input
            id='oauth2-refresh-ttl'
            type='number'
            min={60}
            value={draft.refresh_token_validity_seconds}
            onChange={(event) =>
              update('refresh_token_validity_seconds', event.target.value)
            }
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-grant-types'>
            {t('oauth2.clients.form.grantTypes')}
          </Label>
          <Input
            id='oauth2-grant-types'
            className='font-mono'
            value={draft.authorized_grant_types}
            onChange={(event) =>
              update('authorized_grant_types', event.target.value)
            }
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-scopes'>
            {t('oauth2.clients.form.scopes')}
          </Label>
          <Input
            id='oauth2-scopes'
            className='font-mono'
            value={draft.scopes}
            onChange={(event) => update('scopes', event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-auto-scopes'>
            {t('oauth2.clients.form.autoApproveScopes')}
          </Label>
          <Input
            id='oauth2-auto-scopes'
            className='font-mono'
            value={draft.auto_approve_scopes}
            onChange={(event) =>
              update('auto_approve_scopes', event.target.value)
            }
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='oauth2-resource-ids'>
            {t('oauth2.clients.form.resourceIds')}
          </Label>
          <Input
            id='oauth2-resource-ids'
            className='font-mono'
            value={draft.resource_ids}
            onChange={(event) => update('resource_ids', event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='oauth2-redirect-uris'>
          {t('oauth2.clients.form.redirectUris')} *
        </Label>
        <Textarea
          id='oauth2-redirect-uris'
          required
          rows={4}
          className='font-mono'
          value={draft.redirect_uris}
          onChange={(event) => update('redirect_uris', event.target.value)}
        />
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='oauth2-authorities'>
          {t('oauth2.clients.form.authorities')}
        </Label>
        <Input
          id='oauth2-authorities'
          className='font-mono'
          value={draft.authorities}
          onChange={(event) => update('authorities', event.target.value)}
        />
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='oauth2-additional'>
          {t('oauth2.clients.form.additionalInfo')}
        </Label>
        <Textarea
          id='oauth2-additional'
          rows={3}
          className='font-mono'
          maxLength={2000}
          value={draft.additional_information}
          onChange={(event) =>
            update('additional_information', event.target.value)
          }
        />
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <Label htmlFor='oauth2-client-active' className='text-sm font-normal'>
          {t('oauth2.clients.form.isActive')}
        </Label>
        <Switch
          id='oauth2-client-active'
          checked={draft.is_active}
          onCheckedChange={(value) => update('is_active', value)}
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
