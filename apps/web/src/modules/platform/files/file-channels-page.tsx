import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteStorageChannel,
  listStorageChannels,
  testStorageChannel,
} from '@/modules/platform/api/files'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  formatShortDate,
  type GovernancePageSize,
} from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  PageHeader,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { Loader2, Pencil, Plus, Trash2, Zap } from 'lucide-react'
import { toast } from 'sonner'
import type { FileStorageChannelPublic } from '@/api/generated'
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
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  FileChannelDialog,
  closedChannelForm,
  type ChannelFormState,
} from './file-channel-dialog'
import { getFileErrorMessage, storageChannelsQueryKey } from './file-helpers'

export function FileChannelsPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:file:channel:list')
  const canCreate = useHasPermission('system:file:channel:create')
  const canUpdate = useHasPermission('system:file:channel:update')
  const canDelete = useHasPermission('system:file:channel:delete')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState<ChannelFormState>(closedChannelForm)
  const [deleteTarget, setDeleteTarget] =
    useState<FileStorageChannelPublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)

  const channelsQuery = useQuery({
    queryKey: storageChannelsQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listStorageChannels({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteStorageChannel(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: storageChannelsQueryKey(actorId, tenantId),
      })
      if (removed) {
        toast.success(t('files.channels.deleted', { name: removed.name }))
      }
    },
    onError: (error) => setDeleteError(getFileErrorMessage(error, t)),
  })

  async function handleTest(channel: FileStorageChannelPublic) {
    setTestingId(channel.id)
    try {
      const result = await testStorageChannel(channel.id)
      toast.success(
        result.message || t('files.channels.testOk', { name: channel.name })
      )
    } catch (error) {
      toast.error(getFileErrorMessage(error, t))
    } finally {
      setTestingId(null)
    }
  }

  const items = channelsQuery.data?.items ?? []
  const total = channelsQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:file:channel:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('files.channels.title')}
          description={t('files.channels.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('files.channels.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('files.channels.readOnlyHint')}
          </p>
        )}
        {channelsQuery.isError && (
          <ErrorBox message={getFileErrorMessage(channelsQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('files.channels.searchPlaceholder')}
            aria-label={t('files.channels.searchPlaceholder')}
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
                  <TableHead>{t('files.channels.colName')}</TableHead>
                  <TableHead>{t('files.channels.colCode')}</TableHead>
                  <TableHead>{t('files.channels.colProvider')}</TableHead>
                  <TableHead>{t('files.channels.colBucket')}</TableHead>
                  <TableHead>{t('files.channels.colDefault')}</TableHead>
                  <TableHead>{t('files.channels.colStatus')}</TableHead>
                  <TableHead>{t('files.list.colCreated')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {channelsQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={8} rowCount={4} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className='p-6'>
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
                        <Badge
                          variant='outline'
                          className='font-normal uppercase'
                        >
                          {channel.provider}
                        </Badge>
                      </TableCell>
                      <TableCell className='font-mono text-xs text-muted-foreground'>
                        {channel.bucket || '—'}
                      </TableCell>
                      <TableCell>
                        {channel.is_default ? (
                          <Badge
                            variant='outline'
                            className='border-emerald-200 bg-emerald-50 font-normal text-emerald-700'
                          >
                            {t('files.channels.badgeDefault')}
                          </Badge>
                        ) : (
                          <span className='text-muted-foreground'>—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={channel.is_active ? 'outline' : 'secondary'}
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
                      <TableCell className='text-xs text-muted-foreground'>
                        {formatShortDate(channel.updated_at ?? null)}
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {canUpdate && (
                            <ListIconAction
                              label={t('files.channels.test')}
                              disabled={testingId === channel.id}
                              onClick={() => handleTest(channel)}
                            >
                              {testingId === channel.id ? (
                                <Loader2
                                  className='size-4 animate-spin'
                                  aria-hidden='true'
                                />
                              ) : (
                                <Zap className='size-4' aria-hidden='true' />
                              )}
                            </ListIconAction>
                          )}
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

        <FileChannelDialog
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
                {t('files.channels.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('files.channels.deleteDesc')}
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
