import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { z } from 'zod'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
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
import { Skeleton } from '@/components/ui/skeleton'
import { getMe, updateMe } from '@/modules/platform/api/users'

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
      setUser(updated)
      queryClient.setQueryData(
        synapseQueryKey(updated.id, tenantId, null, 'users-me'),
        updated,
      )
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

      <CardContent className='space-y-4'>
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
