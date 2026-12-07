import { useCallback, useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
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
  ErrorBox,
  EmptyState,
  PageHeader,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import {
  ArrowLeft,
  ArrowRight,
  Link2Off,
  Search,
  UserRoundCheck,
} from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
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
import {
  externalAccountsKey,
  formatIdentityTimestamp,
  getIdentityErrorMessage,
  mergeIdentitySearch,
  type ExternalAccountsSearchParams,
} from './identity-helpers'

const PAGE_SIZE = 10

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

  const userKeyword = bindTarget ? userSearch.trim() : ''
  const usersQuery = useQuery({
    queryKey: [
      'synapse',
      actorId ?? 'anonymous',
      tenantId ?? 'global',
      'external-identity-bind-users',
      userKeyword,
    ],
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
      queryKey: externalAccountsKey(actorId, tenantId, {}),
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
    },
    onError: (reason) => setError(getIdentityErrorMessage(reason, t)),
  })

  const unbindMutation = useMutation({
    mutationFn: unbindExternalAccount,
    onSuccess: async () => {
      setUnbindTarget(null)
      setError(null)
      await invalidate()
    },
    onError: (reason) => setError(getIdentityErrorMessage(reason, t)),
  })

  const rows = accountsQuery.data?.items ?? []
  const connections = [
    ...new Map(
      rows.map((account) => [account.connection_id, account.connection_name])
    ).entries(),
  ]
  const pages = Math.max(
    1,
    Math.ceil((accountsQuery.data?.total ?? 0) / pageSize)
  )
  const filtered = Boolean(
    search.keyword || search.connection_id || search.status
  )

  const bindingUserLabel = (account: ExternalIdentityAccount) =>
    account.display_name ||
    account.external_username ||
    account.email ||
    account.external_id

  return (
    <PermissionGuard permission='system:social-user:list'>
      <div className='space-y-6'>
        <PageHeader
          showScopeBadge={false}
          title={t('identity.accounts.title')}
          description={t('identity.accounts.description')}
        />

        <section className={panelClass}>
          <div className='space-y-4 p-4 sm:p-5'>
            <div className='grid gap-3 sm:grid-cols-3'>
              <div className='relative sm:col-span-1'>
                <Search
                  className='pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground'
                  aria-hidden='true'
                />
                <Input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder={t('identity.accounts.search')}
                  aria-label={t('identity.accounts.search')}
                  className='ps-9'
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
                <SelectTrigger aria-label={t('identity.accounts.connection')}>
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
                <SelectTrigger aria-label={t('identity.accounts.status')}>
                  <SelectValue placeholder={t('identity.accounts.status')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='all'>
                    {t('identity.accounts.allStatuses')}
                  </SelectItem>
                  <SelectItem value='bound'>
                    {t('identity.accounts.boundTo')}
                  </SelectItem>
                  <SelectItem value='unbound'>
                    {t('identity.accounts.unbound')}
                  </SelectItem>
                  <SelectItem value='conflict'>
                    {t('identity.sync.status.failed')}
                  </SelectItem>
                </SelectContent>
              </Select>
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
                    <TableHead>{t('identity.connections.actions')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {accountsQuery.isLoading ? (
                    Array.from({ length: 4 }, (_, index) => (
                      <TableRow key={index}>
                        <TableCell colSpan={7}>
                          <div className='h-6 animate-pulse rounded bg-muted' />
                        </TableCell>
                      </TableRow>
                    ))
                  ) : rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className='p-5'>
                        <EmptyState
                          title={
                            filtered
                              ? t('identity.accounts.noMatches')
                              : t('identity.accounts.empty')
                          }
                        />
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((account) => (
                      <TableRow key={account.id}>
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
                          <Badge
                            variant={
                              account.external_enabled === false
                                ? 'destructive'
                                : 'outline'
                            }
                          >
                            {account.external_enabled === false
                              ? t('identity.connections.disabled')
                              : t('identity.connections.enabled')}
                          </Badge>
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
                        <TableCell>
                          {canBind &&
                            (account.internal_id ? (
                              <Button
                                size='sm'
                                variant='outline'
                                onClick={() => {
                                  setError(null)
                                  setUnbindTarget(account)
                                }}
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
                            ))}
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
                        <h2 className='truncate font-medium'>
                          {bindingUserLabel(account)}
                        </h2>
                        <p className='truncate font-mono text-xs text-muted-foreground'>
                          {account.user_no || account.external_id}
                        </p>
                      </div>
                      <Badge
                        variant={
                          account.external_enabled === false
                            ? 'destructive'
                            : 'outline'
                        }
                      >
                        {account.external_enabled === false
                          ? t('identity.connections.disabled')
                          : t('identity.connections.enabled')}
                      </Badge>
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
                        <dd>{account.connection_name}</dd>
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
                        <dd>{formatIdentityTimestamp(account.last_seen_at)}</dd>
                      </div>
                      <div>
                        <dt className='text-xs text-muted-foreground'>
                          {t('identity.accounts.lastLogin')}
                        </dt>
                        <dd>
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
                {t('identity.accounts.unbind')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PermissionGuard>
  )
}

function BindAccountDialog({
  account,
  error,
  saving,
  users,
  usersLoading,
  usersError,
  onSearch,
  search,
  onRetry,
  onClose,
  onBind,
}: {
  account: ExternalIdentityAccount | null
  error: string | null
  saving: boolean
  users: Array<{
    id: string
    email: string
    full_name?: string | null
    is_active?: boolean
  }>
  usersLoading: boolean
  usersError: boolean
  onSearch: (value: string) => void
  search: string
  onRetry: () => void
  onClose: () => void
  onBind: (userId: string) => void
}) {
  const { t } = useI18n()
  const [userId, setUserId] = useState('')

  return (
    <Dialog open={Boolean(account)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('identity.accounts.bind')}</DialogTitle>
          <DialogDescription>
            {account ? bindingDescription(account) : ''}
          </DialogDescription>
        </DialogHeader>
        <p className='rounded-md bg-muted/40 p-3 text-sm text-muted-foreground'>
          {t('identity.accounts.bindNote')}
        </p>
        <div className='space-y-2'>
          <Label htmlFor='identity-user-search'>
            {t('identity.accounts.selectUser')}
          </Label>
          <Input
            id='identity-user-search'
            value={search}
            onChange={(event) => {
              setUserId('')
              onSearch(event.target.value)
            }}
            placeholder={t('identity.accounts.searchUsers')}
          />
          {usersError && (
            <div className='space-y-2'>
              <ErrorBox message={t('identity.accounts.loadFailed')} />
              <Button variant='outline' size='sm' onClick={onRetry}>
                {t('common.retry')}
              </Button>
            </div>
          )}
          {usersLoading ? (
            <div className='space-y-2' role='status'>
              <div className='h-10 animate-pulse rounded bg-muted' />
              <div className='h-10 animate-pulse rounded bg-muted' />
            </div>
          ) : users.length === 0 ? (
            <p className='rounded-md bg-muted/30 p-3 text-sm text-muted-foreground'>
              {t('identity.accounts.noUsers')}
            </p>
          ) : (
            <div
              className='max-h-56 space-y-1 overflow-y-auto rounded-md border p-1'
              role='listbox'
              aria-label={t('identity.accounts.selectUser')}
            >
              {users.map((user) => (
                <button
                  key={user.id}
                  type='button'
                  role='option'
                  aria-selected={userId === user.id}
                  className={`flex w-full flex-col items-start rounded px-3 py-2 text-start text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring ${userId === user.id ? 'bg-muted' : ''}`}
                  onClick={() => setUserId(user.id)}
                >
                  <span className='font-medium'>
                    {user.full_name || user.email}
                  </span>
                  <span className='text-xs text-muted-foreground'>
                    {user.email}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        {error && <ErrorBox message={error} />}
        <DialogFooter className='flex-col-reverse sm:flex-row'>
          <Button
            type='button'
            variant='outline'
            disabled={saving}
            onClick={onClose}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type='button'
            disabled={!userId || saving}
            onClick={() => onBind(userId)}
          >
            {saving ? t('common.saving') : t('identity.accounts.bind')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function bindingDescription(account: ExternalIdentityAccount) {
  return [
    account.display_name || account.external_username || account.external_id,
    account.email,
  ]
    .filter(Boolean)
    .join(' · ')
}
