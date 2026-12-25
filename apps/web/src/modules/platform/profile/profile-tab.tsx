import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Loader2,
  Trash2,
} from 'lucide-react'
import { z } from 'zod'
import { ApiError, resolveAssetUrl } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  deleteMyAvatar,
  getMe,
  updateMe,
  uploadMyAvatar,
  validateAvatarFile,
} from '@/modules/platform/api/users'

const profileSchema = z.object({
  full_name: z.string().trim().max(255),
  email: z.string().trim().email().max(255),
  mobile: z.string().trim().max(32),
})

export function ProfileTab() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const tenantId = useAuthStore((s) => s.tenantId)
  const user = useAuthStore((s) => s.user)
  const setUser = useAuthStore((s) => s.setUser)

  const meQuery = useQuery({
    queryKey: synapseQueryKey(user?.id ?? 'me', tenantId, null, 'users-me'),
    queryFn: getMe,
  })

  const profile = meQuery.data ?? user

  const [draft, setDraft] = useState<{
    fullName?: string
    email?: string
    mobile?: string
  }>({})
  const [fieldErrors, setFieldErrors] = useState<{
    full_name?: string
    email?: string
    mobile?: string
  }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [savedSuccess, setSavedSuccess] = useState(false)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [avatarSuccess, setAvatarSuccess] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl)
      }
    }
  }, [previewUrl])

  const syncUpdatedUser = (updated: NonNullable<typeof profile>) => {
    setUser(updated)
    queryClient.setQueryData(
      synapseQueryKey(updated.id, tenantId, null, 'users-me'),
      updated,
    )
    queryClient.setQueryData(
      synapseQueryKey('me', tenantId, null, 'users-me'),
      updated,
    )
    void queryClient.invalidateQueries({
      queryKey: synapseQueryKey(updated.id, tenantId, null, 'users-me'),
    })
  }

  const avatarUploadMutation = useMutation({
    mutationFn: uploadMyAvatar,
    onSuccess: (updated) => {
      syncUpdatedUser(updated)
      setPreviewUrl(null)
      setAvatarError(null)
      setAvatarSuccess(t('profile.avatar.updated'))
    },
    onError: (err) => {
      setPreviewUrl(null)
      setAvatarSuccess(null)
      if (err instanceof ApiError) {
        setAvatarError(err.message)
      } else {
        setAvatarError(t('common.retry'))
      }
    },
  })

  const avatarDeleteMutation = useMutation({
    mutationFn: deleteMyAvatar,
    onSuccess: (updated) => {
      syncUpdatedUser(updated)
      setPreviewUrl(null)
      setAvatarError(null)
      setAvatarSuccess(t('profile.avatar.removed'))
    },
    onError: (err) => {
      setAvatarSuccess(null)
      if (err instanceof ApiError) {
        setAvatarError(err.message)
      } else {
        setAvatarError(t('common.retry'))
      }
    },
  })

  const isAvatarBusy =
    avatarUploadMutation.isPending || avatarDeleteMutation.isPending

  const handleAvatarFileChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || isAvatarBusy) return

    const validationError = validateAvatarFile(file)
    if (validationError) {
      setAvatarSuccess(null)
      setAvatarError(
        validationError === 'empty'
          ? t('profile.avatar.emptyFile')
          : validationError === 'type'
            ? t('profile.avatar.invalidType')
            : t('profile.avatar.invalidSize'),
      )
      return
    }

    setAvatarError(null)
    setAvatarSuccess(null)
    const objectUrl = URL.createObjectURL(file)
    setPreviewUrl(objectUrl)
    avatarUploadMutation.mutate(file)
  }

  const displayName =
    profile?.full_name?.trim() || profile?.email || t('shell.account')
  const initials = (displayName || 'U').slice(0, 2).toUpperCase()
  const activeAvatarSrc = previewUrl ?? resolveAssetUrl(profile?.avatar_url)

  const fullName = draft.fullName ?? profile?.full_name ?? ''
  const email = draft.email ?? profile?.email ?? ''
  const mobile = draft.mobile ?? profile?.mobile ?? ''

  const isDirty =
    Boolean(profile) &&
    (fullName !== (profile?.full_name ?? '') ||
      email !== (profile?.email ?? '') ||
      mobile !== (profile?.mobile ?? ''))

  const updateMutation = useMutation({
    mutationFn: updateMe,
    onSuccess: (updated) => {
      syncUpdatedUser(updated)
      setDraft({})
      setFieldErrors({})
      setFormError(null)
      setSavedSuccess(true)
    },
    onError: (err) => {
      setSavedSuccess(false)
      if (err instanceof ApiError) {
        if (err.code === 'USER_EMAIL_CONFLICT') {
          setFieldErrors((prev) => ({ ...prev, email: err.message }))
          return
        }
        if (err.code === 'USER_MOBILE_CONFLICT') {
          setFieldErrors((prev) => ({ ...prev, mobile: err.message }))
          return
        }
        setFormError(err.message)
      } else {
        setFormError(t('common.retry'))
      }
    },
  })

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (updateMutation.isPending || !isDirty) return
    const parsed = profileSchema.safeParse({
      full_name: fullName,
      email,
      mobile,
    })
    if (!parsed.success) {
      const next: { full_name?: string; email?: string; mobile?: string } = {}
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof typeof next
        if (key && !next[key]) next[key] = issue.message
      }
      setFieldErrors(next)
      return
    }
    setFieldErrors({})
    setFormError(null)
    setSavedSuccess(false)
    updateMutation.mutate({
      full_name: parsed.data.full_name || null,
      email: parsed.data.email,
      mobile: parsed.data.mobile || null,
    })
  }

  const handleReset = () => {
    setDraft({})
    setFieldErrors({})
    setFormError(null)
    setSavedSuccess(false)
  }

  if (meQuery.isLoading && !profile) {
    return (
      <Card>
        <CardContent className='space-y-4 pt-6'>
          <Skeleton className='h-10 w-full' />
          <Skeleton className='h-10 w-full' />
          <Skeleton className='h-10 w-full' />
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2'>
        <div>
          <CardTitle>{t('profile.tab.profile')}</CardTitle>
          <CardDescription>{t('profile.globalHint')}</CardDescription>
        </div>
        {isDirty && (
          <Badge variant='secondary'>{t('profile.unsavedChanges')}</Badge>
        )}
      </CardHeader>

      <CardContent className='space-y-6'>
        <div className='space-y-3'>
          <div className='flex flex-col gap-4 sm:flex-row sm:items-center'>
            <Avatar className='size-16 border shadow-xs'>
              {activeAvatarSrc ? (
                <AvatarImage src={activeAvatarSrc} alt={displayName} />
              ) : null}
              <AvatarFallback className='text-lg font-medium'>
                {initials}
              </AvatarFallback>
            </Avatar>

            <div className='min-w-0 flex-1 space-y-2'>
              <div className='space-y-0.5'>
                <p className='text-sm font-medium'>{t('profile.avatar.label')}</p>
                <p className='text-xs text-muted-foreground'>
                  {t('profile.avatar.hint')}
                </p>
              </div>

              <div className='flex flex-wrap items-center gap-2'>
                <input
                  ref={fileInputRef}
                  type='file'
                  accept='image/png,image/jpeg,image/webp,image/gif'
                  onChange={handleAvatarFileChange}
                  disabled={isAvatarBusy}
                  className='sr-only'
                  aria-label={
                    profile?.avatar_url
                      ? t('profile.avatar.change')
                      : t('profile.avatar.upload')
                  }
                />
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={isAvatarBusy}
                  aria-busy={avatarUploadMutation.isPending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {avatarUploadMutation.isPending ? (
                    <Loader2
                      className='me-1.5 size-4 animate-spin'
                      aria-hidden='true'
                    />
                  ) : (
                    <Camera className='me-1.5 size-4' aria-hidden='true' />
                  )}
                  {avatarUploadMutation.isPending
                    ? t('profile.avatar.uploading')
                    : profile?.avatar_url
                      ? t('profile.avatar.change')
                      : t('profile.avatar.upload')}
                </Button>

                {profile?.avatar_url ? (
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='text-muted-foreground hover:text-destructive'
                    disabled={isAvatarBusy}
                    aria-busy={avatarDeleteMutation.isPending}
                    onClick={() => {
                      setAvatarError(null)
                      setAvatarSuccess(null)
                      avatarDeleteMutation.mutate()
                    }}
                  >
                    {avatarDeleteMutation.isPending ? (
                      <Loader2
                        className='me-1.5 size-4 animate-spin'
                        aria-hidden='true'
                      />
                    ) : (
                      <Trash2 className='me-1.5 size-4' aria-hidden='true' />
                    )}
                    {avatarDeleteMutation.isPending
                      ? t('profile.avatar.removing')
                      : t('profile.avatar.remove')}
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          {avatarError && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{avatarError}</AlertDescription>
            </Alert>
          )}

          {avatarSuccess && (
            <Alert role='status'>
              <CheckCircle2 className='size-4' aria-hidden='true' />
              <AlertDescription>{avatarSuccess}</AlertDescription>
            </Alert>
          )}
        </div>

        <Separator />

        {formError && (
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}

        {savedSuccess && (
          <Alert role='status'>
            <CheckCircle2 className='size-4' aria-hidden='true' />
            <AlertDescription>{t('profile.saved')}</AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit} className='max-w-lg space-y-4'>
          <div className='space-y-1.5'>
            <Label htmlFor='profile-full-name'>{t('profile.fullName')}</Label>
            <Input
              id='profile-full-name'
              value={fullName}
              onChange={(e) => {
                setDraft((prev) => ({ ...prev, fullName: e.target.value }))
                setSavedSuccess(false)
              }}
              disabled={updateMutation.isPending}
              className='h-11'
            />
            {fieldErrors.full_name && (
              <p className='text-xs text-destructive'>{fieldErrors.full_name}</p>
            )}
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='profile-email'>{t('profile.email')}</Label>
            <Input
              id='profile-email'
              type='email'
              value={email}
              onChange={(e) => {
                setDraft((prev) => ({ ...prev, email: e.target.value }))
                setFieldErrors((prev) => ({ ...prev, email: undefined }))
                setSavedSuccess(false)
              }}
              aria-invalid={Boolean(fieldErrors.email)}
              disabled={updateMutation.isPending}
              className='h-11'
            />
            {fieldErrors.email && (
              <p className='text-xs text-destructive'>{fieldErrors.email}</p>
            )}
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='profile-mobile'>{t('profile.mobile')}</Label>
            <Input
              id='profile-mobile'
              type='tel'
              value={mobile}
              onChange={(e) => {
                setDraft((prev) => ({ ...prev, mobile: e.target.value }))
                setFieldErrors((prev) => ({ ...prev, mobile: undefined }))
                setSavedSuccess(false)
              }}
              aria-invalid={Boolean(fieldErrors.mobile)}
              disabled={updateMutation.isPending}
              className='h-11'
            />
            {fieldErrors.mobile && (
              <p className='text-xs text-destructive'>{fieldErrors.mobile}</p>
            )}
          </div>

          <div className='flex flex-wrap gap-2 pt-2'>
            <Button
              type='submit'
              className='h-11'
              disabled={!isDirty || updateMutation.isPending}
              aria-busy={updateMutation.isPending}
            >
              {updateMutation.isPending && (
                <Loader2
                  className='me-2 size-4 animate-spin'
                  aria-hidden='true'
                />
              )}
              {updateMutation.isPending ? t('common.saving') : t('common.save')}
            </Button>
            <Button
              type='button'
              variant='outline'
              className='h-11'
              disabled={!isDirty || updateMutation.isPending}
              onClick={handleReset}
            >
              {t('common.reset')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
