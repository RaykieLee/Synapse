import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteSmsChannel, listSmsChannels } from '@/modules/platform/api/sms'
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
import type { SmsChannelPublic } from '@/api/generated'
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
import { SmsChannelDialog, closedSmsChannelForm } from './sms-channel-dialog'
import { getSmsErrorMessage, smsChannelsQueryKey } from './sms-helpers'

export function SmsChannelsPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:sms-channel:list')
  const canCreate = useHasPermission('system:sms-channel:create')
  const canUpdate = useHasPermission('system:sms-channel:update')
  const canDelete = useHasPermission('system:sms-channel:delete')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedSmsChannelForm)
  const [deleteTarget, setDeleteTarget] = useState<SmsChannelPublic | null>(
    null
  )
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const channelsQuery = useQuery({
    queryKey: smsChannelsQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listSmsChannels({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteSmsChannel(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: smsChannelsQueryKey(actorId, tenantId),
      })
      if (removed) {
        toast.success(t('sms.channels.deleted', { name: removed.name }))
      }
    },
    onError: (error) => setDeleteError(getSmsErrorMessage(error, t)),
  })

  const items = channelsQuery.data?.items ?? []
  const total = channelsQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:sms-channel:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('sms.channels.title')}
          description={t('sms.channels.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('sms.channels.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('sms.channels.readOnlyHint')}
          </p>
        )}
        {channelsQuery.isError && (
          <ErrorBox message={getSmsErrorMessage(channelsQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('sms.channels.searchPlaceholder')}
            aria-label={t('sms.channels.searchPlaceholder')}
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
                  <TableHead>{t('sms.channels.colName')}</TableHead>
                  <TableHead>{t('sms.channels.colCode')}</TableHead>
                  <TableHead>{t('sms.channels.colProvider')}</TableHead>
                  <TableHead>{t('sms.channels.colSignature')}</TableHead>
                  <TableHead>{t('sms.channels.colDefault')}</TableHead>
                  <TableHead>{t('sms.channels.colStatus')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {channelsQuery.isLoading ? (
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
                  items.map((channel) => (
                    <TableRow key={channel.id} className='group/row'>
                      <TableCell className='font-medium'>
                        {channel.name}
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {channel.code}
                      </TableCell>
                      <TableCell>
                        <Badge variant='outline' className='font-normal'>
                          {t(`sms.channels.form.provider.${channel.provider}`)}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-xs'>
                        {channel.signature}
                      </TableCell>
                      <TableCell>
                        {channel.is_default ? (
                          <Badge
                            variant='outline'
                            className='border-emerald-200 bg-emerald-50 font-normal text-emerald-700'
                          >
                            {t('sms.channels.badgeDefault')}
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
                            channel.is_active &&
                              'border-emerald-200 bg-emerald-50 text-emerald-700'
                          )}
                        >
                          {channel.is_active
                            ? t('tenants.common.enabled')
                            : t('tenants.common.disabled')}
                        </Badge>
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {(canUpdate ||
                            (canDelete && !channel.is_default)) && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              {canUpdate && (
                                <DropdownMenuItem
                                  onClick={() =>
                                    setForm({
                                      open: true,
                                      mode: 'edit',
                                      channel,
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
                              {canDelete && !channel.is_default && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    variant='destructive'
                                    onClick={() => {
                                      setDeleteError(null)
                                      setDeleteTarget(channel)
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
            disabled={channelsQuery.isFetching}
          />
        </section>

        <SmsChannelDialog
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
                {t('sms.channels.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('sms.channels.deleteDesc')}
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
