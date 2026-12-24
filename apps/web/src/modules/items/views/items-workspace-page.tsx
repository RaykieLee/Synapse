import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  formatShortDate,
  type GovernancePageSize,
} from '@/modules/platform/tenants/tenant-helpers'
import {
  EmptyState,
  ErrorBox,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import {
  Layers,
  ListTodo,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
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
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  listActionCellClass,
  listActionHeaderClass,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTableSkeletonRows } from '@/components/data-table'
import type { ItemPublic } from '../api/generated'
import {
  deleteWorkspaceItem,
  downloadWorkspaceImportTemplate,
  exportWorkspaceItems,
  listWorkspaceItems,
} from '../api/items'
import { ItemDialog, closedItemForm } from './item-dialogs'
import { getItemsErrorMessage } from './item-helpers'
import { ItemImportDialog } from './item-import-dialog'

export function ItemsWorkspacePage({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const workspace = useActiveWorkspace()

  const canList = hasPermission(
    permissions,
    'business:item:list',
    Boolean(user?.is_superuser)
  )
  const canCreate = hasPermission(
    permissions,
    'business:item:create',
    Boolean(user?.is_superuser)
  )
  const canUpdate = hasPermission(
    permissions,
    'business:item:update',
    Boolean(user?.is_superuser)
  )
  const canDelete = hasPermission(
    permissions,
    'business:item:delete',
    Boolean(user?.is_superuser)
  )
  const canWrite =
    (canCreate || canUpdate || canDelete) && workspace?.status !== 'archived'

  const [keywordInput, setKeywordInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedItemForm)
  const [importOpen, setImportOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ItemPublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const itemsQuery = useQuery({
    queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'items', {
      page,
      page_size: pageSize,
      keyword: keyword || undefined,
    }),
    queryFn: () =>
      listWorkspaceItems({
        workspaceId,
        page,
        page_size: pageSize,
        keyword: keyword || undefined,
      }),
    enabled: canList && Boolean(workspaceId),
  })

  const deleteMutation = useMutation({
    mutationFn: () =>
      deleteWorkspaceItem({ workspaceId, itemId: deleteTarget!.id }),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'items'),
      })
      if (removed) {
        toast.success(t('items.deleted', { name: removed.title }))
      }
    },
    onError: (error) => setDeleteError(getItemsErrorMessage(error, t)),
  })

  async function handleExport() {
    try {
      const blob = await exportWorkspaceItems({ workspaceId })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'items.csv'
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      toast.error(getItemsErrorMessage(error, t))
    }
  }

  async function handleDownloadTemplate() {
    try {
      const blob = await downloadWorkspaceImportTemplate({ workspaceId })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'items-import-template.csv'
      anchor.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      toast.error(getItemsErrorMessage(error, t))
    }
  }

  const items = itemsQuery.data?.items ?? []
  const total = itemsQuery.data?.total ?? 0

  return (
    <div className='space-y-6'>
      <header className='space-y-3'>
        <div className='flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between'>
          <div className='space-y-1.5'>
            <div className='flex flex-wrap items-center gap-2'>
              <h1 className='flex items-center gap-2 text-2xl font-semibold tracking-tight'>
                <ListTodo className='size-6 text-primary' aria-hidden='true' />
                {t('items.title')}
              </h1>
              {workspace && (
                <>
                  <Badge variant='secondary'>
                    <Layers className='me-1 size-3' aria-hidden='true' />
                    {workspace.name}
                  </Badge>
                  <Badge variant='outline'>
                    {t(`role.${workspace.my_role}`)}
                  </Badge>
                  {workspace.status === 'archived' && (
                    <Badge variant='destructive'>{t('common.archived')}</Badge>
                  )}
                </>
              )}
            </div>
            <p className='max-w-3xl text-sm leading-relaxed text-muted-foreground'>
              {t('items.desc')}
            </p>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            {canCreate && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={!canWrite}
                onClick={() => setImportOpen(true)}
              >
                <Upload className='me-1.5 size-4' aria-hidden='true' />
                {t('items.import')}
              </Button>
            )}
            {canList && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => void handleExport()}
              >
                {t('items.export')}
              </Button>
            )}
            {canCreate && (
              <Button
                type='button'
                size='sm'
                disabled={!canWrite}
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='me-1.5 size-4' aria-hidden='true' />
                {t('items.create')}
              </Button>
            )}
          </div>
        </div>
        {!canWrite && canCreate && (
          <p className='text-xs text-muted-foreground'>
            {t('items.readOnlyHint')}
          </p>
        )}
      </header>

      {!canList ? (
        <ErrorBox message={t('items.noPermission')} />
      ) : (
        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='mb-4 flex flex-col gap-3 sm:flex-row sm:items-center'>
            <div className='relative w-full sm:max-w-xs'>
              <Search className='pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground' />
              <Input
                className='h-9 ps-9'
                placeholder={t('items.searchPlaceholder')}
                aria-label={t('items.searchPlaceholder')}
                value={keywordInput}
                onChange={(event) => {
                  const next = event.target.value
                  setKeywordInput(next)
                  setKeyword(next.trim())
                  setPage(1)
                }}
              />
            </div>
            {Boolean(keywordInput || keyword) && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-8 px-2 text-xs'
                onClick={() => {
                  setKeywordInput('')
                  setKeyword('')
                  setPage(1)
                }}
              >
                <X className='me-1 size-3.5' aria-hidden='true' />
                {t('common.reset')}
              </Button>
            )}
            {canList && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                onClick={() => void itemsQuery.refetch()}
              >
                <RefreshCw className='me-1.5 size-4' aria-hidden='true' />
                {t('common.refresh')}
              </Button>
            )}
            {canCreate && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                onClick={() => void handleDownloadTemplate()}
              >
                {t('items.importTemplate')}
              </Button>
            )}
          </div>

          {itemsQuery.isError && (
            <ErrorBox message={getItemsErrorMessage(itemsQuery.error, t)} />
          )}

          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('items.colTitle')}</TableHead>
                  <TableHead>{t('items.colDescription')}</TableHead>
                  <TableHead>{t('items.colUpdated')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {itemsQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={4} rowCount={5} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className='p-6'>
                      <EmptyState
                        title={
                          keyword
                            ? t('tenants.table.emptyFiltered')
                            : t('items.empty')
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((item) => (
                    <TableRow key={item.id} className='group/row'>
                      <TableCell className='max-w-72'>
                        <p className='truncate font-medium' title={item.title}>
                          {item.title}
                        </p>
                      </TableCell>
                      <TableCell
                        className='max-w-96 truncate text-xs text-muted-foreground'
                        title={item.description ?? undefined}
                      >
                        {item.description || '—'}
                      </TableCell>
                      <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                        {formatShortDate(item.updated_at ?? null)}
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {(canUpdate || canDelete) && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              {canUpdate && (
                                <DropdownMenuItem
                                  disabled={!canWrite}
                                  onClick={() =>
                                    setForm({
                                      open: true,
                                      mode: 'edit',
                                      item,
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
                                    disabled={!canWrite}
                                    onClick={() => {
                                      setDeleteError(null)
                                      setDeleteTarget(item)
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
            disabled={itemsQuery.isFetching}
          />
        </section>
      )}

      <ItemDialog
        form={form}
        workspaceId={workspaceId}
        onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
      />
      <ItemImportDialog
        open={importOpen}
        workspaceId={workspaceId}
        onClose={() => setImportOpen(false)}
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
              {t('items.deleteTitle', { name: deleteTarget?.title ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('items.deleteDesc')}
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
  )
}
