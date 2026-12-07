import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { updateSetting } from '@/modules/platform/api/configuration'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { SystemSettingPublic } from '@/api/generated'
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
  SETTING_VALUE_TYPES,
  getConfigurationErrorMessage,
  isSensitiveSettingKey,
  settingToDraft,
  settingsQueryPrefix,
  validateSettingDraft,
} from './configuration-helpers'

export type SettingFormState = {
  open: boolean
  setting?: SystemSettingPublic | null
}

export const closedSettingForm: SettingFormState = { open: false }

export function SettingEditDialog({
  form,
  onOpenChange,
}: {
  form: SettingFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle className='break-all'>
            {t('configuration.settings.editTitle', {
              key: form.setting?.key ?? '',
            })}
          </DialogTitle>
        </DialogHeader>
        {form.open && form.setting && (
          <SettingFormBody
            key={form.setting.key}
            setting={form.setting}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SettingFormBody({
  setting,
  onClose,
}: {
  setting: SystemSettingPublic
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const initialDraft = settingToDraft(setting)
  const sensitive = isSensitiveSettingKey(setting.key)
  const locked = Boolean(setting.is_system)

  const [name, setName] = useState(initialDraft.name)
  const [value, setValue] = useState(sensitive ? '' : initialDraft.value)
  const [valueType, setValueType] = useState(initialDraft.value_type)
  const [group, setGroup] = useState(initialDraft.group)
  const [description, setDescription] = useState(initialDraft.description)
  const [isPublic, setIsPublic] = useState(initialDraft.is_public)
  const [formError, setFormError] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: () => {
      const effectiveValue =
        sensitive && !value.trim() ? (setting.value ?? '') : value
      const validationError = validateSettingDraft({
        name,
        value: effectiveValue,
        value_type: valueType,
        group,
        description,
        is_public: isPublic,
      })
      if (validationError) throw new Error(validationError)
      return updateSetting(setting.key, {
        name: name.trim(),
        value: effectiveValue,
        value_type: valueType,
        group: group.trim() || null,
        description: description.trim() || null,
        is_public: isPublic,
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: settingsQueryPrefix(actorId, tenantId),
      })
      toast.success(t('configuration.settings.updated', { key: setting.key }))
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && /^(NAME|VALUE)_/.test(error.message)) {
        const errorCode = error.message
          .toLowerCase()
          .replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
        setFormError(t(`configuration.error.${errorCode}`))
        return
      }
      setFormError(getConfigurationErrorMessage(error, t))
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
      {locked && (
        <p className='rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200'>
          {t('configuration.settings.systemLockHint')}
        </p>
      )}
      {sensitive && (
        <p className='rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200'>
          {t('configuration.settings.sensitiveHint')}
        </p>
      )}
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='setting-key'>
            {t('configuration.settings.colKey')}
          </Label>
          <Input
            id='setting-key'
            readOnly
            className='font-mono'
            value={setting.key}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='setting-name'>
            {t('configuration.settings.form.name')} *
          </Label>
          <Input
            id='setting-name'
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='setting-value-type'>
            {t('configuration.settings.form.valueType')}
          </Label>
          <Select
            value={valueType}
            onValueChange={setValueType}
            disabled={locked}
          >
            <SelectTrigger id='setting-value-type' className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SETTING_VALUE_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {t(`configuration.settings.valueType.${type}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='setting-group'>
            {t('configuration.settings.form.group')}
          </Label>
          <Input
            id='setting-group'
            readOnly={locked}
            value={group}
            onChange={(event) => setGroup(event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='setting-value'>
          {t('configuration.settings.form.value')} *
        </Label>
        <Textarea
          id='setting-value'
          rows={3}
          className='font-mono'
          placeholder={
            sensitive ? t('configuration.settings.sensitiveHint') : undefined
          }
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='setting-description'>
          {t('configuration.settings.form.description')}
        </Label>
        <Textarea
          id='setting-description'
          rows={2}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <div className='min-w-0 space-y-0.5'>
          <Label htmlFor='setting-public' className='text-sm font-normal'>
            {t('configuration.settings.form.isPublic')}
          </Label>
          <p className='text-xs text-muted-foreground'>
            {t('configuration.settings.form.isPublicHint')}
          </p>
        </div>
        <Switch
          id='setting-public'
          checked={isPublic}
          onCheckedChange={setIsPublic}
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
