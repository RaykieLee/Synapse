import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { listSettings } from '@/modules/platform/api/configuration'
import { LOGIN_ROUTE_SETTING_KEY } from '@/modules/platform/auth/login-preferences'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  formatShortDate,
  type GovernancePageSize,
} from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  FacetFilter,
  PageHeader,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { Pencil, Search, X } from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTableSkeletonRows } from '@/components/data-table'
import {
  getConfigurationErrorMessage,
  isSensitiveSettingKey,
  maskSettingValue,
  mergeSettingsSearch,
  settingsQueryKey,
  type SettingsSearchParams,
} from './configuration-helpers'
import { LoginRouteSettings } from './login-route-settings'
import {
  SettingEditDialog,
  closedSettingForm,
  type SettingFormState,
} from './setting-dialogs'

const PRESET_SETTING_GROUPS = [
  'basic',
  'security',
  'mail',
  'sms',
  'storage',
  'login',
] as const

export function SettingsPage({
  search,
  onSearchChange,
}: {
  search: SettingsSearchParams
  onSearchChange: (next: SettingsSearchParams) => void
}) {
  const { t } = useI18n()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:setting:list')
  const canUpdate = useHasPermission('system:setting:update')

  const [keywordInput, setKeywordInput] = useState(search.keyword ?? '')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState<SettingFormState>(closedSettingForm)

  const settingsQuery = useQuery({
    queryKey: settingsQueryKey(actorId, tenantId, {
      keyword: search.keyword,
      group: search.group,
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listSettings({
        keyword: search.keyword,
        group: search.group,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const groupsQuery = useQuery({
    queryKey: settingsQueryKey(actorId, tenantId, { facet: 'groups' }),
    queryFn: async () => {
      const first = await listSettings({ page: 1, page_size: 100 })
      const items = [...first.items]
      let nextPage = 2
      while (items.length < first.total && nextPage <= 20) {
        const next = await listSettings({ page: nextPage, page_size: 100 })
        if (next.items.length === 0) break
        items.push(...next.items)
        nextPage += 1
      }
      const names = new Set<string>(PRESET_SETTING_GROUPS)
      for (const item of items) {
        if (item.group) names.add(item.group)
      }
      return Array.from(names)
        .sort((left, right) => left.localeCompare(right))
        .map((group) => (typeof group === 'string' ? group : String(group)))
    },
    enabled: canList,
    staleTime: 5 * 60 * 1000,
  })

  const groupOptions = useMemo(
    () =>
      (groupsQuery.data ?? []).map((group) => ({
        value: group,
        label: group,
      })),
    [groupsQuery.data]
  )

  const items = (settingsQuery.data?.items ?? []).filter(
    (setting) => setting.key !== LOGIN_ROUTE_SETTING_KEY
  )
  const total = Math.max(
    0,
    (settingsQuery.data?.total ?? 0) -
      (settingsQuery.data?.items.some(
        (setting) => setting.key === LOGIN_ROUTE_SETTING_KEY
      )
        ? 1
        : 0)
  )

  return (
    <PermissionGuard permission='system:setting:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('configuration.settings.title')}
          description={t('configuration.settings.desc')}
          showScopeBadge={false}
        />
        {!canUpdate && (
          <p className='text-xs text-muted-foreground'>
            {t('configuration.settings.readOnlyHint')}
          </p>
        )}

        <LoginRouteSettings />

        {settingsQuery.isError && (
          <ErrorBox
            message={getConfigurationErrorMessage(settingsQuery.error, t)}
          />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center'>
            <div className='relative min-w-0 flex-1'>
              <Search className='pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground' />
              <Input
                className='h-9 ps-9'
                placeholder={t('configuration.settings.searchPlaceholder')}
                aria-label={t('configuration.settings.searchPlaceholder')}
                value={keywordInput}
                onChange={(event) => {
                  const next = event.target.value
                  setKeywordInput(next)
                  onSearchChange(
                    mergeSettingsSearch(search, { keyword: next.trim() })
                  )
                  setPage(1)
                }}
              />
            </div>
            <FacetFilter
              title={t('configuration.settings.filterGroup')}
              value={search.group ?? ''}
              options={groupOptions}
              onChange={(value) => {
                onSearchChange(mergeSettingsSearch(search, { group: value }))
                setPage(1)
              }}
            />
            {Boolean(keywordInput || search.keyword || search.group) && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-8 px-2 text-xs'
                onClick={() => {
                  setKeywordInput('')
                  onSearchChange({})
                  setPage(1)
                }}
              >
                <X className='me-1 size-3.5' aria-hidden='true' />
                {t('common.reset')}
              </Button>
            )}
          </div>

          <div className='mt-4 overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('configuration.settings.colKey')}</TableHead>
                  <TableHead>{t('configuration.settings.colName')}</TableHead>
                  <TableHead>{t('configuration.settings.colValue')}</TableHead>
                  <TableHead>{t('configuration.settings.colType')}</TableHead>
                  <TableHead>{t('configuration.settings.colGroup')}</TableHead>
                  <TableHead>
                    {t('configuration.settings.colUpdated')}
                  </TableHead>
                  <TableHead className='text-end'>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {settingsQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={7} rowCount={5} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className='p-6'>
                      <EmptyState
                        title={
                          search.keyword || search.group
                            ? t('tenants.table.emptyFiltered')
                            : t('tenants.table.emptyData')
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((setting) => {
                    const sensitive = isSensitiveSettingKey(setting.key)
                    const valueType = setting.value_type ?? 'string'
                    return (
                      <TableRow key={setting.id}>
                        <TableCell className='font-mono text-xs'>
                          {setting.key}
                        </TableCell>
                        <TableCell className='font-medium'>
                          {setting.name}
                        </TableCell>
                        <TableCell
                          className='max-w-64 truncate font-mono text-xs text-muted-foreground'
                          title={
                            sensitive ? undefined : (setting.value ?? undefined)
                          }
                        >
                          {maskSettingValue(setting) || '—'}
                        </TableCell>
                        <TableCell>
                          <Badge variant='outline' className='font-normal'>
                            {t(`configuration.settings.valueType.${valueType}`)}
                          </Badge>
                        </TableCell>
                        <TableCell className='text-muted-foreground'>
                          {setting.group || '—'}
                        </TableCell>
                        <TableCell className='text-xs text-muted-foreground'>
                          {formatShortDate(setting.updated_at ?? null)}
                        </TableCell>
                        <TableCell className='text-end'>
                          {canUpdate ? (
                            <Button
                              type='button'
                              variant='ghost'
                              size='icon'
                              className='size-8'
                              aria-label={t('tenants.common.edit')}
                              onClick={() => setForm({ open: true, setting })}
                            >
                              <Pencil className='size-4' aria-hidden='true' />
                            </Button>
                          ) : (
                            <span className='text-xs text-muted-foreground'>
                              —
                            </span>
                          )}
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
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            disabled={settingsQuery.isFetching}
          />
        </section>

        <SettingEditDialog
          form={form}
          onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
        />
      </div>
    </PermissionGuard>
  )
}
