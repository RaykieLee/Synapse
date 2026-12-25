import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createStorageChannel,
  updateStorageChannel,
} from '@/modules/platform/api/files'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { FileStorageChannelPublic } from '@/api/generated'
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
  buildStorageChannelPayload,
  getFileErrorMessage,
  storageChannelToDraft,
  storageChannelsQueryKey,
} from './file-helpers'

export type ChannelFormState = {
  open: boolean
  mode: 'create' | 'edit'
  channel?: FileStorageChannelPublic | null
}

export const closedChannelForm: ChannelFormState = {
  open: false,
  mode: 'create',
}

export function FileChannelDialog({
  form,
  onOpenChange,
}: {
  form: ChannelFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('files.channels.createTitle')
              : t('files.channels.editTitle', {
                  name: form.channel?.name ?? '',
                })}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <ChannelFormBody
            key={`${form.mode}-${form.channel?.id ?? 'new'}`}
            form={form}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ChannelFormBody({
  form,
  onClose,
}: {
  form: ChannelFormState
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.channel : null
  const initial = existing
    ? storageChannelToDraft(existing)
    : storageChannelToDraft({
        name: '',
        code: '',
        provider: 'local',
        addressing_style: 'auto',
        auto_create_bucket: false,
        is_default: false,
        is_active: true,
      })

  const [draft, setDraft] = useState(initial)
  const [formError, setFormError] = useState<string | null>(null)
  const isS3 = draft.provider === 's3'

  function update<K extends keyof typeof initial>(
    key: K,
    value: (typeof initial)[K]
  ) {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!draft.name.trim()) return Promise.reject(new Error('NAME_REQUIRED'))
      if (!draft.code.trim()) return Promise.reject(new Error('CODE_REQUIRED'))
      const payload = buildStorageChannelPayload(draft) as {
        name: string
        code: string
        provider: string
        endpoint_url: string | null
        region: string | null
        bucket: string | null
        access_key_id: string | null
        secret_access_key?: string
        object_prefix: string | null
        addressing_style: string
        auto_create_bucket: boolean
        is_default: boolean
        is_active: boolean
        remark: string | null
      }
      return existing
        ? updateStorageChannel(existing.id, payload)
        : createStorageChannel(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: storageChannelsQueryKey(actorId, tenantId),
      })
      toast.success(
        existing
          ? t('files.channels.updated', { name: saved.name })
          : t('files.channels.created', { name: saved.name })
      )
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'NAME_REQUIRED') {
        setFormError(t('files.error.nameRequired'))
        return
      }
      if (error instanceof Error && error.message === 'CODE_REQUIRED') {
        setFormError(t('files.error.codeRequired'))
        return
      }
      setFormError(getFileErrorMessage(error, t))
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
          <Label htmlFor='channel-name'>
            {t('files.channels.form.name')} *
          </Label>
          <Input
            id='channel-name'
            required
            maxLength={100}
            value={draft.name}
            onChange={(event) => update('name', event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='channel-code'>
            {t('files.channels.form.code')} *
          </Label>
          <Input
            id='channel-code'
            required
            maxLength={100}
            className='font-mono'
            placeholder={t('files.channels.form.codePlaceholder')}
            value={draft.code}
            onChange={(event) => update('code', event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='channel-provider'>
            {t('files.channels.form.provider')}
          </Label>
          <Select
            value={draft.provider}
            onValueChange={(value) => update('provider', value)}
          >
            <SelectTrigger id='channel-provider' className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='local'>
                {t('files.channels.form.provider.local')}
              </SelectItem>
              <SelectItem value='s3'>
                {t('files.channels.form.provider.s3')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='channel-addressing'>
            {t('files.channels.form.addressingStyle')}
          </Label>
          <Select
            value={draft.addressing_style}
            onValueChange={(value) => update('addressing_style', value)}
            disabled={!isS3}
          >
            <SelectTrigger id='channel-addressing' className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='auto'>auto</SelectItem>
              <SelectItem value='path'>path</SelectItem>
              <SelectItem value='virtual'>virtual</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      {isS3 && (
        <>
          <p className='text-xs text-muted-foreground'>
            {t('files.channels.form.s3FieldsHint')}
          </p>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='channel-endpoint'>
                {t('files.channels.form.endpoint')}
              </Label>
              <Input
                id='channel-endpoint'
                value={draft.endpoint_url}
                onChange={(event) => update('endpoint_url', event.target.value)}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='channel-region'>
                {t('files.channels.form.region')}
              </Label>
              <Input
                id='channel-region'
                value={draft.region}
                onChange={(event) => update('region', event.target.value)}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='channel-bucket'>
                {t('files.channels.form.bucket')}
              </Label>
              <Input
                id='channel-bucket'
                value={draft.bucket}
                onChange={(event) => update('bucket', event.target.value)}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='channel-prefix'>
                {t('files.channels.form.objectPrefix')}
              </Label>
              <Input
                id='channel-prefix'
                value={draft.object_prefix}
                onChange={(event) =>
                  update('object_prefix', event.target.value)
                }
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='channel-access-key'>
                {t('files.channels.form.accessKey')}
              </Label>
              <Input
                id='channel-access-key'
                className='font-mono'
                value={draft.access_key_id}
                onChange={(event) =>
                  update('access_key_id', event.target.value)
                }
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='channel-secret-key'>
                {t('files.channels.form.secretKey')}
              </Label>
              <Input
                id='channel-secret-key'
                type='password'
                autoComplete='new-password'
                className='font-mono'
                placeholder={t('files.channels.form.secretKeyPlaceholder')}
                value={draft.secret_access_key}
                onChange={(event) =>
                  update('secret_access_key', event.target.value)
                }
              />
            </div>
          </div>
          <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
            <Label
              htmlFor='channel-auto-bucket'
              className='text-sm font-normal'
            >
              {t('files.channels.form.autoCreateBucket')}
            </Label>
            <Switch
              id='channel-auto-bucket'
              checked={draft.auto_create_bucket}
              onCheckedChange={(value) => update('auto_create_bucket', value)}
            />
          </div>
        </>
      )}
      <div className='space-y-1.5'>
        <Label htmlFor='channel-remark'>
          {t('files.channels.form.remark')}
        </Label>
        <Textarea
          id='channel-remark'
          rows={2}
          maxLength={255}
          value={draft.remark}
          onChange={(event) => update('remark', event.target.value)}
        />
      </div>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='channel-default' className='text-sm font-normal'>
            {t('files.channels.form.isDefault')}
          </Label>
          <Switch
            id='channel-default'
            checked={draft.is_default}
            onCheckedChange={(value) => update('is_default', value)}
          />
        </div>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='channel-active' className='text-sm font-normal'>
            {t('files.channels.form.isActive')}
          </Label>
          <Switch
            id='channel-active'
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
