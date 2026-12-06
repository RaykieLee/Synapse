import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  CheckCircle2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  TenantInitializationTemplateCreate,
  TenantInitializationTemplatePublic,
  TenantInitializationTemplateUpdate,
} from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import {
  DataTableSkeletonRows,
  SortableTableHead,
  sortRows,
  type TableSortState,
} from '@/components/data-table'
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  createTenantTemplate,
  deleteTenantTemplate,
  listTenantTemplates,
  updateTenantTemplate,
} from '@/modules/platform/api/tenants'
import {
  getGovernanceErrorMessage,
  mergeTenantTemplatesSearch,
  type TenantTemplatesSearchParams,
} from './tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  FacetFilter,
  PageHeader,
  panelClass,
  SuperuserGuard,
  TablePager,
} from './tenant-shared'

const SEED_ITEMS = [
  { key: 'seed_posts', labelKey: 'tenants.templates.seedPosts' },
  { key: 'seed_dictionaries', labelKey: 'tenants.templates.seedDictionaries' },
  { key: 'seed_settings', labelKey: 'tenants.templates.seedSettings' },
  {
    key: 'seed_storage_channels',
    labelKey: 'tenants.templates.seedStorageChannels',
  },
  {
    key: 'seed_message_templates',
    labelKey: 'tenants.templates.seedMessageTemplates',
  },
  { key: 'seed_sms_channels', labelKey: 'tenants.templates.seedSmsChannels' },
  { key: 'seed_mail_accounts', labelKey: 'tenants.templates.seedMailAccounts' },
] as const

type SeedKey = (typeof SEED_ITEMS)[number]['key']

export function TenantTemplatesPage({
  search,
}: {
  search: TenantTemplatesSearchParams
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const actorId = user?.id
  const isSuperuser = Boolean(user?.is_superuser)

  const page = search.page ?? 1
  const pageSize = search.page_size ?? 20
  const keyword = search.keyword ?? ''

  const [searchInput, setSearchInput] = useState(keyword)
  const [lastSyncedKeyword, setLastSyncedKeyword] = useState(keyword)
  if (keyword !== lastSyncedKeyword) {
    setLastSyncedKeyword(keyword)
    setSearchInput(keyword)
  }

  const updateSearch = useCallback(
    (next: Partial<TenantTemplatesSearchParams>) => {
      void navigate({
        to: '/tenants/templates',
        search: (prev) =>
          mergeTenantTemplatesSearch(prev as TenantTemplatesSearchParams, next),
        replace: true,
      })
    },
    [navigate],
  )

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === keyword) return
    const timer = window.setTimeout(() => {
      updateSearch({ keyword: trimmed || undefined, page: 1 })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, keyword, updateSearch])

  const [sorting, setSorting] = useState<TableSortState>(null)
  const [formState, setFormState] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    template?: TenantInitializationTemplatePublic | null
  }>({ open: false, mode: 'create', template: null })
  const [deleteTarget, setDeleteTarget] =
    useState<TenantInitializationTemplatePublic | null>(null)

  const templatesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      'global',
      null,
      'platform-templates',
      search,
    ),
    queryFn: () =>
      listTenantTemplates({
        page: search.page ?? 1,
        page_size: search.page_size ?? 20,
        keyword: search.keyword,
        is_active: search.is_active,
      }),
    enabled: isSuperuser,
  })

  const deleteMutation = useMutation({
    mutationFn: (templateId: string) => deleteTenantTemplate(templateId),
    onSuccess: async () => {
      const deletedName = deleteTarget?.name ?? ''
      setDeleteTarget(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-templates',
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-templates-simple',
          ),
        }),
      ])
      toast.success(t('tenants.templates.deletedToast', { name: deletedName }))
    },
    onError: (err) => toast.error(getGovernanceErrorMessage(err, t)),
  })

  const total = templatesQuery.data?.total ?? 0
  const rows = useMemo(
    () =>
      sortRows(templatesQuery.data?.items ?? [], sorting, (row, key) => {
        if (key === 'name') return row.name
        return ''
      }),
    [templatesQuery.data?.items, sorting],
  )

  const hasFilters = Boolean(search.keyword || search.is_active !== undefined)

  return (
    <SuperuserGuard>
      <div className='space-y-6'>
        <PageHeader
          title={t('tenants.templates.title')}
          description={t('tenants.templates.desc')}
          actions={
            <Button
              type='button'
              onClick={() =>
                setFormState({ open: true, mode: 'create', template: null })
              }
            >
              <Plus className='size-4' aria-hidden='true' />
              {t('tenants.templates.createButton')}
            </Button>
          }
        />

        <section className={cn(panelClass, 'p-4 sm:p-5')}>
          <div className='space-y-4'>
            <div className='flex flex-wrap items-center gap-2'>
              <div className='relative w-full sm:w-64'>
                <Search
                  className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground'
                  aria-hidden='true'
                />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t('tenants.templates.searchPlaceholder')}
                  aria-label={t('tenants.templates.searchPlaceholder')}
                  className='h-8 pl-8'
                />
              </div>

              <FacetFilter
                title={t('tenants.plans.filterActive')}
                value={
                  search.is_active === undefined ? '' : String(search.is_active)
                }
                options={[
                  { value: 'true', label: t('tenants.common.enabled') },
                  { value: 'false', label: t('tenants.common.disabled') },
                ]}
                onChange={(val) =>
                  updateSearch({
                    is_active: val === '' ? undefined : val === 'true',
                    page: 1,
                  })
                }
              />

              {hasFilters && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-8 px-2 text-xs'
                  onClick={() => {
                    setSearchInput('')
                    updateSearch({
                      keyword: undefined,
                      is_active: undefined,
                      page: 1,
                    })
                  }}
                >
                  <X className='size-3.5' aria-hidden='true' />
                  {t('tenants.table.resetFilters')}
                </Button>
              )}
            </div>

            {templatesQuery.isError && (
              <ErrorBox
                message={getGovernanceErrorMessage(templatesQuery.error, t)}
              />
            )}

            <div className='rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableTableHead
                      label={t('tenants.templates.colTemplate')}
                      sortKey='name'
                      sorting={sorting}
                      onSortingChange={setSorting}
                    />
                    <TableHead>{t('tenants.templates.colRootDept')}</TableHead>
                    <TableHead>
                      {t('tenants.templates.colWorkspaceSeed')}
                    </TableHead>
                    <TableHead>{t('tenants.templates.colSeeds')}</TableHead>
                    <TableHead>{t('tenants.list.colStatus')}</TableHead>
                    <TableHead className='text-end'>
                      {t('tenants.table.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {templatesQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={6} rowCount={4} />
                  ) : total > 0 && rows.length === 0 && page > 1 ? (
                    <TableRow>
                      <TableCell colSpan={6} className='p-6'>
                        <EmptyState
                          title={t('tenants.table.outOfRange')}
                          action={
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              onClick={() => updateSearch({ page: 1 })}
                            >
                              {t('tenants.table.goFirstPage')}
                            </Button>
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className='p-6'>
                        <EmptyState
                          title={
                            hasFilters
                              ? t('tenants.table.emptyFiltered')
                              : t('tenants.table.emptyData')
                          }
                          action={
                            hasFilters ? (
                              <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                onClick={() => {
                                  setSearchInput('')
                                  updateSearch({
                                    keyword: undefined,
                                    is_active: undefined,
                                    page: 1,
                                  })
                                }}
                              >
                                {t('tenants.table.resetFilters')}
                              </Button>
                            ) : undefined
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((tpl) => {
                      const isLocked = Boolean(tpl.is_default)
                      const enabledSeedItems = SEED_ITEMS.filter((s) =>
                        Boolean(tpl[s.key]),
                      )

                      return (
                        <TableRow key={tpl.id}>
                          <TableCell className='min-w-48'>
                            <div className='space-y-0.5'>
                              <div className='flex flex-wrap items-center gap-1.5'>
                                <span className='font-medium'>{tpl.name}</span>
                                {tpl.is_default && (
                                  <Badge
                                    variant='secondary'
                                    className='h-5 px-1.5 text-[10px]'
                                  >
                                    {t('common.default')}
                                  </Badge>
                                )}
                              </div>
                              <p className='font-mono text-xs text-muted-foreground'>
                                {tpl.code}
                              </p>
                              {tpl.description && (
                                <p className='max-w-xs truncate text-xs text-muted-foreground'>
                                  {tpl.description}
                                </p>
                              )}
                            </div>
                          </TableCell>

                          <TableCell className='text-xs'>
                            <p className='font-medium'>
                              {tpl.root_department_name || '—'}
                            </p>
                            <p className='font-mono text-muted-foreground'>
                              {tpl.root_department_code || '—'}
                            </p>
                          </TableCell>

                          <TableCell>
                            {tpl.seed_default_workspace !== false ? (
                              <Badge
                                variant='outline'
                                className='gap-1 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                              >
                                <Sparkles
                                  className='size-3'
                                  aria-hidden='true'
                                />
                                {t('tenants.templates.workspaceSeedOn')}
                              </Badge>
                            ) : (
                              <Badge variant='secondary'>
                                {t('tenants.templates.workspaceSeedOff')}
                              </Badge>
                            )}
                          </TableCell>

                          <TableCell className='min-w-44'>
                            <div className='space-y-1'>
                              <p className='text-xs font-medium'>
                                {t('tenants.templates.seedCount', {
                                  enabled: enabledSeedItems.length,
                                  total: SEED_ITEMS.length,
                                })}
                              </p>
                              <div className='flex flex-wrap gap-1'>
                                {enabledSeedItems.slice(0, 3).map((item) => (
                                  <Badge
                                    key={item.key}
                                    variant='secondary'
                                    className='h-5 px-1.5 text-[10px] font-normal'
                                  >
                                    {t(item.labelKey)}
                                  </Badge>
                                ))}
                                {enabledSeedItems.length > 3 && (
                                  <Badge
                                    variant='outline'
                                    className='h-5 px-1.5 text-[10px] font-normal'
                                  >
                                    +{enabledSeedItems.length - 3}
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </TableCell>

                          <TableCell>
                            <Badge
                              variant={
                                tpl.is_active !== false
                                  ? 'outline'
                                  : 'secondary'
                              }
                              className={cn(
                                tpl.is_active !== false
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                                  : '',
                              )}
                            >
                              {tpl.is_active !== false
                                ? t('tenants.common.enabled')
                                : t('tenants.common.disabled')}
                            </Badge>
                          </TableCell>

                          <TableCell className='text-end'>
                            <div className='inline-flex items-center justify-end gap-1'>
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                onClick={() =>
                                  setFormState({
                                    open: true,
                                    mode: 'edit',
                                    template: tpl,
                                  })
                                }
                              >
                                <Pencil
                                  className='me-1 size-3.5'
                                  aria-hidden='true'
                                />
                                {t('tenants.common.edit')}
                              </Button>

                              {isLocked ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className='inline-flex size-8 items-center justify-center text-muted-foreground'>
                                      <Lock
                                        className='size-3.5'
                                        aria-label={t(
                                          'tenants.templates.defaultLockedHint',
                                        )}
                                      />
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent className='max-w-xs'>
                                    {t('tenants.templates.defaultLockedHint')}
                                  </TooltipContent>
                                </Tooltip>
                              ) : (
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon'
                                  className='size-8 text-destructive hover:text-destructive'
                                  aria-label={t('tenants.common.delete')}
                                  onClick={() => setDeleteTarget(tpl)}
                                >
                                  <Trash2
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                </Button>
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

            <TablePager
              page={page}
              pageSize={pageSize}
              total={total}
              disabled={templatesQuery.isFetching}
              onPageChange={(nextPage) => updateSearch({ page: nextPage })}
              onPageSizeChange={(nextSize) =>
                updateSearch({ page_size: nextSize, page: 1 })
              }
            />
          </div>
        </section>

        <TemplateFormDialog
          open={formState.open}
          mode={formState.mode}
          template={formState.template}
          onOpenChange={(open) =>
            setFormState((prev) => ({ ...prev, open }))
          }
        />

        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('tenants.templates.deleteConfirmTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('tenants.templates.deleteConfirmDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
                disabled={deleteMutation.isPending}
                onClick={() => {
                  if (deleteTarget) {
                    deleteMutation.mutate(deleteTarget.id)
                  }
                }}
              >
                {deleteMutation.isPending
                  ? t('tenants.common.deleting')
                  : t('tenants.common.delete')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </SuperuserGuard>
  )
}

function TemplateFormDialog({
  open,
  mode,
  template,
  onOpenChange,
}: {
  open: boolean
  mode: 'create' | 'edit'
  template?: TenantInitializationTemplatePublic | null
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create'
              ? t('tenants.templates.createTitle')
              : t('tenants.templates.editTitle')}
          </DialogTitle>
          <DialogDescription>
            {t('tenants.templates.formDesc')}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <TemplateFormBody
            key={`${mode}-${template?.id ?? 'new'}`}
            mode={mode}
            template={template}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function TemplateFormBody({
  mode,
  template,
  onClose,
}: {
  mode: 'create' | 'edit'
  template?: TenantInitializationTemplatePublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const isDefaultLocked = mode === 'edit' && Boolean(template?.is_default)

  const [code, setCode] = useState(
    mode === 'edit' ? (template?.code ?? '') : '',
  )
  const [name, setName] = useState(
    mode === 'edit' ? (template?.name ?? '') : '',
  )
  const [description, setDescription] = useState(
    mode === 'edit' ? (template?.description ?? '') : '',
  )
  const [rootDeptCode, setRootDeptCode] = useState(
    mode === 'edit' ? (template?.root_department_code ?? 'root') : 'root',
  )
  const [rootDeptName, setRootDeptName] = useState(
    mode === 'edit' ? (template?.root_department_name ?? '总部') : '总部',
  )
  const [seedDefaultWorkspace, setSeedDefaultWorkspace] = useState(
    mode === 'edit' ? template?.seed_default_workspace !== false : true,
  )
  const [seeds, setSeeds] = useState<Record<SeedKey, boolean>>(() => ({
    seed_posts: mode === 'edit' ? Boolean(template?.seed_posts ?? true) : true,
    seed_dictionaries:
      mode === 'edit' ? Boolean(template?.seed_dictionaries ?? true) : true,
    seed_settings:
      mode === 'edit' ? Boolean(template?.seed_settings ?? true) : true,
    seed_storage_channels:
      mode === 'edit'
        ? Boolean(template?.seed_storage_channels ?? true)
        : true,
    seed_message_templates:
      mode === 'edit'
        ? Boolean(template?.seed_message_templates ?? true)
        : true,
    seed_sms_channels:
      mode === 'edit' ? Boolean(template?.seed_sms_channels ?? true) : true,
    seed_mail_accounts:
      mode === 'edit' ? Boolean(template?.seed_mail_accounts ?? true) : true,
  }))
  const [isDefault, setIsDefault] = useState(
    mode === 'edit' ? Boolean(template?.is_default) : false,
  )
  const [isActive, setIsActive] = useState(
    mode === 'edit' ? template?.is_active !== false : true,
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (mode === 'create') {
        const payload: TenantInitializationTemplateCreate = {
          code: code.trim(),
          name: name.trim(),
          description: description.trim() || null,
          root_department_code: rootDeptCode.trim() || 'root',
          root_department_name: rootDeptName.trim() || '总部',
          seed_default_workspace: seedDefaultWorkspace,
          ...seeds,
          is_default: isDefault,
          is_active: isActive,
        }
        return createTenantTemplate(payload)
      }
      const payload: TenantInitializationTemplateUpdate = {
        code: code.trim(),
        name: name.trim(),
        description: description.trim() || null,
        root_department_code: rootDeptCode.trim() || 'root',
        root_department_name: rootDeptName.trim() || '总部',
        seed_default_workspace: seedDefaultWorkspace,
        ...seeds,
        is_default: isDefaultLocked ? template?.is_default : isDefault,
        is_active: isDefaultLocked ? template?.is_active : isActive,
      }
      return updateTenantTemplate(template!.id, payload)
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-templates',
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            'global',
            null,
            'platform-templates-simple',
          ),
        }),
      ])
      toast.success(
        mode === 'create'
          ? t('tenants.templates.createdToast', { name: saved.name })
          : t('tenants.templates.updatedToast', { name: saved.name }),
      )
      onClose()
    },
    onError: (err) => setErrorMsg(getGovernanceErrorMessage(err, t)),
  })

  const setAllSeeds = (val: boolean) => {
    setSeeds({
      seed_posts: val,
      seed_dictionaries: val,
      seed_settings: val,
      seed_storage_channels: val,
      seed_message_templates: val,
      seed_sms_channels: val,
      seed_mail_accounts: val,
    })
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setErrorMsg(null)
        saveMutation.mutate()
      }}
      className='space-y-4'
    >
      {errorMsg && <ErrorBox message={errorMsg} />}

      {isDefaultLocked && (
        <Alert>
          <Lock className='size-4' aria-hidden='true' />
          <AlertDescription>
            {t('tenants.templates.defaultLockedHint')}
          </AlertDescription>
        </Alert>
      )}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='tpl-code'>
            {t('tenants.templates.colTemplate')} Code *
          </Label>
          <Input
            id='tpl-code'
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder='enterprise-default'
            className='font-mono'
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='tpl-name'>
            {t('tenants.templates.colTemplate')} Name *
          </Label>
          <Input
            id='tpl-name'
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder='Standard SaaS Init'
          />
        </div>
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='tpl-desc'>{t('tenants.form.description')}</Label>
        <Textarea
          id='tpl-desc'
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='tpl-dept-code'>
            {t('tenants.templates.rootDeptCode')}
          </Label>
          <Input
            id='tpl-dept-code'
            value={rootDeptCode}
            onChange={(e) => setRootDeptCode(e.target.value)}
            className='font-mono'
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='tpl-dept-name'>
            {t('tenants.templates.rootDeptName')}
          </Label>
          <Input
            id='tpl-dept-name'
            value={rootDeptName}
            onChange={(e) => setRootDeptName(e.target.value)}
          />
        </div>
      </div>

      <div className='rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-3.5 dark:border-emerald-900 dark:bg-emerald-950/30'>
        <div className='flex items-start justify-between gap-3'>
          <div className='space-y-1'>
            <Label
              htmlFor='tpl-seed-workspace'
              className='flex items-center gap-1.5 text-sm font-medium'
            >
              <CheckCircle2
                className='size-4 text-emerald-600'
                aria-hidden='true'
              />
              {t('tenants.templates.colWorkspaceSeed')}
            </Label>
            <p className='text-xs text-muted-foreground'>
              {t('tenants.templates.workspaceSeedExplain')}
            </p>
          </div>
          <Switch
            id='tpl-seed-workspace'
            checked={seedDefaultWorkspace}
            onCheckedChange={setSeedDefaultWorkspace}
          />
        </div>
      </div>

      <div className='space-y-3 rounded-lg border p-3.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <p className='text-sm font-medium'>
            {t('tenants.templates.seedsGroup')}
          </p>
          <div className='flex items-center gap-1'>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 px-2 text-xs'
              onClick={() => setAllSeeds(true)}
            >
              {t('tenants.templates.seedAll')}
            </Button>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 px-2 text-xs'
              onClick={() => setAllSeeds(false)}
            >
              {t('tenants.templates.seedNone')}
            </Button>
          </div>
        </div>

        <div className='grid gap-2 sm:grid-cols-2'>
          {SEED_ITEMS.map((item) => (
            <div
              key={item.key}
              className='flex items-center justify-between rounded-md border bg-background px-3 py-2'
            >
              <Label htmlFor={`tpl-${item.key}`} className='text-xs font-normal'>
                {t(item.labelKey)}
              </Label>
              <Switch
                id={`tpl-${item.key}`}
                checked={seeds[item.key]}
                onCheckedChange={(checked) =>
                  setSeeds((prev) => ({ ...prev, [item.key]: checked }))
                }
              />
            </div>
          ))}
        </div>
      </div>

      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
          <Label htmlFor='tpl-active' className='text-sm font-normal'>
            {t('tenants.templates.isActive')}
          </Label>
          <Switch
            id='tpl-active'
            checked={isActive}
            disabled={isDefaultLocked}
            onCheckedChange={setIsActive}
          />
        </div>
        <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
          <Label htmlFor='tpl-default' className='text-sm font-normal'>
            {t('tenants.templates.isDefault')}
          </Label>
          <Switch
            id='tpl-default'
            checked={isDefault}
            disabled={isDefaultLocked}
            onCheckedChange={setIsDefault}
          />
        </div>
      </div>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type='submit' disabled={saveMutation.isPending}>
          {saveMutation.isPending && (
            <Loader2 className='me-1.5 size-4 animate-spin' aria-hidden='true' />
          )}
          {t('common.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}
