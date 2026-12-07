import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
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
import type { ItemPublic } from '../api/generated'
import { createWorkspaceItem, updateWorkspaceItem } from '../api/items'
import { getItemsErrorMessage, validateItemDraft } from './item-helpers'

export type ItemFormState = {
  open: boolean
  mode: 'create' | 'edit'
  item?: ItemPublic | null
}

export const closedItemForm: ItemFormState = { open: false, mode: 'create' }

export function ItemDialog({
  form,
  workspaceId,
  onOpenChange,
}: {
  form: ItemFormState
  workspaceId: string
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('items.createTitle')
              : t('items.editTitle')}
          </DialogTitle>
          <DialogDescription>{t('items.desc')}</DialogDescription>
        </DialogHeader>
        {form.open && (
          <ItemFormBody
            key={`${form.mode}-${form.item?.id ?? 'new'}`}
            form={form}
            workspaceId={workspaceId}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ItemFormBody({
  form,
  workspaceId,
  onClose,
}: {
  form: ItemFormState
  workspaceId: string
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.item : null
  const [title, setTitle] = useState(existing?.title ?? '')
  const [description, setDescription] = useState(existing?.description ?? '')
  const [formError, setFormError] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: () => {
      const validationError = validateItemDraft({ title })
      if (validationError) throw new Error(validationError)
      const body = {
        title: title.trim(),
        description: description.trim() || null,
      }
      return existing
        ? updateWorkspaceItem({ workspaceId, itemId: existing.id, body })
        : createWorkspaceItem({ workspaceId, body })
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, tenantId, workspaceId, 'items'),
      })
      toast.success(
        existing
          ? t('items.updated', { name: saved.title })
          : t('items.created', { name: saved.title })
      )
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'TITLE_REQUIRED') {
        setFormError(t('items.error.titleRequired'))
        return
      }
      setFormError(getItemsErrorMessage(error, t))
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
      <div className='space-y-1.5'>
        <Label htmlFor='item-title'>{t('items.form.title')} *</Label>
        <Input
          id='item-title'
          required
          maxLength={255}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='item-description'>{t('items.form.description')}</Label>
        <Input
          id='item-description'
          maxLength={255}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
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
