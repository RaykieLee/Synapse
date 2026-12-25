import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { uploadFile } from '@/modules/platform/api/files'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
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
import { Switch } from '@/components/ui/switch'
import {
  filesQueryKey,
  getFileErrorMessage,
  parseAllowedExtensions,
} from './file-helpers'

export function FileUploadDialog({
  open,
  onOpenChange,
  config,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  config: {
    max_size_mb: number
    allowed_extensions: string
    default_public: boolean
  } | null
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>{t('files.upload.title')}</DialogTitle>
          <DialogDescription>
            {config
              ? t('files.upload.desc', {
                  max: config.max_size_mb,
                  extensions: config.allowed_extensions || '—',
                })
              : null}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <UploadFormBody config={config} onClose={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function UploadFormBody({
  config,
  onClose,
}: {
  config: {
    max_size_mb: number
    allowed_extensions: string
    default_public: boolean
  } | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const [file, setFile] = useState<File | null>(null)
  const [isPublic, setIsPublic] = useState(config?.default_public ?? false)
  const [formError, setFormError] = useState<string | null>(null)

  const uploadMutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error('NO_FILE')
      return uploadFile(file, isPublic)
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: filesQueryKey(actorId, tenantId, {}),
      })
      toast.success(t('files.upload.success', { name: saved.original_name }))
      onClose()
    },
    onError: (error) => {
      if (error instanceof Error && error.message === 'NO_FILE') {
        setFormError(t('files.upload.noFile'))
        return
      }
      setFormError(getFileErrorMessage(error, t))
    },
  })

  const allowedExtensions = parseAllowedExtensions(config?.allowed_extensions)

  function validateAndSetFile(next: File | null) {
    setFormError(null)
    if (next && allowedExtensions.length > 0) {
      const extension = next.name.split('.').pop()?.toLowerCase() ?? ''
      if (extension && !allowedExtensions.includes(extension)) {
        setFormError(t('files.error.extensionNotAllowed'))
        return
      }
    }
    if (next && config && next.size > config.max_size_mb * 1024 * 1024) {
      setFormError(t('files.error.fileTooLarge'))
      return
    }
    setFile(next)
  }

  return (
    <form
      className='min-w-0 space-y-4'
      onSubmit={(event) => {
        event.preventDefault()
        setFormError(null)
        uploadMutation.mutate()
      }}
    >
      {formError && <ErrorBox message={formError} />}
      <div className='space-y-1.5'>
        <Label htmlFor='file-input'>{t('files.upload.selectFile')}</Label>
        <Input
          id='file-input'
          type='file'
          onChange={(event) =>
            validateAndSetFile(event.target.files?.[0] ?? null)
          }
        />
        {file && (
          <p className='text-xs text-muted-foreground'>
            {file.name} · {(file.size / 1024).toFixed(1)} KB
          </p>
        )}
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <div className='min-w-0 space-y-0.5'>
          <Label htmlFor='file-public' className='text-sm font-normal'>
            {t('files.upload.isPublic')}
          </Label>
          <p className='text-xs text-muted-foreground'>
            {t('files.upload.isPublicHint')}
          </p>
        </div>
        <Switch
          id='file-public'
          checked={isPublic}
          onCheckedChange={setIsPublic}
        />
      </div>
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type='submit' disabled={uploadMutation.isPending || !file}>
          {uploadMutation.isPending ? (
            <Loader2
              className='me-1.5 size-4 animate-spin'
              aria-hidden='true'
            />
          ) : (
            <Upload className='me-1.5 size-4' aria-hidden='true' />
          )}
          {t('files.upload.title')}
        </Button>
      </DialogFooter>
    </form>
  )
}
