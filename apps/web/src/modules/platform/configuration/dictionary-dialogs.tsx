import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  createDictionaryItem,
  createDictionaryType,
  updateDictionaryItem,
  updateDictionaryType,
} from '@/modules/platform/api/configuration'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type {
  DictionaryItemPublic,
  DictionaryTypePublic,
} from '@/api/generated'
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
  dictionariesQueryKey,
  dictionaryItemsQueryKey,
  getConfigurationErrorMessage,
} from './configuration-helpers'

export type DictionaryTypeFormState = {
  open: boolean
  mode: 'create' | 'edit'
  type?: DictionaryTypePublic | null
}

export type DictionaryItemFormState = {
  open: boolean
  mode: 'create' | 'edit'
  item?: DictionaryItemPublic | null
  typeId: string
}

export const closedTypeForm: DictionaryTypeFormState = {
  open: false,
  mode: 'create',
}

export const closedItemForm: DictionaryItemFormState = {
  open: false,
  mode: 'create',
  typeId: '',
}

export function DictionaryTypeDialog({
  form,
  onOpenChange,
}: {
  form: DictionaryTypeFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-lg'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('configuration.dictionaries.createTypeTitle')
              : t('configuration.dictionaries.editTypeTitle')}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <DictionaryTypeFormBody
            key={`${form.mode}-${form.type?.id ?? 'new'}`}
            form={form}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function DictionaryTypeFormBody({
  form,
  onClose,
}: {
  form: DictionaryTypeFormState
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.type : null

  const [code, setCode] = useState(existing?.code ?? '')
  const [name, setName] = useState(existing?.name ?? '')
  const [description, setDescription] = useState(existing?.description ?? '')
  const [isActive, setIsActive] = useState(existing?.is_active !== false)
  const [formError, setFormError] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: () =>
      form.mode === 'create'
        ? createDictionaryType({
            code: code.trim(),
            name: name.trim(),
            description: description.trim() || null,
            is_active: isActive,
          })
        : updateDictionaryType(existing!.id, {
            code: code.trim(),
            name: name.trim(),
            description: description.trim() || null,
            is_active: isActive,
          }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: dictionariesQueryKey(actorId, tenantId),
      })
      toast.success(
        form.mode === 'create'
          ? t('configuration.dictionaries.typeCreated', { name: saved.name })
          : t('configuration.dictionaries.typeUpdated', { name: saved.name })
      )
      onClose()
    },
    onError: (error) => setFormError(getConfigurationErrorMessage(error, t)),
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
          <Label htmlFor='dict-type-code'>
            {t('configuration.dictionaries.form.typeCode')} *
          </Label>
          <Input
            id='dict-type-code'
            required
            maxLength={100}
            className='font-mono'
            placeholder={t(
              'configuration.dictionaries.form.typeCodePlaceholder'
            )}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='dict-type-name'>
            {t('configuration.dictionaries.form.typeName')} *
          </Label>
          <Input
            id='dict-type-name'
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='dict-type-desc'>
          {t('configuration.dictionaries.form.typeDesc')}
        </Label>
        <Textarea
          id='dict-type-desc'
          rows={2}
          maxLength={255}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
        <Label htmlFor='dict-type-active' className='text-sm font-normal'>
          {t('configuration.dictionaries.form.isActive')}
        </Label>
        <Switch
          id='dict-type-active'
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

export function DictionaryItemDialog({
  form,
  types,
  onOpenChange,
}: {
  form: DictionaryItemFormState
  types: DictionaryTypePublic[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('configuration.dictionaries.createItemTitle')
              : t('configuration.dictionaries.editItemTitle')}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <DictionaryItemFormBody
            key={`${form.mode}-${form.item?.id ?? 'new'}-${form.typeId}`}
            form={form}
            types={types}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function DictionaryItemFormBody({
  form,
  types,
  onClose,
}: {
  form: DictionaryItemFormState
  types: DictionaryTypePublic[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.item : null

  const [typeId, setTypeId] = useState(existing?.type_id ?? form.typeId)
  const [label, setLabel] = useState(existing?.label ?? '')
  const [value, setValue] = useState(existing?.value ?? '')
  const [color, setColor] = useState(existing?.color ?? '')
  const [sort, setSort] = useState(String(existing?.sort ?? 0))
  const [isActive, setIsActive] = useState(existing?.is_active !== false)
  const [extraData, setExtraData] = useState(existing?.extra_data ?? '')
  const [formError, setFormError] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        type_id: typeId,
        label: label.trim(),
        value: value.trim(),
        color: color.trim() || null,
        sort: Number(sort) || 0,
        is_active: isActive,
        extra_data: extraData.trim() || null,
      }
      return form.mode === 'create'
        ? createDictionaryItem(payload)
        : updateDictionaryItem(existing!.id, payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: dictionaryItemsQueryKey(actorId, tenantId, saved.type_id),
      })
      if (existing && existing.type_id !== saved.type_id) {
        await queryClient.invalidateQueries({
          queryKey: dictionaryItemsQueryKey(
            actorId,
            tenantId,
            existing.type_id
          ),
        })
      }
      toast.success(
        form.mode === 'create'
          ? t('configuration.dictionaries.itemCreated', { name: saved.label })
          : t('configuration.dictionaries.itemUpdated', { name: saved.label })
      )
      onClose()
    },
    onError: (error) => setFormError(getConfigurationErrorMessage(error, t)),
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
          <Label htmlFor='dict-item-label'>
            {t('configuration.dictionaries.form.itemLabel')} *
          </Label>
          <Input
            id='dict-item-label'
            required
            maxLength={100}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='dict-item-value'>
            {t('configuration.dictionaries.form.itemValue')} *
          </Label>
          <Input
            id='dict-item-value'
            required
            maxLength={100}
            className='font-mono'
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='dict-item-type'>
            {t('configuration.dictionaries.form.parentType')} *
          </Label>
          <Select value={typeId} onValueChange={setTypeId}>
            <SelectTrigger id='dict-item-type'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className='max-h-64'>
              {types.map((type) => (
                <SelectItem key={type.id} value={type.id}>
                  {type.name} ({type.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='dict-item-color'>
            {t('configuration.dictionaries.form.itemColor')}
          </Label>
          <Input
            id='dict-item-color'
            maxLength={50}
            placeholder={t(
              'configuration.dictionaries.form.itemColorPlaceholder'
            )}
            value={color}
            onChange={(event) => setColor(event.target.value)}
          />
        </div>
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='dict-item-sort'>
            {t('configuration.dictionaries.form.sort')}
          </Label>
          <Input
            id='dict-item-sort'
            type='number'
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          />
        </div>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='dict-item-active' className='text-sm font-normal'>
            {t('configuration.dictionaries.form.isActive')}
          </Label>
          <Switch
            id='dict-item-active'
            checked={isActive}
            onCheckedChange={setIsActive}
          />
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='dict-item-extra'>
          {t('configuration.dictionaries.form.itemExtra')}
        </Label>
        <Textarea
          id='dict-item-extra'
          rows={2}
          maxLength={1000}
          className='font-mono'
          value={extraData}
          onChange={(event) => setExtraData(event.target.value)}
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
