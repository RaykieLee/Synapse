import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Layers,
  Loader2,
  Lock,
  Plus,
  Search,
  ShieldAlert,
  Sliders,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  ModuleDesiredState,
  ModuleEntitlementEffect,
  ModuleObservedState,
  ModuleRegistryPublic,
  TenantModuleEntitlementOverridePublic,
} from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { DataTableSkeletonRows } from '@/components/data-table'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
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
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  listActionCellClass,
  listActionHeaderClass,
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  createTenantModuleOverride,
  deleteTenantModuleOverride,
  listModuleRegistry,
  listTenantModuleAccess,
  listTenantModuleOverrides,
  updateModuleDesiredState,
  updateTenantModulePreference,
} from '@/modules/platform/api/modules'
import { listTenants } from '@/modules/platform/api/tenants'
import {
  formatShortDate,
  getGovernanceErrorMessage,
  getOverrideWindowStatus,
  invalidateActorAccessCaches,
  localDatetimeToIso,
  mergeTenantModulesSearch,
  type TenantModulesSearchParams,
} from './tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  LifecycleBadge,
  PageHeader,
  panelClass,
  SuperuserGuard,
} from './tenant-shared'

const desiredBadgeStyle: Record<ModuleDesiredState, string> = {
  enabled:
    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300',
  disabled:
    'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300',
  uninstall_pending:
    'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300',
}

const observedBadgeStyle: Record<ModuleObservedState, string> = {
  ready:
    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300',
  bundled:
    'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300',
  migrating:
    'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300',
  degraded:
    'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300',
}

export function PlatformModulesPage({
  search,
}: {
  search: TenantModulesSearchParams
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const isSuperuser = Boolean(user?.is_superuser)
  const activeTab = search.tab ?? 'registry'
  const [guideOpen, setGuideOpen] = useState(false)

  const updateSearch = useCallback(
    (next: Partial<TenantModulesSearchParams>) => {
      void navigate({
        to: '/tenants/modules',
        search: (prev) =>
          mergeTenantModulesSearch(prev as TenantModulesSearchParams, next),
        replace: true,
      })
    },
    [navigate],
  )

  return (
    <SuperuserGuard>
      <div className='space-y-6'>
        <PageHeader
          title={t('tenants.modules.title')}
          description={t('tenants.modules.desc')}
        />

        <Collapsible open={guideOpen} onOpenChange={setGuideOpen}>
          <div className={cn(panelClass, 'px-4 py-3')}>
            <CollapsibleTrigger asChild>
              <button
                type='button'
                className='flex w-full items-center justify-between text-left text-sm font-medium'
              >
                <span className='flex items-center gap-2'>
                  <Layers className='size-4 text-primary' aria-hidden='true' />
                  {t('tenants.modules.precedenceTitle')}
                </span>
                <ChevronDown
                  className={cn(
                    'size-4 text-muted-foreground transition-transform',
                    guideOpen && 'rotate-180',
                  )}
                  aria-hidden='true'
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent className='pt-2 text-xs leading-relaxed text-muted-foreground'>
              {t('tenants.modules.precedenceDesc')}
            </CollapsibleContent>
          </div>
        </Collapsible>

        <Tabs
          value={activeTab}
          onValueChange={(nextTab) =>
            updateSearch({
              tab: nextTab === 'tenants' ? 'tenants' : 'registry',
            })
          }
        >
          <TabsList>
            <TabsTrigger value='registry'>
              {t('tenants.modules.tabRegistry')}
            </TabsTrigger>
            <TabsTrigger value='tenants'>
              {t('tenants.modules.tabTenants')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value='registry' className='mt-4'>
            <ModuleRegistryTab enabled={isSuperuser} />
          </TabsContent>

          <TabsContent value='tenants' className='mt-4'>
            <TenantModulesTab
              enabled={isSuperuser}
              selectedTenantId={search.tenant_id}
              onSelectTenant={(tenantId) =>
                updateSearch({ tab: 'tenants', tenant_id: tenantId })
              }
            />
          </TabsContent>
        </Tabs>
      </div>
    </SuperuserGuard>
  )
}

function ModuleRegistryTab({ enabled }: { enabled: boolean }) {
  const { t } = useI18n()
  const actorId = useAuthStore((s) => s.user?.id)
  const [stateTarget, setStateTarget] = useState<ModuleRegistryPublic | null>(
    null,
  )
  const [copiedDigest, setCopiedDigest] = useState<string | null>(null)

  const registryQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-module-registry',
    ),
    queryFn: listModuleRegistry,
    enabled,
  })

  const items = registryQuery.data ?? []

  return (
    <section className={cn(panelClass, 'p-4 sm:p-5')}>
      <div className='space-y-4'>
        {registryQuery.isError && (
          <ErrorBox
            message={getGovernanceErrorMessage(registryQuery.error, t)}
          />
        )}

        <div className='rounded-lg border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('tenants.modules.colCode')}</TableHead>
                <TableHead>{t('tenants.modules.colVersion')}</TableHead>
                <TableHead>{t('tenants.modules.colDesired')}</TableHead>
                <TableHead>{t('tenants.modules.colObserved')}</TableHead>
                <TableHead>{t('tenants.modules.colDigest')}</TableHead>
                <TableHead>{t('tenants.modules.colHealth')}</TableHead>
                <TableHead className={listActionHeaderClass}>
                  {t('tenants.table.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {registryQuery.isLoading ? (
                <DataTableSkeletonRows columnCount={7} rowCount={3} />
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className='p-6'>
                    <EmptyState title={t('tenants.plans.noModules')} />
                  </TableCell>
                </TableRow>
              ) : (
                items.map((mod) => {
                  const isCore = mod.code === 'platform'
                  return (
                    <TableRow key={mod.code} className='group/row'>
                      <TableCell>
                        <div className='flex items-center gap-2'>
                          <span className='font-mono text-sm font-medium'>
                            {mod.code}
                          </span>
                          {isCore && (
                            <Badge variant='secondary' className='text-[10px]'>
                              {t('tenants.modules.coreRequired')}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {mod.version}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={desiredBadgeStyle[mod.desired_state]}
                        >
                          {t(`tenants.modules.state.${mod.desired_state}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={observedBadgeStyle[mod.observed_state]}
                        >
                          {t(`tenants.modules.observed.${mod.observed_state}`)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className='flex items-center gap-1'>
                          <span className='font-mono text-xs text-muted-foreground'>
                            {mod.manifest_digest.slice(0, 14)}…
                          </span>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon'
                            className='size-8'
                            aria-label={t('tenants.modules.copyDigest')}
                            onClick={() => {
                              void navigator.clipboard
                                ?.writeText(mod.manifest_digest)
                                .then(() => {
                                  setCopiedDigest(mod.manifest_digest)
                                  window.setTimeout(
                                    () =>
                                      setCopiedDigest((current) =>
                                        current === mod.manifest_digest
                                          ? null
                                          : current,
                                      ),
                                    1500,
                                  )
                                })
                            }}
                          >
                            {copiedDigest === mod.manifest_digest ? (
                              <Check
                                className='size-4 text-emerald-600'
                                aria-hidden='true'
                              />
                            ) : (
                              <Copy className='size-4' aria-hidden='true' />
                            )}
                          </Button>
                        </div>
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        <p className='font-mono'>
                          {t('tenants.modules.revision', {
                            actual: mod.actual_revision ?? '—',
                            target: mod.target_revision ?? '—',
                          })}
                        </p>
                        {mod.health_details && (
                          <p
                            className='max-w-48 truncate'
                            title={mod.health_details}
                          >
                            {mod.health_details}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          <ListIconAction
                            label={t('tenants.modules.changeState')}
                            disabled={isCore}
                            onClick={() => setStateTarget(mod)}
                          >
                            {isCore ? (
                              <Lock className='size-4' aria-hidden='true' />
                            ) : (
                              <Sliders className='size-4' aria-hidden='true' />
                            )}
                          </ListIconAction>
                        </ListRowActions>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <ChangeDesiredStateDialog
        module={stateTarget}
        onClose={() => setStateTarget(null)}
      />
    </section>
  )
}

function ChangeDesiredStateDialog({
  module,
  onClose,
}: {
  module: ModuleRegistryPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <Dialog
      open={Boolean(module)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            {t('tenants.modules.changeStateTitle', {
              code: module?.code ?? '',
            })}
          </DialogTitle>
        </DialogHeader>
        {module && (
          <ChangeDesiredStateBody
            key={module.code}
            module={module}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ChangeDesiredStateBody({
  module,
  onClose,
}: {
  module: ModuleRegistryPublic
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const [desiredState, setDesiredState] = useState<ModuleDesiredState>(
    module.desired_state,
  )
  const [reason, setReason] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: () =>
      updateModuleDesiredState(module.code, {
        desired_state: desiredState,
        reason: reason.trim() || null,
      }),
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-module-registry',
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-tenant-module-access',
          ),
        }),
        invalidateActorAccessCaches(queryClient, actorId, currentTenantId),
      ])
      toast.success(
        t('tenants.modules.stateUpdated', {
          code: updated.code,
          state: updated.desired_state,
        }),
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getGovernanceErrorMessage(err, t)),
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setErrorMsg(null)
        mutation.mutate()
      }}
      className='space-y-4'
    >
      {errorMsg && <ErrorBox message={errorMsg} />}

      <div className='space-y-1.5'>
        <Label>{t('tenants.modules.colDesired')}</Label>
        <Select
          value={desiredState}
          onValueChange={(v) => setDesiredState(v as ModuleDesiredState)}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value='enabled'>
              {t('tenants.modules.state.enabled')}
            </SelectItem>
            <SelectItem value='disabled'>
              {t('tenants.modules.state.disabled')}
            </SelectItem>
            <SelectItem value='uninstall_pending'>
              {t('tenants.modules.state.uninstall_pending')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {desiredState !== 'enabled' && (
        <Alert variant='destructive'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertDescription>
            {t('tenants.modules.changeStateWarn')}
          </AlertDescription>
        </Alert>
      )}

      <div className='space-y-1.5'>
        <Label htmlFor='mod-state-reason'>{t('tenants.modules.reason')}</Label>
        <Textarea
          id='mod-state-reason'
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('tenants.modules.reasonPlaceholder')}
        />
      </div>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type='submit'
          variant={desiredState !== 'enabled' ? 'destructive' : 'default'}
          disabled={mutation.isPending}
        >
          {mutation.isPending && (
            <Loader2 className='me-1.5 size-4 animate-spin' aria-hidden='true' />
          )}
          {t('common.confirm')}
        </Button>
      </DialogFooter>
    </form>
  )
}

function TenantModulesTab({
  enabled,
  selectedTenantId,
  onSelectTenant,
}: {
  enabled: boolean
  selectedTenantId?: string
  onSelectTenant: (tenantId: string) => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const [tenantFilter, setTenantFilter] = useState('')
  const [overrideOpen, setOverrideOpen] = useState(false)
  const [deleteOverrideTarget, setDeleteOverrideTarget] =
    useState<TenantModuleEntitlementOverridePublic | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const tenantsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-tenants-selector',
    ),
    queryFn: () => listTenants({ page: 1, page_size: 100 }),
    enabled,
    staleTime: 30_000,
  })

  const registryQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-module-registry',
    ),
    queryFn: listModuleRegistry,
    enabled,
  })

  const tenants = useMemo(
    () => tenantsQuery.data?.items ?? [],
    [tenantsQuery.data],
  )
  const effectiveTenantId = useMemo(() => {
    if (selectedTenantId && tenants.some((item) => item.id === selectedTenantId)) {
      return selectedTenantId
    }
    if (currentTenantId && tenants.some((item) => item.id === currentTenantId)) {
      return currentTenantId
    }
    return tenants[0]?.id ?? ''
  }, [selectedTenantId, currentTenantId, tenants])

  const selectedTenant = tenants.find((item) => item.id === effectiveTenantId)
  const filteredTenants = useMemo(() => {
    const q = tenantFilter.trim().toLowerCase()
    if (!q) return tenants
    return tenants.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.id === effectiveTenantId,
    )
  }, [tenants, tenantFilter, effectiveTenantId])

  const accessQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-tenant-module-access',
      effectiveTenantId,
    ),
    queryFn: () => listTenantModuleAccess(effectiveTenantId),
    enabled: enabled && Boolean(effectiveTenantId),
  })

  const overridesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-tenant-module-overrides',
      effectiveTenantId,
    ),
    queryFn: () => listTenantModuleOverrides(effectiveTenantId),
    enabled: enabled && Boolean(effectiveTenantId),
  })

  const preferenceMutation = useMutation({
    mutationFn: ({
      moduleCode,
      isEnabled,
    }: {
      moduleCode: string
      isEnabled: boolean
    }) =>
      updateTenantModulePreference(effectiveTenantId, moduleCode, {
        is_enabled: isEnabled,
      }),
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-tenant-module-access',
            effectiveTenantId,
          ),
        }),
        invalidateActorAccessCaches(queryClient, actorId, currentTenantId),
      ])
      toast.success(
        t('tenants.modules.preferenceUpdated', { code: res.module_code }),
      )
    },
    onError: (err) => setActionError(getGovernanceErrorMessage(err, t)),
  })

  const deleteOverrideMutation = useMutation({
    mutationFn: (overrideId: string) =>
      deleteTenantModuleOverride(effectiveTenantId, overrideId),
    onSuccess: async () => {
      setDeleteOverrideTarget(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-tenant-module-overrides',
            effectiveTenantId,
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-tenant-module-access',
            effectiveTenantId,
          ),
        }),
        invalidateActorAccessCaches(queryClient, actorId, currentTenantId),
      ])
      toast.success(t('tenants.modules.overrideDeleted'))
    },
    onError: (err) => setActionError(getGovernanceErrorMessage(err, t)),
  })

  const nonPlatformModules = useMemo(
    () => (registryQuery.data ?? []).filter((m) => m.code !== 'platform'),
    [registryQuery.data],
  )
  const accessRows = accessQuery.data ?? []
  const overrides = overridesQuery.data ?? []

  return (
    <div className='space-y-6'>
      <section className={cn(panelClass, 'p-4 sm:p-5')}>
        <div className='flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between'>
          <div className='grid flex-1 gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='mod-tenant-filter'>
                {t('tenants.modules.selectTenant')}
              </Label>
              <div className='relative'>
                <Search
                  className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground'
                  aria-hidden='true'
                />
                <Input
                  id='mod-tenant-filter'
                  value={tenantFilter}
                  onChange={(e) => setTenantFilter(e.target.value)}
                  placeholder={t('tenants.modules.tenantSearchPlaceholder')}
                  className='h-9 pl-8'
                />
              </div>
            </div>
            <div className='space-y-1.5'>
              <Label>{t('tenants.list.colTenant')}</Label>
              <Select
                value={effectiveTenantId}
                disabled={tenants.length === 0}
                onValueChange={onSelectTenant}
              >
                <SelectTrigger className='h-9'>
                  <SelectValue placeholder={t('tenants.modules.noTenants')} />
                </SelectTrigger>
                <SelectContent>
                  {filteredTenants.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name} ({item.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {selectedTenant && (
            <div className='flex flex-wrap items-center gap-2'>
              <LifecycleBadge status={selectedTenant.lifecycle_status} />
              {selectedTenant.plan_name && (
                <Badge variant='outline'>{selectedTenant.plan_name}</Badge>
              )}
            </div>
          )}
        </div>
      </section>

      {actionError && <ErrorBox message={actionError} />}

      {!effectiveTenantId ? (
        <section className={cn(panelClass, 'p-6')}>
          <EmptyState title={t('tenants.modules.noTenants')} />
        </section>
      ) : (
        <>
          <section className={cn(panelClass, 'p-4 sm:p-5')}>
            <div className='mb-4 flex items-center justify-between gap-2'>
              <h2 className='text-base font-semibold'>
                {t('tenants.modules.matrixTitle')}
              </h2>
            </div>

            {accessQuery.isError && (
              <ErrorBox
                message={getGovernanceErrorMessage(accessQuery.error, t)}
              />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('tenants.modules.colCode')}</TableHead>
                    <TableHead>{t('tenants.modules.colPlanEntitled')}</TableHead>
                    <TableHead>{t('tenants.modules.colOverride')}</TableHead>
                    <TableHead>{t('tenants.modules.colPreference')}</TableHead>
                    <TableHead>{t('tenants.modules.colEffective')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accessQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={5} rowCount={3} />
                  ) : accessRows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className='p-6'>
                        <EmptyState title={t('tenants.plans.noModules')} />
                      </TableCell>
                    </TableRow>
                  ) : (
                    accessRows.map((row) => {
                      const isCore = row.module_code === 'platform'
                      const switchDisabled =
                        isCore ||
                        row.active_override_effect === 'revoke' ||
                        (!row.plan_enabled &&
                          row.active_override_effect !== 'grant') ||
                        preferenceMutation.isPending

                      return (
                        <TableRow key={row.module_code}>
                          <TableCell>
                            <div className='space-y-0.5'>
                              <div className='flex items-center gap-1.5'>
                                <span className='font-mono text-sm font-medium'>
                                  {row.module_code}
                                </span>
                                {isCore && (
                                  <Badge
                                    variant='secondary'
                                    className='text-[10px]'
                                  >
                                    {t('tenants.modules.coreRequired')}
                                  </Badge>
                                )}
                              </div>
                              <p className='font-mono text-xs text-muted-foreground'>
                                v{row.version} · {row.desired_state}
                              </p>
                            </div>
                          </TableCell>

                          <TableCell>
                            <Badge
                              variant={
                                row.plan_enabled ? 'outline' : 'secondary'
                              }
                            >
                              {row.plan_enabled
                                ? t('tenants.modules.entitled')
                                : t('tenants.modules.notEntitled')}
                            </Badge>
                          </TableCell>

                          <TableCell>
                            {row.active_override_effect === 'grant' ? (
                              <Badge
                                variant='outline'
                                className='border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                              >
                                {t('tenants.modules.overrideGrant')}
                              </Badge>
                            ) : row.active_override_effect === 'revoke' ? (
                              <Badge
                                variant='outline'
                                className='border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300'
                              >
                                {t('tenants.modules.overrideRevoke')}
                              </Badge>
                            ) : (
                              <span className='text-xs text-muted-foreground'>
                                —
                              </span>
                            )}
                          </TableCell>

                          <TableCell>
                            <div className='flex items-center gap-2'>
                              <Switch
                                checked={isCore ? true : row.preference_enabled}
                                disabled={switchDisabled}
                                aria-label={row.module_code}
                                onCheckedChange={(checked) => {
                                  setActionError(null)
                                  preferenceMutation.mutate({
                                    moduleCode: row.module_code,
                                    isEnabled: checked,
                                  })
                                }}
                              />
                              {switchDisabled && !isCore && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <ShieldAlert
                                      className='size-3.5 text-muted-foreground'
                                      aria-label={t(
                                        'tenants.modules.preferenceRequiresEntitlement',
                                      )}
                                    />
                                  </TooltipTrigger>
                                  <TooltipContent className='max-w-xs'>
                                    {t(
                                      'tenants.modules.preferenceRequiresEntitlement',
                                    )}
                                  </TooltipContent>
                                </Tooltip>
                              )}
                            </div>
                          </TableCell>

                          <TableCell>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <Badge
                                variant='outline'
                                className={cn(
                                  row.effective_allowed
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300',
                                )}
                              >
                                {row.effective_allowed
                                  ? t('tenants.modules.allowed')
                                  : t('tenants.modules.blocked')}
                              </Badge>
                              {row.error_code && (
                                <span className='font-mono text-[11px] text-muted-foreground'>
                                  {row.error_code}
                                </span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          <section className={cn(panelClass, 'p-4 sm:p-5')}>
            <div className='mb-4 flex flex-wrap items-center justify-between gap-2'>
              <h2 className='text-base font-semibold'>
                {t('tenants.modules.overridesTitle')}
              </h2>
              <Button
                type='button'
                size='sm'
                disabled={nonPlatformModules.length === 0}
                onClick={() => setOverrideOpen(true)}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('tenants.modules.createOverride')}
              </Button>
            </div>

            {overridesQuery.isError && (
              <ErrorBox
                message={getGovernanceErrorMessage(overridesQuery.error, t)}
              />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('tenants.modules.overrideModule')}</TableHead>
                    <TableHead>{t('tenants.modules.overrideEffect')}</TableHead>
                    <TableHead>{t('tenants.modules.overrideWindow')}</TableHead>
                    <TableHead>{t('tenants.list.colStatus')}</TableHead>
                    <TableHead>{t('tenants.modules.colReason')}</TableHead>
                    <TableHead className={listActionHeaderClass}>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overridesQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={6} rowCount={3} />
                  ) : overrides.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className='p-6'>
                        <EmptyState title={t('tenants.modules.noOverrides')} />
                      </TableCell>
                    </TableRow>
                  ) : (
                    overrides.map((ov) => {
                      const status = getOverrideWindowStatus(ov)
                      return (
                        <TableRow key={ov.id} className='group/row'>
                          <TableCell className='font-mono text-sm font-medium'>
                            {ov.module_code}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant='outline'
                              className={cn(
                                ov.effect === 'grant'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                  : 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300',
                              )}
                            >
                              {ov.effect === 'grant'
                                ? t('tenants.modules.overrideGrant')
                                : t('tenants.modules.overrideRevoke')}
                            </Badge>
                          </TableCell>
                          <TableCell className='text-xs tabular-nums'>
                            {!ov.starts_at && !ov.ends_at
                              ? t('tenants.modules.overrideAlways')
                              : `${ov.starts_at ? formatShortDate(ov.starts_at) : '—'} ~ ${ov.ends_at ? formatShortDate(ov.ends_at) : '—'}`}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                status === 'active'
                                  ? 'outline'
                                  : 'secondary'
                              }
                              className={cn(
                                status === 'active'
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                  : status === 'scheduled'
                                    ? 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300'
                                    : '',
                              )}
                            >
                              {status === 'active'
                                ? t('tenants.modules.overrideActive')
                                : status === 'scheduled'
                                  ? t('tenants.modules.overrideScheduled')
                                  : t('tenants.modules.overrideExpired')}
                            </Badge>
                          </TableCell>
                          <TableCell className='max-w-xs truncate text-xs text-muted-foreground'>
                            {ov.reason}
                          </TableCell>
                          <TableCell className={listActionCellClass}>
                            <ListRowActions>
                              <ListRowActionMenu
                                label={t('tenants.table.actions')}
                              >
                                <DropdownMenuItem
                                  variant='destructive'
                                  onClick={() => setDeleteOverrideTarget(ov)}
                                >
                                  <Trash2
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                  {t('tenants.common.delete')}
                                </DropdownMenuItem>
                              </ListRowActionMenu>
                            </ListRowActions>
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </section>

          <CreateOverrideDialog
            open={overrideOpen}
            tenantId={effectiveTenantId}
            modules={nonPlatformModules}
            onOpenChange={setOverrideOpen}
          />

          <AlertDialog
            open={Boolean(deleteOverrideTarget)}
            onOpenChange={(open) => {
              if (!open) setDeleteOverrideTarget(null)
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t('tenants.modules.revokeOverrideConfirm')}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t('tenants.modules.revokeOverrideDesc')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
                  disabled={deleteOverrideMutation.isPending}
                  onClick={() => {
                    if (deleteOverrideTarget) {
                      deleteOverrideMutation.mutate(deleteOverrideTarget.id)
                    }
                  }}
                >
                  {deleteOverrideMutation.isPending
                    ? t('tenants.common.deleting')
                    : t('tenants.common.delete')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </div>
  )
}

function CreateOverrideDialog({
  open,
  tenantId,
  modules,
  onOpenChange,
}: {
  open: boolean
  tenantId: string
  modules: ModuleRegistryPublic[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('tenants.modules.createOverrideTitle')}</DialogTitle>
          <DialogDescription>
            {t('tenants.modules.createOverrideDesc')}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <CreateOverrideBody
            key={`${tenantId}-${modules[0]?.code ?? 'none'}`}
            tenantId={tenantId}
            modules={modules}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CreateOverrideBody({
  tenantId,
  modules,
  onClose,
}: {
  tenantId: string
  modules: ModuleRegistryPublic[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const [moduleCode, setModuleCode] = useState(modules[0]?.code ?? '')
  const [effect, setEffect] = useState<ModuleEntitlementEffect>('grant')
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [reason, setReason] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: () =>
      createTenantModuleOverride(tenantId, moduleCode, {
        effect,
        starts_at: localDatetimeToIso(startsAt),
        ends_at: localDatetimeToIso(endsAt),
        reason: reason.trim(),
      }),
    onSuccess: async (created) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-tenant-module-overrides',
            tenantId,
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-tenant-module-access',
            tenantId,
          ),
        }),
        invalidateActorAccessCaches(queryClient, actorId, currentTenantId),
      ])
      toast.success(
        t('tenants.modules.overrideCreated', { code: created.module_code }),
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getGovernanceErrorMessage(err, t)),
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMsg(null)
    if (!reason.trim()) {
      setErrorMsg(t('tenants.modules.overrideReasonRequired'))
      return
    }
    const startsIso = localDatetimeToIso(startsAt)
    const endsIso = localDatetimeToIso(endsAt)
    if (startsIso && endsIso && Date.parse(endsIso) <= Date.parse(startsIso)) {
      setErrorMsg(t('tenants.modules.overrideTimeInvalid'))
      return
    }
    mutation.mutate()
  }

  return (
    <form onSubmit={handleSubmit} className='space-y-4'>
      {errorMsg && <ErrorBox message={errorMsg} />}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label>{t('tenants.modules.overrideModule')}</Label>
          <Select value={moduleCode} onValueChange={setModuleCode}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {modules.map((mod) => (
                <SelectItem key={mod.code} value={mod.code}>
                  {mod.code} (v{mod.version})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className='space-y-1.5'>
          <Label>{t('tenants.modules.overrideEffect')}</Label>
          <Select
            value={effect}
            onValueChange={(v) => setEffect(v as ModuleEntitlementEffect)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='grant'>
                {t('tenants.modules.overrideGrant')}
              </SelectItem>
              <SelectItem value='revoke'>
                {t('tenants.modules.overrideRevoke')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='ov-starts'>
            {t('tenants.modules.overrideStartsAt')}
          </Label>
          <Input
            id='ov-starts'
            type='datetime-local'
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='ov-ends'>
            {t('tenants.modules.overrideEndsAt')}
          </Label>
          <Input
            id='ov-ends'
            type='datetime-local'
            value={endsAt}
            onChange={(e) => setEndsAt(e.target.value)}
          />
        </div>
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='ov-reason'>
          {t('tenants.modules.overrideReason')} *
        </Label>
        <Textarea
          id='ov-reason'
          required
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('tenants.modules.overrideReasonPlaceholder')}
        />
      </div>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type='submit'
          disabled={!moduleCode || mutation.isPending}
        >
          {mutation.isPending && (
            <Loader2 className='me-1.5 size-4 animate-spin' aria-hidden='true' />
          )}
          {t('tenants.common.create')}
        </Button>
      </DialogFooter>
    </form>
  )
}
