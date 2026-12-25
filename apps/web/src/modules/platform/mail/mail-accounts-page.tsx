import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteMailAccount,
  listMailAccounts,
} from '@/modules/platform/api/mail'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import type { GovernancePageSize } from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  PageHeader,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { MailAccountPublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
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
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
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
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import { MailAccountDialog, closedMailAccountForm } from './mail-account-dialog'
import { getMailErrorMessage, mailAccountsQueryKey } from './mail-helpers'

export function MailAccountsPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:mail-account:list')
  const canCreate = useHasPermission('system:mail-account:create')
  const canUpdate = useHasPermission('system:mail-account:update')
  const canDelete = useHasPermission('system:mail-account:delete')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedMailAccountForm)
  const [deleteTarget, setDeleteTarget] = useState<MailAccountPublic | null>(
    null
  )
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const accountsQuery = useQuery({
    queryKey: mailAccountsQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listMailAccounts({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteMailAccount(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: mailAccountsQueryKey(actorId, tenantId),
      })
      if (removed) {
        toast.success(t('mail.accounts.deleted', { name: removed.name }))
      }
    },
    onError: (error) => setDeleteError(getMailErrorMessage(error, t)),
  })

  const items = accountsQuery.data?.items ?? []
  const total = accountsQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:mail-account:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('mail.accounts.title')}
          description={t('mail.accounts.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('mail.accounts.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('mail.accounts.readOnlyHint')}
          </p>
        )}
        {accountsQuery.isError && (
          <ErrorBox message={getMailErrorMessage(accountsQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('mail.accounts.searchPlaceholder')}
            aria-label={t('mail.accounts.searchPlaceholder')}
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value)
              setPage(1)
            }}
          />
          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('mail.accounts.colName')}</TableHead>
                  <TableHead>{t('mail.accounts.colCode')}</TableHead>
                  <TableHead>{t('mail.accounts.colEmail')}</TableHead>
                  <TableHead>{t('mail.accounts.colHost')}</TableHead>
                  <TableHead>{t('mail.accounts.colDefault')}</TableHead>
                  <TableHead>{t('mail.accounts.colStatus')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accountsQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={7} rowCount={4} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className='p-6'>
                      <EmptyState
                        title={
                          keyword
                            ? t('tenants.table.emptyFiltered')
                            : t('tenants.table.emptyData')
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((account) => (
                    <TableRow key={account.id} className='group/row'>
                      <TableCell className='font-medium'>
                        {account.name}
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {account.code}
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {account.email}
                      </TableCell>
                      <TableCell className='font-mono text-xs text-muted-foreground'>
                        {account.host}:{account.port}
                      </TableCell>
                      <TableCell>
                        {account.is_default ? (
                          <Badge
                            variant='outline'
                            className='border-emerald-200 bg-emerald-50 font-normal text-emerald-700'
                          >
                            {t('mail.accounts.badgeDefault')}
                          </Badge>
                        ) : (
                          <span className='text-muted-foreground'>—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            account.is_active &&
                              'border-emerald-200 bg-emerald-50 text-emerald-700'
                          )}
                        >
                          {account.is_active
                            ? t('tenants.common.enabled')
                            : t('tenants.common.disabled')}
                        </Badge>
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {(canUpdate ||
                            (canDelete && !account.is_default)) && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              {canUpdate && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    setForm({
                                      open: true,
                                      mode: 'edit',
                                      account,
                                    })
                                  }
                                >
                                  <Pencil
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                  {t('tenants.common.edit')}
                                </DropdownMenuItem>
                              )}
                              {canDelete && !account.is_default && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    variant='destructive'
                                    onClick={() => {
                                      setDeleteError(null)
                                      setDeleteTarget(account)
                                    }}
                                  >
                                    <Trash2
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('tenants.common.delete')}
                                  </DropdownMenuItem>
                                </>
                              )}
                            </ListRowActionMenu>
                          )}
                        </ListRowActions>
                      </TableCell>
                    </TableRow>
                  ))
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
            disabled={accountsQuery.isFetching}
          />
        </section>

        <MailAccountDialog
          form={form}
          onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
        />

        <AlertDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteTarget(null)
              setDeleteError(null)
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t('mail.accounts.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('mail.accounts.deleteDesc')}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError && <ErrorBox message={deleteError} />}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='text-destructive-foreground bg-destructive hover:bg-destructive/90'
                disabled={deleteMutation.isPending}
                onClick={(event) => {
                  event.preventDefault()
                  deleteMutation.mutate()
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
    </PermissionGuard>
  )
}
