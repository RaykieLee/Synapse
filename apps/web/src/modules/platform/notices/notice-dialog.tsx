import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createNotice, updateNotice } from '@/modules/platform/api/notices'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { NoticePublic } from '@/api/generated'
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
import { Textarea } from '@/components/ui/textarea'
import { getNoticesErrorMessage, noticesQueryKey } from './notice-helpers'

export type NoticeFormState = {
  open: boolean
  mode: 'create' | 'edit'
  notice?: NoticePublic | null
}

export const closedNoticeForm: NoticeFormState = { open: false, mode: 'create' }

export function NoticeDialog({
  form,
  onOpenChange,
}: {
  form: NoticeFormState
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={form.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {form.mode === 'create'
              ? t('notices.createTitle')
              : t('notices.editTitle')}
          </DialogTitle>
        </DialogHeader>
        {form.open && (
          <NoticeFormBody
            key={`${form.mode}-${form.notice?.id ?? 'new'}`}
            form={form}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function NoticeFormBody({
  form,
  onClose,
}: {
  form: NoticeFormState
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const existing = form.mode === 'edit' ? form.notice : null

  const [title, setTitle] = useState(existing?.title ?? '')
  const [content, setContent] = useState(existing?.content ?? '')
  const [type, setType] = useState(existing?.type ?? 'notice')
  const [priority, setPriority] = useState(String(existing?.priority ?? 0))
  const [formError, setFormError] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!title.trim()) return Promise.reject(new Error('TITLE_REQUIRED'))
      if (!content.trim()) return Promise.reject(new Error('CONTENT_REQUIRED'))
      const payload = {
        title: title.trim(),
        content,
        type: type.trim() || 'notice',
        priority: Number(priority) || 0,
      }
      return existing
        ? updateNotice(existing.id, payload)
        : createNotice(payload)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: noticesQueryKey(actorId, tenantId, {}),
      })
      toast.success(
        existing
          ? t('notices.updated', { name: saved.title })
          : t('notices.created', { name: saved.title })
      )
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'TITLE_REQUIRED') {
        setFormError(t('notices.error.titleRequired'))
        return
      }
      if (error instanceof Error && error.message === 'CONTENT_REQUIRED') {
        setFormError(t('notices.error.contentRequired'))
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
      <div className='space-y-1.5'>
        <Label htmlFor='notice-title'>{t('notices.form.title')} *</Label>
        <Input
          id='notice-title'
          required
          maxLength={200}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>
      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='notice-type'>{t('notices.form.type')}</Label>
          <Input
            id='notice-type'
            maxLength={50}
            value={type}
            onChange={(event) => setType(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='notice-priority'>{t('notices.form.priority')}</Label>
          <Input
            id='notice-priority'
            type='number'
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
          />
          <p className='text-xs text-muted-foreground'>
            {t('notices.form.priorityHint')}
          </p>
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='notice-content'>{t('notices.form.content')} *</Label>
        <Textarea
          id='notice-content'
          required
          rows={8}
          maxLength={10_000}
          value={content}
          onChange={(event) => setContent(event.target.value)}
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
