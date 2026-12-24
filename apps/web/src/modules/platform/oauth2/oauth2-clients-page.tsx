import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteOAuth2Client,
  listOAuth2Clients,
} from '@/modules/platform/api/oauth2'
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
import type { OAuth2ClientPublic } from '@/api/generated'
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
import {
  OAuth2ClientDialog,
  closedOAuth2ClientForm,
} from './oauth2-client-dialog'
import {
  getOAuth2ErrorMessage,
  oauth2ClientsQueryKey,
  parseCsv,
} from './oauth2-helpers'

export function OAuth2ClientsPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:oauth2-client:list')
  const canCreate = useHasPermission('system:oauth2-client:create')
  const canUpdate = useHasPermission('system:oauth2-client:update')
  const canDelete = useHasPermission('system:oauth2-client:delete')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedOAuth2ClientForm)
  const [deleteTarget, setDeleteTarget] = useState<OAuth2ClientPublic | null>(
    null
  )
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const clientsQuery = useQuery({
    queryKey: oauth2ClientsQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listOAuth2Clients({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteOAuth2Client(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: oauth2ClientsQueryKey(actorId, tenantId),
      })
      if (removed) {
        toast.success(t('oauth2.clients.deleted', { name: removed.name }))
      }
    },
    onError: (error) => setDeleteError(getOAuth2ErrorMessage(error, t)),
  })

  const items = clientsQuery.data?.items ?? []
  const total = clientsQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:oauth2-client:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('oauth2.clients.title')}
          description={t('oauth2.clients.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('oauth2.clients.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('oauth2.clients.readOnlyHint')}
          </p>
        )}
        {clientsQuery.isError && (
          <ErrorBox message={getOAuth2ErrorMessage(clientsQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('oauth2.clients.searchPlaceholder')}
            aria-label={t('oauth2.clients.searchPlaceholder')}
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
                  <TableHead>{t('oauth2.clients.colClientId')}</TableHead>
                  <TableHead>{t('oauth2.clients.colName')}</TableHead>
                  <TableHead>{t('oauth2.clients.colGrantTypes')}</TableHead>
                  <TableHead>{t('oauth2.clients.colScopes')}</TableHead>
                  <TableHead>{t('oauth2.clients.colRedirectUris')}</TableHead>
                  <TableHead>{t('oauth2.clients.colStatus')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {clientsQuery.isLoading ? (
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
                  items.map((client) => (
                    <TableRow key={client.id} className='group/row'>
                      <TableCell className='font-mono text-xs'>
                        {client.client_id}
                      </TableCell>
                      <TableCell className='font-medium'>
                        {client.name}
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        {parseCsv(client.authorized_grant_types).join(', ') ||
                          '—'}
                      </TableCell>
                      <TableCell className='max-w-48 truncate text-xs'>
                        {client.scopes || '—'}
                      </TableCell>
                      <TableCell
                        className='max-w-72 truncate font-mono text-xs text-muted-foreground'
                        title={client.redirect_uris ?? undefined}
                      >
                        {parseCsv(client.redirect_uris)[0] || '—'}
                        {parseCsv(client.redirect_uris).length > 1
                          ? ` +${parseCsv(client.redirect_uris).length - 1}`
                          : ''}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            client.is_active &&
                              'border-emerald-200 bg-emerald-50 text-emerald-700'
                          )}
                        >
                          {client.is_active
                            ? t('tenants.common.enabled')
                            : t('tenants.common.disabled')}
                        </Badge>
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {(canUpdate || canDelete) && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              {canUpdate && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    setForm({
                                      open: true,
                                      mode: 'edit',
                                      client,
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
                              {canDelete && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    variant='destructive'
                                    onClick={() => {
                                      setDeleteError(null)
                                      setDeleteTarget(client)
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
            disabled={clientsQuery.isFetching}
          />
        </section>

        <OAuth2ClientDialog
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
                {t('oauth2.clients.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('oauth2.clients.deleteDesc')}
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
