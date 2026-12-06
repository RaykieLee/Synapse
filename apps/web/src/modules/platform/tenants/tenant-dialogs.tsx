import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  TenantInitializationTemplatePublic,
  TenantLifecycleAction,
  TenantPlanPublic,
  TenantPublic,
} from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  createTenant,
  getTenantUsage,
  operateTenantLifecycle,
  syncTenantMenus,
  updateTenant,
} from '@/modules/platform/api/tenants'
import {
  computeQuotaPercent,
  formatBytes,
  formatShortDate,
  getAllowedLifecycleActions,
  getGovernanceErrorMessage,
  localDatetimeToIso,
  toDatetimeLocalValue,
} from './tenant-helpers'
import { LifecycleBadge } from './tenant-shared'

export function TenantFormDialog({
  open,
  mode,
  tenant,
  plans,
  templates,
  onOpenChange,
  onSyncSuggested,
}: {
  open: boolean
  mode: 'create' | 'edit'
  tenant?: TenantPublic | null
  plans: readonly TenantPlanPublic[]
  templates: readonly TenantInitializationTemplatePublic[]
  onOpenChange: (open: boolean) => void
  onSyncSuggested?: (tenant: TenantPublic) => void
}) {
  if (!open) return null
  const formKey = `${mode}:${tenant?.id ?? 'new'}:${tenant?.updated_at ?? ''}`
  return (
    <TenantFormDialogInner
      key={formKey}
      open={open}
      mode={mode}
      tenant={tenant}
      plans={plans}
      templates={templates}
      onOpenChange={onOpenChange}
      onSyncSuggested={onSyncSuggested}
    />
  )
}

function TenantFormDialogInner({
  open,
  mode,
  tenant,
  plans,
  templates,
  onOpenChange,
  onSyncSuggested,
}: {
  open: boolean
  mode: 'create' | 'edit'
  tenant?: TenantPublic | null
  plans: readonly TenantPlanPublic[]
  templates: readonly TenantInitializationTemplatePublic[]
  onOpenChange: (open: boolean) => void
  onSyncSuggested?: (tenant: TenantPublic) => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)

  const defaultPlanId =
    plans.find((p) => p.is_default)?.id ?? plans[0]?.id ?? ''
  const defaultTemplateId =
    templates.find((tpl) => tpl.is_default)?.id ?? templates[0]?.id ?? ''

  const [code, setCode] = useState(mode === 'edit' ? (tenant?.code ?? '') : '')
  const [name, setName] = useState(mode === 'edit' ? (tenant?.name ?? '') : '')
  const [description, setDescription] = useState(
    mode === 'edit' ? (tenant?.description ?? '') : '',
  )
  const [planId, setPlanId] = useState(
    mode === 'edit' ? (tenant?.plan_id ?? defaultPlanId) : defaultPlanId,
  )
  const [templateId, setTemplateId] = useState(
    mode === 'edit'
      ? (tenant?.initialization_template_id ?? defaultTemplateId)
      : defaultTemplateId,
  )
  const [lifecycleStatus, setLifecycleStatus] = useState<'formal' | 'trial'>(
    'formal',
  )
  const [effectiveAt, setEffectiveAt] = useState(
    mode === 'edit' ? toDatetimeLocalValue(tenant?.effective_at) : '',
  )
  const [trialEndsAt, setTrialEndsAt] = useState(
    mode === 'edit' ? toDatetimeLocalValue(tenant?.trial_ends_at) : '',
  )
  const [serviceExpiresAt, setServiceExpiresAt] = useState(
    mode === 'edit' ? toDatetimeLocalValue(tenant?.service_expires_at) : '',
  )
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [contactName, setContactName] = useState(
    mode === 'edit' ? (tenant?.contact_name ?? '') : '',
  )
  const [contactMobile, setContactMobile] = useState(
    mode === 'edit' ? (tenant?.contact_mobile ?? '') : '',
  )
  const [ownerName, setOwnerName] = useState(
    mode === 'edit' ? (tenant?.owner_name ?? '') : '',
  )
  const [customerSource, setCustomerSource] = useState(
    mode === 'edit' ? (tenant?.customer_source ?? '') : '',
  )
  const [website, setWebsite] = useState(
    mode === 'edit' ? (tenant?.website ?? '') : '',
  )
  const [addressDetail, setAddressDetail] = useState(
    mode === 'edit' ? (tenant?.address_detail ?? '') : '',
  )
  const [followUpNotes, setFollowUpNotes] = useState(
    mode === 'edit' ? (tenant?.follow_up_notes ?? '') : '',
  )
  const [adminOpen, setAdminOpen] = useState(false)
  const [commercialOpen, setCommercialOpen] = useState(
    mode === 'edit' &&
      Boolean(
        tenant?.contact_name ||
          tenant?.contact_mobile ||
          tenant?.owner_name ||
          tenant?.customer_source,
      ),
  )
  const [formError, setFormError] = useState<string | null>(null)

  const selectedTemplate = useMemo(
    () => templates.find((tpl) => tpl.id === templateId),
    [templates, templateId],
  )

  const mutation = useMutation({
    mutationFn: async () => {
      if (mode === 'create') {
        const effIso = localDatetimeToIso(effectiveAt)
        const trialIso = localDatetimeToIso(trialEndsAt)
        const expIso = localDatetimeToIso(serviceExpiresAt)
        return createTenant({
          code: code.trim().toLowerCase(),
          name: name.trim(),
          description: description.trim() || null,
          plan_id: planId || null,
          initialization_template_id: templateId || null,
          lifecycle_status: lifecycleStatus,
          effective_at: effIso,
          trial_ends_at: trialIso,
          service_expires_at: expIso,
          username: adminEmail.trim() || null,
          password: adminPassword || null,
          contact_name: contactName.trim() || null,
          contact_mobile: contactMobile.trim() || null,
          owner_name: ownerName.trim() || null,
          customer_source: customerSource.trim() || null,
          website: website.trim() || null,
          address_detail: addressDetail.trim() || null,
          follow_up_notes: followUpNotes.trim() || null,
        })
      }
      if (!tenant) throw new Error('Tenant is required')
      // G9: Edit never sends raw lifecycle_status or is_active
      return updateTenant(tenant.id, {
        code: code.trim().toLowerCase(),
        name: name.trim(),
        description: description.trim() || null,
        plan_id: planId || null,
        effective_at: localDatetimeToIso(effectiveAt),
        trial_ends_at: localDatetimeToIso(trialEndsAt),
        service_expires_at: localDatetimeToIso(serviceExpiresAt),
        contact_name: contactName.trim() || null,
        contact_mobile: contactMobile.trim() || null,
        owner_name: ownerName.trim() || null,
        customer_source: customerSource.trim() || null,
        website: website.trim() || null,
        address_detail: addressDetail.trim() || null,
        follow_up_notes: followUpNotes.trim() || null,
      })
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, 'global', null, 'platform-tenants'),
      })
      toast.success(
        t(
          mode === 'create'
            ? 'tenants.form.createdToast'
            : 'tenants.form.updatedToast',
          { name: saved.name },
        ),
      )
      const planChanged =
        mode === 'edit' && tenant && tenant.plan_id !== saved.plan_id
      onOpenChange(false)
      if (planChanged) {
        onSyncSuggested?.(saved)
      }
    },
    onError: (err) => {
      setFormError(getGovernanceErrorMessage(err, t))
    },
  })

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    setFormError(null)
    if (!code.trim() || !name.trim()) {
      setFormError(t('common.retry'))
      return
    }
    if (mode === 'create') {
      const hasEmail = Boolean(adminEmail.trim())
      const hasPass = Boolean(adminPassword)
      if (hasEmail !== hasPass || (hasPass && adminPassword.length < 8)) {
        setFormError(t('tenants.form.adminPairRequired'))
        return
      }
      if (lifecycleStatus === 'trial') {
        const trialIso = localDatetimeToIso(trialEndsAt)
        const effIso = localDatetimeToIso(effectiveAt)
        if (
          !trialIso ||
          (effIso && Date.parse(trialIso) <= Date.parse(effIso))
        ) {
          setFormError(t('tenants.form.trialEndRequired'))
          return
        }
      }
    }
    mutation.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !mutation.isPending && onOpenChange(next)}
    >
      <DialogContent className='flex max-h-[90dvh] max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0 sm:max-w-2xl'>
        <DialogHeader className='border-b px-6 pt-6 pb-4'>
          <DialogTitle>
            {t(
              mode === 'create'
                ? 'tenants.form.createTitle'
                : 'tenants.form.editTitle',
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              mode === 'create'
                ? 'tenants.form.createDesc'
                : 'tenants.form.editDesc',
            )}
          </DialogDescription>
        </DialogHeader>

        <form
          id='tenant-form'
          onSubmit={handleSubmit}
          className='flex-1 space-y-5 overflow-y-auto px-6 py-4'
        >
          {formError && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='tenant-form-name'>
                {t('tenants.form.name')} *
              </Label>
              <Input
                id='tenant-form-name'
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('tenants.form.namePlaceholder')}
                disabled={mutation.isPending}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='tenant-form-code'>
                {t('tenants.form.code')} *
              </Label>
              <Input
                id='tenant-form-code'
                required
                maxLength={100}
                value={code}
                onChange={(e) => setCode(e.target.value.toLowerCase())}
                placeholder={t('tenants.form.codePlaceholder')}
                disabled={mutation.isPending}
                className='font-mono'
              />
              <p className='text-xs text-muted-foreground'>
                {t('tenants.form.codeHint')}
              </p>
            </div>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='tenant-form-desc'>
              {t('tenants.form.description')}
            </Label>
            <Textarea
              id='tenant-form-desc'
              rows={2}
              maxLength={500}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={mutation.isPending}
            />
          </div>

          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='tenant-form-plan'>{t('tenants.form.plan')}</Label>
              <Select
                value={planId}
                onValueChange={setPlanId}
                disabled={mutation.isPending}
              >
                <SelectTrigger id='tenant-form-plan'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {plans.map((plan) => (
                    <SelectItem key={plan.id} value={plan.id}>
                      {plan.name} ({plan.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {mode === 'create' && (
              <div className='space-y-1.5'>
                <Label htmlFor='tenant-form-template'>
                  {t('tenants.form.template')}
                </Label>
                <Select
                  value={templateId}
                  onValueChange={setTemplateId}
                  disabled={mutation.isPending}
                >
                  <SelectTrigger id='tenant-form-template'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.id}>
                        {tpl.name} ({tpl.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {mode === 'create' && selectedTemplate && (
            <Alert>
              <AlertDescription className='space-y-1 text-xs'>
                <p>
                  {selectedTemplate.seed_default_workspace !== false
                    ? t('tenants.form.templateDefaultWorkspaceYes')
                    : t('tenants.form.templateDefaultWorkspaceNo')}
                </p>
                <p className='text-muted-foreground'>
                  {t('tenants.form.creatorNote')}
                </p>
              </AlertDescription>
            </Alert>
          )}

          <div className='grid gap-4 sm:grid-cols-2'>
            {mode === 'create' && (
              <div className='space-y-1.5'>
                <Label htmlFor='tenant-form-lifecycle'>
                  {t('tenants.form.lifecycleStatus')}
                </Label>
                <Select
                  value={lifecycleStatus}
                  onValueChange={(v) =>
                    setLifecycleStatus(v as 'formal' | 'trial')
                  }
                  disabled={mutation.isPending}
                >
                  <SelectTrigger id='tenant-form-lifecycle'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='formal'>
                      {t('tenant.status.formal')}
                    </SelectItem>
                    <SelectItem value='trial'>
                      {t('tenant.status.trial')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className='space-y-1.5'>
              <Label htmlFor='tenant-form-effective'>
                {t('tenants.form.effectiveAt')}
              </Label>
              <Input
                id='tenant-form-effective'
                type='datetime-local'
                value={effectiveAt}
                onChange={(e) => setEffectiveAt(e.target.value)}
                disabled={mutation.isPending}
              />
            </div>
            {(mode === 'edit' || lifecycleStatus === 'trial') && (
              <div className='space-y-1.5'>
                <Label htmlFor='tenant-form-trial'>
                  {t('tenants.form.trialEndsAt')}
                  {mode === 'create' && lifecycleStatus === 'trial' ? ' *' : ''}
                </Label>
                <Input
                  id='tenant-form-trial'
                  type='datetime-local'
                  value={trialEndsAt}
                  onChange={(e) => setTrialEndsAt(e.target.value)}
                  disabled={mutation.isPending}
                />
              </div>
            )}
            <div className='space-y-1.5'>
              <Label htmlFor='tenant-form-expires'>
                {t('tenants.form.serviceExpiresAt')}
              </Label>
              <Input
                id='tenant-form-expires'
                type='datetime-local'
                value={serviceExpiresAt}
                onChange={(e) => setServiceExpiresAt(e.target.value)}
                disabled={mutation.isPending}
              />
            </div>
          </div>

          {mode === 'create' && (
            <Collapsible
              open={adminOpen}
              onOpenChange={setAdminOpen}
              className='rounded-lg border p-3'
            >
              <CollapsibleTrigger asChild>
                <button
                  type='button'
                  className='flex w-full items-center justify-between text-sm font-medium'
                >
                  <span>{t('tenants.form.adminSection')}</span>
                  <ChevronDown
                    className={cn(
                      'size-4 transition-transform',
                      adminOpen && 'rotate-180',
                    )}
                    aria-hidden='true'
                  />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className='mt-3 grid gap-4 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-admin-email'>
                    {t('tenants.form.adminEmail')}
                  </Label>
                  <Input
                    id='tenant-admin-email'
                    type='email'
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder='owner@acme.com'
                    disabled={mutation.isPending}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-admin-pass'>
                    {t('tenants.form.adminPassword')}
                  </Label>
                  <Input
                    id='tenant-admin-pass'
                    type='password'
                    minLength={8}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    disabled={mutation.isPending}
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}

          <Collapsible
            open={commercialOpen}
            onOpenChange={setCommercialOpen}
            className='rounded-lg border p-3'
          >
            <CollapsibleTrigger asChild>
              <button
                type='button'
                className='flex w-full items-center justify-between text-sm font-medium'
              >
                <span>{t('tenants.form.commercialSection')}</span>
                <ChevronDown
                  className={cn(
                    'size-4 transition-transform',
                    commercialOpen && 'rotate-180',
                  )}
                  aria-hidden='true'
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className='mt-3 space-y-3'>
              <div className='grid gap-3 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-contact-name'>
                    {t('tenants.form.contactName')}
                  </Label>
                  <Input
                    id='tenant-contact-name'
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    disabled={mutation.isPending}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-contact-mobile'>
                    {t('tenants.form.contactMobile')}
                  </Label>
                  <Input
                    id='tenant-contact-mobile'
                    value={contactMobile}
                    onChange={(e) => setContactMobile(e.target.value)}
                    disabled={mutation.isPending}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-owner-name'>
                    {t('tenants.form.ownerName')}
                  </Label>
                  <Input
                    id='tenant-owner-name'
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    disabled={mutation.isPending}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-source'>
                    {t('tenants.form.customerSource')}
                  </Label>
                  <Input
                    id='tenant-source'
                    value={customerSource}
                    onChange={(e) => setCustomerSource(e.target.value)}
                    disabled={mutation.isPending}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-website'>
                    {t('tenants.form.website')}
                  </Label>
                  <Input
                    id='tenant-website'
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    disabled={mutation.isPending}
                  />
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='tenant-address'>
                    {t('tenants.form.addressDetail')}
                  </Label>
                  <Input
                    id='tenant-address'
                    value={addressDetail}
                    onChange={(e) => setAddressDetail(e.target.value)}
                    disabled={mutation.isPending}
                  />
                </div>
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='tenant-notes'>
                  {t('tenants.form.followUpNotes')}
                </Label>
                <Textarea
                  id='tenant-notes'
                  rows={2}
                  value={followUpNotes}
                  onChange={(e) => setFollowUpNotes(e.target.value)}
                  disabled={mutation.isPending}
                />
              </div>
            </CollapsibleContent>
          </Collapsible>
        </form>

        <DialogFooter className='border-t px-6 py-4'>
          <Button
            type='button'
            variant='outline'
            disabled={mutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button type='submit' form='tenant-form' disabled={mutation.isPending}>
            {mutation.isPending && (
              <Loader2 className='me-1.5 size-4 animate-spin' aria-hidden='true' />
            )}
            {mode === 'create'
              ? t('tenants.common.create')
              : t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function TenantLifecycleDialog({
  open,
  tenant,
  onOpenChange,
}: {
  open: boolean
  tenant: TenantPublic | null
  onOpenChange: (open: boolean) => void
}) {
  if (!open || !tenant) return null
  return (
    <TenantLifecycleDialogInner
      key={`${tenant.id}:${tenant.lifecycle_status}:${tenant.updated_at ?? ''}`}
      open={open}
      tenant={tenant}
      onOpenChange={onOpenChange}
    />
  )
}

function TenantLifecycleDialogInner({
  open,
  tenant,
  onOpenChange,
}: {
  open: boolean
  tenant: TenantPublic
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const clearSession = useAuthStore((s) => s.clearSession)
  const resetContext = useContextStore((s) => s.resetContext)

  const allowedActions = useMemo(
    () => getAllowedLifecycleActions(tenant.lifecycle_status),
    [tenant.lifecycle_status],
  )
  const [action, setAction] = useState<TenantLifecycleAction | ''>(
    allowedActions[0] ?? '',
  )
  const [frozenReason, setFrozenReason] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [archiveConfirmCode, setArchiveConfirmCode] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const isCurrentTenant = tenant.id === currentTenantId
  const mutation = useMutation({
    mutationFn: () => {
      if (!action) throw new Error('No lifecycle action')
      return operateTenantLifecycle(tenant.id, {
        action,
        frozen_reason: action === 'freeze' ? frozenReason.trim() : undefined,
        service_expires_at:
          action === 'renew' ? localDatetimeToIso(expiresAt) : undefined,
      })
    },
    onSuccess: async (updated) => {
      if ((action === 'freeze' || action === 'archive') && isCurrentTenant) {
        clearSession()
        resetContext()
        queryClient.clear()
        onOpenChange(false)
        await navigate({
          to: '/auth/login',
          search: { reason: 'session_expired', redirect: undefined },
          replace: true,
        })
        return
      }
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, 'global', null, 'platform-tenants'),
      })
      toast.success(
        t('tenants.lifecycle.success', {
          status: t(`tenant.status.${updated.lifecycle_status ?? 'formal'}`),
        }),
      )
      onOpenChange(false)
    },
    onError: (err) => setFormError(getGovernanceErrorMessage(err, t)),
  })

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    setFormError(null)
    if (!action) return
    if (action === 'freeze' && !frozenReason.trim()) {
      setFormError(t('tenants.lifecycle.frozenReasonPlaceholder'))
      return
    }
    if (action === 'renew' && !localDatetimeToIso(expiresAt)) {
      setFormError(t('tenants.lifecycle.newExpiresAt'))
      return
    }
    if (action === 'archive' && archiveConfirmCode.trim() !== tenant.code) {
      setFormError(
        t('tenants.lifecycle.archiveConfirmLabel', { code: tenant.code }),
      )
      return
    }
    mutation.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !mutation.isPending && onOpenChange(next)}
    >
      <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>
            {t('tenants.lifecycle.title')} · {tenant.name}
          </DialogTitle>
          <DialogDescription>
            {t('tenants.lifecycle.desc', {
              status: t(`tenant.status.${tenant.lifecycle_status ?? 'formal'}`),
            })}
          </DialogDescription>
        </DialogHeader>

        {allowedActions.length === 0 ? (
          <Alert>
            <AlertDescription>
              {t('tenants.lifecycle.archivedTerminal')}
            </AlertDescription>
          </Alert>
        ) : (
          <form onSubmit={handleSubmit} className='space-y-4'>
            {formError && (
              <Alert variant='destructive' role='alert'>
                <AlertCircle className='size-4' aria-hidden='true' />
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}

            <div className='space-y-1.5'>
              <Label htmlFor='lifecycle-action-select'>
                {t('tenants.lifecycle.action')}
              </Label>
              <Select
                value={action}
                onValueChange={(v) => {
                  setAction(v as TenantLifecycleAction)
                  setFormError(null)
                }}
                disabled={mutation.isPending}
              >
                <SelectTrigger id='lifecycle-action-select'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {allowedActions.map((act) => (
                    <SelectItem key={act} value={act}>
                      {t(`tenants.lifecycle.${act}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {action === 'freeze' && (
              <>
                <Alert variant='destructive'>
                  <AlertTriangle className='size-4' aria-hidden='true' />
                  <AlertDescription className='space-y-1 text-xs'>
                    <p>{t('tenants.lifecycle.freezeWarning')}</p>
                    {isCurrentTenant && (
                      <p className='font-semibold'>
                        {t('tenants.lifecycle.selfFreezeWarning')}
                      </p>
                    )}
                  </AlertDescription>
                </Alert>
                <div className='space-y-1.5'>
                  <Label htmlFor='freeze-reason'>
                    {t('tenants.lifecycle.frozenReason')} *
                  </Label>
                  <Textarea
                    id='freeze-reason'
                    required
                    rows={2}
                    value={frozenReason}
                    onChange={(e) => setFrozenReason(e.target.value)}
                    placeholder={t('tenants.lifecycle.frozenReasonPlaceholder')}
                    disabled={mutation.isPending}
                  />
                </div>
              </>
            )}

            {action === 'unfreeze' && (
              <Alert>
                <AlertDescription className='text-xs'>
                  {t('tenants.lifecycle.unfreezeNote')}
                </AlertDescription>
              </Alert>
            )}

            {action === 'renew' && (
              <div className='space-y-1.5'>
                <Label htmlFor='renew-expires-at'>
                  {t('tenants.lifecycle.newExpiresAt')} *
                </Label>
                <Input
                  id='renew-expires-at'
                  type='datetime-local'
                  required
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  disabled={mutation.isPending}
                />
              </div>
            )}

            {action === 'archive' && (
              <>
                <Alert variant='destructive'>
                  <AlertTriangle className='size-4' aria-hidden='true' />
                  <AlertDescription className='space-y-1 text-xs'>
                    <p>{t('tenants.lifecycle.archiveWarning')}</p>
                    {isCurrentTenant && (
                      <p className='font-semibold'>
                        {t('tenants.lifecycle.selfFreezeWarning')}
                      </p>
                    )}
                  </AlertDescription>
                </Alert>
                <div className='space-y-1.5'>
                  <Label htmlFor='archive-confirm-code'>
                    {t('tenants.lifecycle.archiveConfirmLabel', {
                      code: tenant.code,
                    })}
                  </Label>
                  <Input
                    id='archive-confirm-code'
                    value={archiveConfirmCode}
                    onChange={(e) => setArchiveConfirmCode(e.target.value)}
                    placeholder={tenant.code}
                    className='font-mono'
                    disabled={mutation.isPending}
                  />
                </div>
              </>
            )}

            <DialogFooter>
              <Button
                type='button'
                variant='outline'
                disabled={mutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type='submit'
                variant={
                  action === 'freeze' || action === 'archive'
                    ? 'destructive'
                    : 'default'
                }
                disabled={
                  mutation.isPending ||
                  (action === 'archive' &&
                    archiveConfirmCode.trim() !== tenant.code)
                }
              >
                {mutation.isPending && (
                  <Loader2
                    className='me-1.5 size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {t('common.confirm')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function QuotaMeter({
  label,
  usedText,
  limitText,
  percent,
}: {
  label: string
  usedText: string
  limitText: string
  percent: number | null
}) {
  const barColor =
    percent == null
      ? 'bg-primary'
      : percent >= 100
        ? 'bg-destructive'
        : percent >= 80
          ? 'bg-amber-500'
          : 'bg-emerald-500'

  return (
    <div className='space-y-1.5'>
      <div className='flex items-center justify-between text-xs'>
        <span className='font-medium'>{label}</span>
        <span className='text-muted-foreground tabular-nums'>
          {usedText} / {limitText}
          {percent != null ? ` (${percent}%)` : ''}
        </span>
      </div>
      <div
        role='progressbar'
        aria-label={label}
        aria-valuenow={percent ?? 0}
        aria-valuemin={0}
        aria-valuemax={100}
        className='h-2 w-full overflow-hidden rounded-full bg-muted'
      >
        <div
          className={cn('h-full transition-all', barColor)}
          style={{ width: `${percent ?? 12}%` }}
        />
      </div>
    </div>
  )
}

export function TenantUsageDialog({
  open,
  tenant,
  onOpenChange,
}: {
  open: boolean
  tenant: TenantPublic | null
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  const actorId = useAuthStore((s) => s.user?.id)

  const usageQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-tenant-usage',
      tenant?.id,
    ),
    queryFn: () => getTenantUsage(tenant!.id),
    enabled: Boolean(open && tenant?.id),
  })

  if (!tenant) return null

  const usage = usageQuery.data

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle className='flex flex-wrap items-center gap-2'>
            <span>{tenant.name}</span>
            <Badge variant='outline' className='font-mono text-xs'>
              {tenant.code}
            </Badge>
            <LifecycleBadge status={tenant.lifecycle_status} />
          </DialogTitle>
          <DialogDescription>
            {t('tenants.usage.title')} · {tenant.plan_name ?? '—'}
          </DialogDescription>
        </DialogHeader>

        <div className='space-y-5'>
          {usageQuery.isLoading ? (
            <div className='space-y-3 py-2 text-xs text-muted-foreground'>
              {t('common.loading')}
            </div>
          ) : usageQuery.isError ? (
            <Alert variant='destructive' role='alert'>
              <AlertDescription className='flex items-center justify-between gap-2'>
                <span>{getGovernanceErrorMessage(usageQuery.error, t)}</span>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => void usageQuery.refetch()}
                >
                  <RefreshCw className='me-1 size-3' aria-hidden='true' />
                  {t('common.retry')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : usage ? (
            <div className='space-y-3 rounded-lg border p-4'>
              <QuotaMeter
                label={t('tenants.usage.members')}
                usedText={String(usage.members)}
                limitText={
                  usage.plan.max_members != null
                    ? String(usage.plan.max_members)
                    : t('tenants.common.unlimited')
                }
                percent={computeQuotaPercent(
                  usage.members,
                  usage.plan.max_members,
                )}
              />
              <QuotaMeter
                label={t('tenants.usage.files')}
                usedText={String(usage.file_assets)}
                limitText={
                  usage.plan.max_file_assets != null
                    ? String(usage.plan.max_file_assets)
                    : t('tenants.common.unlimited')
                }
                percent={computeQuotaPercent(
                  usage.file_assets,
                  usage.plan.max_file_assets,
                )}
              />
              <QuotaMeter
                label={t('tenants.usage.storage')}
                usedText={formatBytes(usage.storage_bytes)}
                limitText={
                  usage.plan.max_storage_bytes != null
                    ? formatBytes(usage.plan.max_storage_bytes)
                    : t('tenants.common.unlimited')
                }
                percent={computeQuotaPercent(
                  usage.storage_bytes,
                  usage.plan.max_storage_bytes,
                )}
              />
            </div>
          ) : null}

          <div className='grid gap-2 rounded-lg border bg-muted/20 p-4 text-xs sm:grid-cols-2'>
            <div>
              <span className='text-muted-foreground'>
                {t('tenants.form.template')}：
              </span>
              <span className='font-medium'>
                {tenant.initialization_template_name ?? '—'}
              </span>
            </div>
            <div>
              <span className='text-muted-foreground'>
                {t('tenants.form.contactName')}：
              </span>
              <span className='font-medium'>{tenant.contact_name || '—'}</span>
            </div>
            <div>
              <span className='text-muted-foreground'>
                {t('tenants.form.contactMobile')}：
              </span>
              <span className='font-medium'>{tenant.contact_mobile || '—'}</span>
            </div>
            <div>
              <span className='text-muted-foreground'>
                {t('tenants.form.ownerName')}：
              </span>
              <span className='font-medium'>{tenant.owner_name || '—'}</span>
            </div>
            <div>
              <span className='text-muted-foreground'>
                {t('tenants.form.effectiveAt')}：
              </span>
              <span className='font-medium'>
                {formatShortDate(tenant.effective_at)}
              </span>
            </div>
            <div>
              <span className='text-muted-foreground'>
                {t('tenants.form.serviceExpiresAt')}：
              </span>
              <span className='font-medium'>
                {formatShortDate(tenant.service_expires_at ?? tenant.trial_ends_at)}
              </span>
            </div>
          </div>
        </div>

        <DialogFooter className='gap-2'>
          <Button asChild variant='outline'>
            <Link
              to='/tenants/modules'
              search={{ tab: 'tenants', tenant_id: tenant.id }}
              onClick={() => onOpenChange(false)}
            >
              {t('tenants.list.actionModules')}
              <ArrowUpRight className='ms-1 size-4' aria-hidden='true' />
            </Link>
          </Button>
          <Button type='button' onClick={() => onOpenChange(false)}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SyncMenusPromptDialog({
  tenant,
  onClose,
}: {
  tenant: TenantPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const syncMutation = useMutation({
    mutationFn: () => syncTenantMenus(tenant!.id),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(actorId, currentTenantId, null, 'menus-me'),
      })
      toast.success(
        t('tenants.list.syncResult', {
          success: res.success_count ?? 1,
          skipped: res.skipped_count ?? 0,
          failed: res.failed_count ?? 0,
        }),
      )
      onClose()
    },
    onError: (err) => toast.error(getGovernanceErrorMessage(err, t)),
  })

  if (!tenant) return null

  return (
    <Dialog open={Boolean(tenant)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{t('tenants.list.actionSyncMenus')}</DialogTitle>
          <DialogDescription>
            {t('tenants.form.planChangedSyncHint')}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type='button' variant='outline' onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type='button'
            disabled={syncMutation.isPending}
            onClick={() => syncMutation.mutate()}
          >
            {syncMutation.isPending && (
              <Loader2 className='me-1.5 size-4 animate-spin' aria-hidden='true' />
            )}
            {t('tenants.list.actionSyncMenus')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
