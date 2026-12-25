import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { listDirectoryConnections } from '@/modules/platform/api/directory'
import {
  bindExternalAccount,
  listExternalAccounts,
  unbindExternalAccount,
  type ExternalIdentityAccount,
} from '@/modules/platform/api/identity'
import { listUsers } from '@/modules/platform/api/users'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  EmptyState,
  ErrorBox,
  PageHeader,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import {
  ArrowLeft,
  ArrowRight,
  Link2Off,
  Loader2,
  Search,
  UserRoundCheck,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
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
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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
  listActionCellClass,
  listActionHeaderClass,
  ListIconAction,
  ListRowActions,
} from '@/components/list-row-actions'
import { BindAccountDialog } from './bind-account-dialog'
import {
  externalAccountsKey,
  externalAccountsPrefixKey,
  formatIdentityTimestamp,
  getIdentityErrorMessage,
  mergeIdentitySearch,
  type ExternalAccountsSearchParams,
} from './identity-helpers'

const PAGE_SIZE = 10
const ACCOUNT_STATUS_VALUES = [
  'linked',
  'unlinked',
  'conflict',
  'disabled',
] as const

export function ExternalAccountsPage({
  search,
}: {
  search: ExternalAccountsSearchParams
}) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  const tenants = useContextStore((state) => state.tenants)
  const canList = useHasPermission('system:social-user:list')
  const canBind = useHasPermission('system:social-user:bind')

  const [keyword, setKeyword] = useState(search.keyword ?? '')
  const [userSearch, setUserSearch] = useState('')
  const [bindTarget, setBindTarget] = useState<ExternalIdentityAccount | null>(
    null
  )
  const [unbindTarget, setUnbindTarget] =
    useState<ExternalIdentityAccount | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [previousKeyword, setPreviousKeyword] = useState(search.keyword ?? '')
  if ((search.keyword ?? '') !== previousKeyword) {
    setPreviousKeyword(search.keyword ?? '')
    setKeyword(search.keyword ?? '')
  }

  const updateSearch = useCallback(
    (next: Partial<ExternalAccountsSearchParams>) => {
      void navigate({
        search: (previous: Record<string, unknown>) =>
          mergeIdentitySearch(
            previous as ExternalAccountsSearchParams,
            next
          ) as never,
        replace: true,
      } as never)
    },
    [navigate]
  )

  useEffect(() => {
    const trimmed = keyword.trim()
    if (trimmed === (search.keyword ?? '')) return
    const timer = window.setTimeout(
      () => updateSearch({ keyword: trimmed || undefined, page: 1 }),
      250
    )
    return () => window.clearTimeout(timer)
  }, [keyword, search.keyword, updateSearch])

  const page = search.page ?? 1
  const pageSize = search.page_size ?? PAGE_SIZE
  const accountsQuery = useQuery({
    queryKey: externalAccountsKey(actorId, tenantId, search),
    queryFn: () =>
      listExternalAccounts({
        page: search.page ?? 1,
        page_size: search.page_size ?? PAGE_SIZE,
        keyword: search.keyword,
        connection_id: search.connection_id,
        status: search.status,
      }),
    enabled: canList,
    retry: false,
  })

  const connectionsQuery = useQuery({
    queryKey: synapseQueryKey(actorId, tenantId, null, 'directory-connections'),
    queryFn: listDirectoryConnections,
    enabled: canList,
    staleTime: 60_000,
    retry: false,
  })

  const userKeyword = bindTarget ? userSearch.trim() : ''
  const usersQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      null,
      'external-identity-bind-users',
      userKeyword
    ),
    queryFn: () =>
      listUsers({
        page: 1,
        page_size: 100,
        keyword: userKeyword || undefined,
        is_active: true,
      }),
    enabled: Boolean(bindTarget) && canBind,
    retry: false,
  })

  const invalidate = async () =>
    queryClient.invalidateQueries({
      queryKey: externalAccountsPrefixKey(actorId, tenantId),
    })

  const bindMutation = useMutation({
    mutationFn: ({
      accountId,
      userId,
    }: {
      accountId: string
      userId: string
    }) => bindExternalAccount(accountId, { user_id: userId }),
    onSuccess: async () => {
      setBindTarget(null)
      setError(null)
      await invalidate()
      toast.success(t('identity.accounts.boundToast'))
    },
    onError: (reason) => setError(getIdentityErrorMessage(reason, t)),
  })

  const unbindMutation = useMutation({
    mutationFn: unbindExternalAccount,
    onSuccess: async () => {
      setUnbindTarget(null)
      setError(null)
      await invalidate()
      toast.success(t('identity.accounts.unboundToast'))
    },
    onError: (reason) => setError(getIdentityErrorMessage(reason, t)),
  })

  const rows = useMemo(
    () => accountsQuery.data?.items ?? [],
    [accountsQuery.data]
  )
  const connections = useMemo(() => {
    const map = new Map<string, string>()
    for (const conn of connectionsQuery.data ?? []) {
      map.set(conn.id, conn.name)
    }
    for (const account of rows) {
      if (!map.has(account.connection_id)) {
        map.set(account.connection_id, account.connection_name)
      }
    }
    return [...map.entries()]
  }, [connectionsQuery.data, rows])

  const pages = Math.max(
    1,
    Math.ceil((accountsQuery.data?.total ?? 0) / pageSize)
  )
  const filtered = Boolean(
    search.keyword || search.connection_id || search.status
  )
  const tenantName = tenants.find(
    (membership) => membership.tenant.id === tenantId
  )?.tenant.name

  const clearFilters = () => {
    setKeyword('')
    updateSearch({
      keyword: undefined,
      connection_id: undefined,
      status: undefined,
      page: 1,
    })
  }

  const bindingUserLabel = (account: ExternalIdentityAccount) =>
    account.display_name ||
    account.external_username ||
    account.email ||
    account.external_id

  const statusBadge = (status: string) => {
    const key = `identity.accounts.status.${status}`
    const label = t(key) === key ? status : t(key)
    const variant =
      status === 'conflict'
        ? 'destructive'
        : status === 'linked'
          ? 'outline'
          : 'secondary'
    return (
      <Badge
        variant={variant}
        className={cn(
          status === 'linked' &&
            'border-emerald-200 bg-emerald-50/70 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
        )}
      >
        {label}
      </Badge>
    )
  }

  return (
    <PermissionGuard permission='system:social-user:list'>
      <div className='space-y-6'>
        <PageHeader
          showScopeBadge={false}
          title={t('identity.accounts.title')}
          description={
            <>
              {t('identity.accounts.description')}{' '}
              <span className='font-medium text-foreground'>
                ({t('identity.connections.tenantScope')}:{' '}
                {tenantName || tenantId || '—'})
              </span>
            </>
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
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder={t('identity.accounts.search')}
                  aria-label={t('identity.accounts.search')}
                  className='h-8 ps-8'
                />
              </div>

              <Select
                value={search.connection_id ?? 'all'}
                onValueChange={(value) =>
                  updateSearch({
                    connection_id: value === 'all' ? undefined : value,
                    page: 1,
                  })
                }
              >
                <SelectTrigger
                  className='h-8 w-full sm:w-48'
                  aria-label={t('identity.accounts.connection')}
                >
                  <SelectValue
                    placeholder={t('identity.accounts.connection')}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {t('identity.accounts.allConnections')}
                  </SelectItem>
                  {connections.map(([id, name]) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                  {search.connection_id &&
                    !connections.some(
                      ([id]) => id === search.connection_id
                    ) && (
                      <SelectItem value={search.connection_id}>
                        {search.connection_id}
                      </SelectItem>
                    )}
                </SelectContent>
              </Select>

              <Select
                value={search.status ?? 'all'}
                onValueChange={(value) =>
                  updateSearch({
                    status: value === 'all' ? undefined : value,
                    page: 1,
                  })
                }
              >
                <SelectTrigger
                  className='h-8 w-full sm:w-40'
                  aria-label={t('identity.accounts.status')}
                >
                  <SelectValue placeholder={t('identity.accounts.status')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {t('identity.accounts.allStatuses')}
                  </SelectItem>
                  {ACCOUNT_STATUS_VALUES.map((status) => (
                    <SelectItem key={status} value={status}>
                      {t(`identity.accounts.status.${status}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {filtered && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-8 px-2 text-xs'
                  onClick={clearFilters}
                >
                  <X className='me-1 size-3.5' aria-hidden='true' />
                  {t('identity.connections.clearFilters')}
                </Button>
              )}
            </div>

            {error && <ErrorBox message={error} />}
            {accountsQuery.isError && (
              <div className='space-y-2'>
                <ErrorBox message={t('identity.accounts.loadFailed')} />
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => void accountsQuery.refetch()}
                >
                  {t('common.retry')}
                </Button>
              </div>
            )}

            <div className='hidden overflow-x-auto rounded-lg border md:block'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('identity.accounts.user')}</TableHead>
                    <TableHead>{t('identity.accounts.email')}</TableHead>
                    <TableHead>
                      {t('identity.accounts.connectionName')}
                    </TableHead>
                    <TableHead>
                      {t('identity.accounts.externalStatus')}
                    </TableHead>
                    <TableHead>{t('identity.accounts.boundTo')}</TableHead>
                    <TableHead>{t('identity.accounts.lastSeen')}</TableHead>
                    <TableHead className={listActionHeaderClass}>
                      {t('identity.connections.actions')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accountsQuery.isLoading ? (
                    <DataTableSkeletonRows columnCount={7} rowCount={5} />
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className='p-5'>
                        <EmptyState
                          title={
                            filtered
                              ? t('identity.accounts.noMatches')
                              : t('identity.accounts.empty')
                          }
                          action={
                            filtered ? (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                onClick={clearFilters}
                              >
                                {t('identity.connections.clearFilters')}
                              </Button>
                            ) : undefined
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((account) => (
                      <TableRow key={account.id} className='group/row'>
                        <TableCell className='min-w-44'>
                          <div className='font-medium'>
                            {bindingUserLabel(account)}
                          </div>
                          <div className='font-mono text-xs text-muted-foreground'>
                            {account.user_no || account.external_id}
                          </div>
                        </TableCell>
                        <TableCell className='text-sm'>
                          {account.email || '—'}
                        </TableCell>
                        <TableCell className='text-sm'>
                          {account.connection_name}
                        </TableCell>
                        <TableCell>
                          <div className='flex flex-wrap items-center gap-1.5'>
                            {statusBadge(account.status)}
                            {account.external_enabled === false && (
                              <Badge
                                variant='destructive'
                                className='text-[10px]'
                              >
                                {t('identity.connections.disabled')}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className='max-w-52 truncate text-sm'>
                          {account.internal_id
                            ? account.local_user_name ||
                              account.local_user_email ||
                              account.internal_id
                            : t('identity.accounts.unbound')}
                        </TableCell>
                        <TableCell className='text-sm text-muted-foreground'>
                          <div>
                            {formatIdentityTimestamp(account.last_seen_at)}
                          </div>
                          <div className='text-xs'>
                            {t('identity.accounts.lastLogin')}:{' '}
                            {formatIdentityTimestamp(account.last_login_at)}
                          </div>
                        </TableCell>
                        <TableCell className={listActionCellClass}>
                          <ListRowActions>
                            {canBind &&
                              (account.internal_id ? (
                                <ListIconAction
                                  label={t('identity.accounts.unbind')}
                                  onClick={() => {
                                    setError(null)
                                    setUnbindTarget(account)
                                  }}
                                >
                                  <Link2Off
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                </ListIconAction>
                              ) : (
                                <ListIconAction
                                  label={t('identity.accounts.bind')}
                                  onClick={() => {
                                    setUserSearch('')
                                    setError(null)
                                    setBindTarget(account)
                                  }}
                                >
                                  <UserRoundCheck
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                </ListIconAction>
                              ))}
                          </ListRowActions>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            <div className='grid gap-3 md:hidden'>
              {accountsQuery.isLoading &&
                [0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className='h-32 animate-pulse rounded-lg bg-muted'
                  />
                ))}
              {!accountsQuery.isLoading &&
                rows.map((account) => (
                  <article key={account.id} className='rounded-lg border p-3'>
                    <div className='flex items-start justify-between gap-2'>
                      <div className='min-w-0'>
                        <h2 className='wrap-anywhere font-medium'>
                          {bindingUserLabel(account)}
                        </h2>
                        <p className='wrap-anywhere font-mono text-xs text-muted-foreground'>
                          {account.user_no || account.external_id}
                        </p>
                      </div>
                      <div className='flex flex-wrap gap-1'>
                        {statusBadge(account.status)}
                      </div>
                    </div>
                    <dl className='mt-3 grid grid-cols-2 gap-2 text-sm'>
                      <div>
                        <dt className='text-xs text-muted-foreground'>
                          {t('identity.accounts.email')}
                        </dt>
                        <dd className='break-all'>{account.email || '—'}</dd>
                      </div>
                      <div>
                        <dt className='text-xs text-muted-foreground'>
                          {t('identity.accounts.connectionName')}
                        </dt>
                          <dd className='wrap-anywhere'>{account.connection_name}</dd>
                      </div>
                      <div>
                        <dt className='text-xs text-muted-foreground'>
                          {t('identity.accounts.boundTo')}
                        </dt>
                        <dd className='truncate'>
                          {account.internal_id
                            ? account.local_user_name ||
                              account.local_user_email ||
                              account.internal_id
                            : t('identity.accounts.unbound')}
                        </dd>
                      </div>
                      <div>
                        <dt className='text-xs text-muted-foreground'>
                          {t('identity.accounts.lastSeen')}
                        </dt>
                          <dd className='wrap-anywhere'>
                            {formatIdentityTimestamp(account.last_seen_at)}
                          </dd>
                      </div>
                      <div>
                        <dt className='text-xs text-muted-foreground'>
                          {t('identity.accounts.lastLogin')}
                        </dt>
                        <dd className='wrap-anywhere'>
                          {formatIdentityTimestamp(account.last_login_at)}
                        </dd>
                      </div>
                    </dl>
                    {canBind && (
                      <div className='mt-3'>
                        {account.internal_id ? (
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => setUnbindTarget(account)}
                          >
                            <Link2Off
                              className='me-1 size-3.5'
                              aria-hidden='true'
                            />
                            {t('identity.accounts.unbind')}
                          </Button>
                        ) : (
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => {
                              setUserSearch('')
                              setError(null)
                              setBindTarget(account)
                            }}
                          >
                            <UserRoundCheck
                              className='me-1 size-3.5'
                              aria-hidden='true'
                            />
                            {t('identity.accounts.bind')}
                          </Button>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              {!accountsQuery.isLoading &&
                !accountsQuery.isError &&
                rows.length === 0 && (
                  <EmptyState
                    title={
                      filtered
                        ? t('identity.accounts.noMatches')
                        : t('identity.accounts.empty')
                    }
                    action={
                      filtered ? (
                        <Button
                          variant='ghost'
                          size='sm'
                          onClick={clearFilters}
                        >
                          {t('identity.connections.clearFilters')}
                        </Button>
                      ) : undefined
                    }
                  />
                )}
            </div>

            {accountsQuery.data && accountsQuery.data.total > 0 && (
              <nav
                className='flex flex-wrap items-center justify-between gap-2'
                aria-label={t('identity.accounts.title')}
              >
                <p className='text-sm text-muted-foreground'>
                  {t('identity.connections.page', { page, pages })}
                </p>
                <div className='flex gap-2'>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={page <= 1 || accountsQuery.isFetching}
                    onClick={() => updateSearch({ page: page - 1 })}
                  >
                    <ArrowLeft className='me-1 size-4' aria-hidden='true' />
                    {t('identity.connections.previous')}
                  </Button>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={page >= pages || accountsQuery.isFetching}
                    onClick={() => updateSearch({ page: page + 1 })}
                  >
                    {t('identity.connections.next')}
                    <ArrowRight className='ms-1 size-4' aria-hidden='true' />
                  </Button>
                </div>
              </nav>
            )}
          </div>
        </section>

        {bindTarget && (
          <BindAccountDialog
            account={bindTarget}
            error={error}
            saving={bindMutation.isPending}
            users={usersQuery.data?.items ?? []}
            usersLoading={usersQuery.isLoading}
            usersError={usersQuery.isError}
            onSearch={setUserSearch}
            search={userSearch}
            onRetry={() => void usersQuery.refetch()}
            onClose={() => setBindTarget(null)}
            onBind={(userId) =>
              bindTarget &&
              bindMutation.mutate({ accountId: bindTarget.id, userId })
            }
          />
        )}

        <AlertDialog
          open={Boolean(unbindTarget)}
          onOpenChange={(open) => !open && setUnbindTarget(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('identity.accounts.unbindTitle')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('identity.accounts.unbindDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {error && <ErrorBox message={error} />}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='text-destructive-foreground bg-destructive hover:bg-destructive/90'
                disabled={unbindMutation.isPending}
                onClick={(event) => {
                  event.preventDefault()
                  if (unbindTarget) unbindMutation.mutate(unbindTarget.id)
                }}
              >
                {unbindMutation.isPending && (
                  <Loader2
                    className='me-2 size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                {t('identity.accounts.unbind')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PermissionGuard>
  )
}
