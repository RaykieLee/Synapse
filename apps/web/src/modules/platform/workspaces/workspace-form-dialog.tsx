import { useId, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, Ban, Lock } from 'lucide-react'
import { toast } from 'sonner'
import type { WorkspacePublic } from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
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
import { Textarea } from '@/components/ui/textarea'
import { createWorkspace, updateWorkspace } from '@/modules/platform/api/workspaces'
import { MenuIcon } from '@/modules/platform/shell/icon-map'
import {
  WORKSPACE_ICON_OPTIONS,
  deriveWorkspaceSlug,
  getWorkspaceErrorMessage,
  invalidateWorkspaceMutationCaches,
  isValidWorkspaceSlug,
} from './workspace-helpers'

export interface WorkspaceFormDialogProps {
  open: boolean
  mode: 'create' | 'edit'
  workspace?: WorkspacePublic | null
  onOpenChange: (open: boolean) => void
  onEnterWorkspace?: (workspace: WorkspacePublic) => void
}

export function WorkspaceFormDialog(props: WorkspaceFormDialogProps) {
  if (!props.open) return null
  const formKey = `${props.mode}:${props.workspace?.id ?? 'new'}:${props.workspace?.updated_at ?? ''}`
  return <WorkspaceFormDialogInner key={formKey} {...props} />
}

function WorkspaceFormDialogInner({
  open,
  mode,
  workspace,
  onOpenChange,
  onEnterWorkspace,
}: WorkspaceFormDialogProps) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const tenants = useContextStore((s) => s.tenants)
  const announce = useContextStore((s) => s.announce)

  const currentTenantCode = useMemo(() => {
    const match =
      tenants.find((item) => item.is_current) ??
      tenants.find((item) => item.tenant.id === tenantId)
    return match?.tenant.code ?? 'default'
  }, [tenants, tenantId])

  const initialName = mode === 'edit' ? (workspace?.name ?? '') : ''
  const initialSlug = mode === 'edit' ? (workspace?.slug ?? '') : ''
  const initialIcon = mode === 'edit' ? (workspace?.icon ?? '') : 'lucide:layers'
  const initialDescription =
    mode === 'edit' ? (workspace?.description ?? '') : ''

  const [name, setName] = useState(initialName)
  const [slug, setSlug] = useState(initialSlug)
  const [slugTouched, setSlugTouched] = useState(mode === 'edit')
  const [icon, setIcon] = useState(initialIcon)
  const [description, setDescription] = useState(initialDescription)
  const [nameError, setNameError] = useState<string | null>(null)
  const [slugError, setSlugError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [discardOpen, setDiscardOpen] = useState(false)

  const nameId = useId()
  const slugId = useId()
  const descId = useId()
  const iconLabelId = useId()

  const isDirty = useMemo(() => {
    if (mode === 'create') {
      return (
        name.trim() !== '' ||
        slug.trim() !== '' ||
        icon !== 'lucide:layers' ||
        description.trim() !== ''
      )
    }
    return (
      name !== (workspace?.name ?? '') ||
      icon !== (workspace?.icon ?? '') ||
      description !== (workspace?.description ?? '')
    )
  }, [mode, name, slug, icon, description, workspace])

  const createMutation = useMutation({
    mutationFn: () =>
      createWorkspace({
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        icon: icon || null,
        description: description.trim() || null,
      }),
    onSuccess: async (created) => {
      await invalidateWorkspaceMutationCaches(queryClient, {
        actorId,
        tenantId,
        workspaceId: created.id,
      })
      announce(t('workspaces.form.createdToast', { name: created.name }))
      toast.success(t('workspaces.form.createdToast', { name: created.name }), {
        action: onEnterWorkspace
          ? {
              label: t('workspaces.action.enter'),
              onClick: () => onEnterWorkspace(created),
            }
          : undefined,
      })
      onOpenChange(false)
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'SLUG_CONFLICT') {
        setSlugError(getWorkspaceErrorMessage(err, t))
        setFormError(null)
        return
      }
      setFormError(getWorkspaceErrorMessage(err, t))
    },
  })

  const editMutation = useMutation({
    mutationFn: () => {
      if (!workspace) {
        throw new Error('Workspace is required')
      }
      const trimmedName = name.trim()
      const trimmedDesc = description.trim()
      return updateWorkspace(workspace.id, {
        name: trimmedName,
        icon: icon ? icon : null,
        description: trimmedDesc ? trimmedDesc : null,
      })
    },
    onSuccess: async (updated) => {
      await invalidateWorkspaceMutationCaches(queryClient, {
        actorId,
        tenantId,
        workspaceId: updated.id,
      })
      announce(t('workspaces.form.updatedToast', { name: updated.name }))
      toast.success(t('workspaces.form.updatedToast', { name: updated.name }))
      onOpenChange(false)
    },
    onError: async (err) => {
      // Preserve draft & refresh list on 409 WORKSPACE_INACTIVE
      if (err instanceof ApiError && err.code === 'WORKSPACE_INACTIVE') {
        await invalidateWorkspaceMutationCaches(queryClient, {
          actorId,
          tenantId,
          workspaceId: workspace?.id,
        })
      }
      setFormError(getWorkspaceErrorMessage(err, t))
    },
  })

  const isPending = createMutation.isPending || editMutation.isPending

  const handleRequestClose = (nextOpen: boolean) => {
    if (nextOpen) {
      onOpenChange(true)
      return
    }
    if (isPending) return
    if (isDirty) {
      setDiscardOpen(true)
      return
    }
    onOpenChange(false)
  }

  const handleNameChange = (value: string) => {
    setName(value)
    if (nameError) setNameError(null)
    if (formError) setFormError(null)
    if (mode === 'create' && !slugTouched) {
      setSlug(deriveWorkspaceSlug(value))
      if (slugError) setSlugError(null)
    }
  }

  const handleSlugChange = (value: string) => {
    setSlugTouched(true)
    setSlug(value.toLowerCase())
    if (slugError) setSlugError(null)
    if (formError) setFormError(null)
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    setFormError(null)

    const trimmedName = name.trim()
    let hasError = false
    if (!trimmedName || trimmedName.length > 100) {
      setNameError(t('workspaces.form.nameRequired'))
      hasError = true
    } else {
      setNameError(null)
    }

    if (mode === 'create') {
      const normalizedSlug = slug.trim().toLowerCase()
      if (!normalizedSlug || !isValidWorkspaceSlug(normalizedSlug)) {
        setSlugError(t('workspaces.form.slugInvalid'))
        hasError = true
      } else {
        setSlugError(null)
      }
    }

    if (hasError) return

    if (mode === 'create') {
      createMutation.mutate()
    } else {
      editMutation.mutate()
    }
  }

  const slugPreviewValue = (slug.trim().toLowerCase() || 'workspace-slug')

  return (
    <>
      <Dialog open={open} onOpenChange={handleRequestClose}>
        <DialogContent className='flex max-h-[90dvh] max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0 sm:max-w-lg'>
          <DialogHeader className='border-b px-6 pt-6 pb-4'>
            <DialogTitle>
              {mode === 'create'
                ? t('workspaces.form.createTitle')
                : t('workspaces.form.editTitle')}
            </DialogTitle>
            <DialogDescription>
              {mode === 'create'
                ? t('workspaces.form.createDesc')
                : t('workspaces.form.editDesc')}
            </DialogDescription>
          </DialogHeader>

          <form
            id='workspace-form'
            onSubmit={handleSubmit}
            className='flex-1 space-y-5 overflow-y-auto px-6 py-4'
            noValidate
          >
            {formError && (
              <Alert variant='destructive' role='alert'>
                <AlertCircle className='size-4' aria-hidden='true' />
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            {/* Name */}
            <div className='space-y-1.5'>
              <Label htmlFor={nameId}>
                {t('workspaces.form.name')}
                <span className='ms-0.5 text-destructive' aria-hidden='true'>
                  *
                </span>
              </Label>
              <Input
                id={nameId}
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={t('workspaces.form.namePlaceholder')}
                maxLength={100}
                required
                aria-invalid={Boolean(nameError)}
                aria-describedby={nameError ? `${nameId}-error` : undefined}
                className='min-h-11'
                disabled={isPending}
              />
              {nameError && (
                <p
                  id={`${nameId}-error`}
                  role='alert'
                  className='text-xs text-destructive'
                >
                  {nameError}
                </p>
              )}
            </div>

            {/* Slug */}
            <div className='space-y-1.5'>
              <div className='flex items-center justify-between gap-2'>
                <Label htmlFor={slugId}>
                  {t('workspaces.form.slug')}
                  {mode === 'create' && (
                    <span
                      className='ms-0.5 text-destructive'
                      aria-hidden='true'
                    >
                      *
                    </span>
                  )}
                </Label>
                <span className='inline-flex items-center gap-1 text-[11px] text-muted-foreground'>
                  <Lock className='size-3' aria-hidden='true' />
                  {t('workspaces.form.slugImmutable')}
                </span>
              </div>
              <Input
                id={slugId}
                value={slug}
                onChange={(e) => handleSlugChange(e.target.value)}
                placeholder={t('workspaces.form.slugPlaceholder')}
                maxLength={100}
                readOnly={mode === 'edit'}
                disabled={isPending || mode === 'edit'}
                aria-invalid={Boolean(slugError)}
                aria-describedby={
                  slugError ? `${slugId}-error` : `${slugId}-hint`
                }
                className='min-h-11 font-mono text-sm'
              />
              <p
                id={`${slugId}-hint`}
                className='text-xs text-muted-foreground'
              >
                {t('workspaces.form.slugPreview', {
                  preview: `${currentTenantCode}/${slugPreviewValue}`,
                })}
              </p>
              {mode === 'create' && !slugError && (
                <p className='text-xs text-muted-foreground'>
                  {t('workspaces.form.slugHint')}
                </p>
              )}
              {slugError && (
                <p
                  id={`${slugId}-error`}
                  role='alert'
                  className='text-xs text-destructive'
                >
                  {slugError}
                </p>
              )}
            </div>

            {/* Curated Icon Picker (WAI-ARIA radiogroup) */}
            <div className='space-y-2'>
              <Label id={iconLabelId}>{t('workspaces.form.icon')}</Label>
              <div
                role='radiogroup'
                aria-labelledby={iconLabelId}
                className='grid grid-cols-4 gap-2 sm:grid-cols-5'
              >
                <button
                  type='button'
                  role='radio'
                  aria-checked={icon === ''}
                  disabled={isPending}
                  onClick={() => setIcon('')}
                  className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-md border p-2 text-[11px] transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                    icon === ''
                      ? 'border-primary bg-primary/10 font-medium text-primary'
                      : 'border-border hover:bg-accent'
                  }`}
                >
                  <Ban className='size-4' aria-hidden='true' />
                  <span className='max-w-full truncate'>
                    {t('workspaces.form.iconNone')}
                  </span>
                </button>
                {WORKSPACE_ICON_OPTIONS.map((option) => {
                  const selected = icon === option.value
                  return (
                    <button
                      key={option.value}
                      type='button'
                      role='radio'
                      aria-checked={selected}
                      disabled={isPending}
                      onClick={() => setIcon(option.value)}
                      className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-md border p-2 text-[11px] transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                        selected
                          ? 'border-primary bg-primary/10 font-medium text-primary'
                          : 'border-border hover:bg-accent'
                      }`}
                    >
                      <MenuIcon name={option.value} className='size-4' />
                      <span className='max-w-full truncate'>
                        {t(option.labelKey)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Description */}
            <div className='space-y-1.5'>
              <div className='flex items-center justify-between gap-2'>
                <Label htmlFor={descId}>
                  {t('workspaces.form.description')}
                </Label>
                <span className='text-xs text-muted-foreground tabular-nums'>
                  {t('workspaces.form.descriptionCounter', {
                    count: description.length,
                  })}
                </span>
              </div>
              <Textarea
                id={descId}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('workspaces.form.descriptionPlaceholder')}
                maxLength={500}
                rows={3}
                disabled={isPending}
              />
            </div>
          </form>

          <DialogFooter className='border-t px-6 py-4'>
            <Button
              type='button'
              variant='outline'
              className='min-h-11'
              disabled={isPending}
              onClick={() => handleRequestClose(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type='submit'
              form='workspace-form'
              className='min-h-11'
              disabled={isPending}
            >
              {isPending
                ? mode === 'create'
                  ? t('workspaces.form.creating')
                  : t('common.saving')
                : mode === 'create'
                  ? t('workspaces.form.createSubmit')
                  : t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dirty-close confirmation guard */}
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-md'>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('workspaces.form.discardTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('workspaces.form.discardDesc')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className='min-h-11'>
              {t('workspaces.form.discardKeep')}
            </AlertDialogCancel>
            <AlertDialogAction
              className='min-h-11 bg-destructive text-white hover:bg-destructive/90'
              onClick={() => {
                setDiscardOpen(false)
                onOpenChange(false)
              }}
            >
              {t('workspaces.form.discardConfirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
