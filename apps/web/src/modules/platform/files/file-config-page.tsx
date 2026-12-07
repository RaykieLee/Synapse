import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getStorageConfig,
  getUploadConfig,
  updateUploadConfig,
} from '@/modules/platform/api/files'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  ErrorBox,
  PageHeader,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  filesQueryKey,
  getFileErrorMessage,
  validateUploadConfig,
} from './file-helpers'

export function FileConfigPage() {
  const { t } = useI18n()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:file:config:list')
  const canUpdate = useHasPermission('system:file:config:update')

  const configQuery = useQuery({
    queryKey: [...filesQueryKey(actorId, tenantId, {}), 'upload-config'],
    queryFn: getUploadConfig,
    enabled: canList,
  })

  const storageQuery = useQuery({
    queryKey: [...filesQueryKey(actorId, tenantId, {}), 'storage-config'],
    queryFn: getStorageConfig,
    enabled: canList,
  })

  return (
    <PermissionGuard permission='system:file:config:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('files.config.title')}
          description={t('files.config.desc')}
          showScopeBadge={false}
        />
        {!canUpdate && (
          <p className='text-xs text-muted-foreground'>
            {t('files.config.readOnlyHint')}
          </p>
        )}
        {configQuery.isError && (
          <ErrorBox message={getFileErrorMessage(configQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='mb-5 flex flex-wrap items-center gap-2 border-b pb-4'>
            <span className='text-sm font-medium'>
              {t('files.config.currentChannel')}
            </span>
            <Badge variant='secondary' className='font-normal'>
              {storageQuery.data?.channel_name ?? t('files.config.noChannel')}
            </Badge>
            {storageQuery.data?.provider && (
              <Badge variant='outline' className='font-normal uppercase'>
                {storageQuery.data.provider}
              </Badge>
            )}
          </div>
          {configQuery.isLoading ? (
            <div className='flex items-center gap-2 p-3 text-sm text-muted-foreground'>
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
              {t('common.loading')}
            </div>
          ) : configQuery.data ? (
            <UploadConfigForm
              initial={configQuery.data}
              readOnly={!canUpdate}
            />
          ) : null}
        </section>
      </div>
    </PermissionGuard>
  )
}

function UploadConfigForm({
  initial,
  readOnly,
}: {
  initial: {
    max_size_mb: number
    allowed_extensions: string
    default_public: boolean
    presigned_url_expire_seconds: number
  }
  readOnly: boolean
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const [maxSizeMb, setMaxSizeMb] = useState(String(initial.max_size_mb))
  const [allowedExtensions, setAllowedExtensions] = useState(
    initial.allowed_extensions
  )
  const [defaultPublic, setDefaultPublic] = useState(initial.default_public)
  const [expireSeconds, setExpireSeconds] = useState(
    String(initial.presigned_url_expire_seconds)
  )
  const [formError, setFormError] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: () => {
      const draft = {
        max_size_mb: Number(maxSizeMb),
        presigned_url_expire_seconds: Number(expireSeconds),
        allowed_extensions: allowedExtensions.trim(),
      }
      const validationError = validateUploadConfig(draft)
      if (validationError) throw new Error(validationError)
      return updateUploadConfig({
        ...draft,
        default_public: defaultPublic,
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: filesQueryKey(actorId, tenantId, {}),
      })
      toast.success(t('files.config.saved'))
      setFormError(null)
    },
    onError: (error) => {
      if (
        error instanceof Error &&
        /^(MAX_SIZE|EXPIRE|EXTENSIONS)_/.test(error.message)
      ) {
        const errorCode = error.message
          .toLowerCase()
          .replace(/_([a-z])/g, (_, char: string) => char.toUpperCase())
        setFormError(t(`files.error.${errorCode}`))
        return
      }
      setFormError(getFileErrorMessage(error, t))
    },
  })

  return (
    <form
      className='min-w-0 space-y-5'
      onSubmit={(event) => {
        event.preventDefault()
        setFormError(null)
        saveMutation.mutate()
      }}
    >
      {formError && <ErrorBox message={formError} />}
      <div className='grid gap-5 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='upload-max-size'>{t('files.config.maxSize')}</Label>
          <input
            id='upload-max-size'
            type='number'
            min={1}
            max={1024}
            readOnly={readOnly}
            className='flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs read-only:opacity-60'
            value={maxSizeMb}
            onChange={(event) => setMaxSizeMb(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='upload-presign-expire'>
            {t('files.config.presignExpire')}
          </Label>
          <input
            id='upload-presign-expire'
            type='number'
            min={60}
            max={86400}
            readOnly={readOnly}
            className='flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs read-only:opacity-60'
            value={expireSeconds}
            onChange={(event) => setExpireSeconds(event.target.value)}
          />
          <p className='text-xs text-muted-foreground'>
            {t('files.config.presignExpireHint')}
          </p>
        </div>
      </div>
      <div className='space-y-1.5'>
        <Label htmlFor='upload-allowed-extensions'>
          {t('files.config.allowedExtensions')}
        </Label>
        <input
          id='upload-allowed-extensions'
          className='flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 font-mono text-sm shadow-xs read-only:opacity-60'
          readOnly={readOnly}
          value={allowedExtensions}
          onChange={(event) => setAllowedExtensions(event.target.value)}
        />
        <p className='text-xs text-muted-foreground'>
          {t('files.config.allowedExtensionsHint')}
        </p>
      </div>
      <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
        <div className='min-w-0 space-y-0.5'>
          <Label
            htmlFor='upload-default-public'
            className='text-sm font-normal'
          >
            {t('files.config.defaultPublic')}
          </Label>
          <p className='text-xs text-muted-foreground'>
            {t('files.config.defaultPublicHint')}
          </p>
        </div>
        <Switch
          id='upload-default-public'
          checked={defaultPublic}
          disabled={readOnly}
          onCheckedChange={setDefaultPublic}
        />
      </div>
      {!readOnly && (
        <div className='flex justify-end'>
          <Button type='submit' disabled={saveMutation.isPending}>
            {saveMutation.isPending && (
              <Loader2
                className='me-1.5 size-4 animate-spin'
                aria-hidden='true'
              />
            )}
            {t('common.save')}
          </Button>
        </div>
      )}
    </form>
  )
}
