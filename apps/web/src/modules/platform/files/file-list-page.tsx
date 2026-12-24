import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteFile,
  getFileDownloadUrl,
  getUploadConfig,
  listFiles,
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
  FacetFilter,
  PageHeader,
  TablePager,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { Check, Copy, Link2, Search, Trash2, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import type { FileAssetPublic } from '@/api/generated'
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
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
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
  listActionCellClass,
  listActionHeaderClass,
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  filesQueryKey,
  formatFileSize,
  getFileErrorMessage,
  type FilesSearchParams,
} from './file-helpers'
import { FileUploadDialog } from './file-upload-dialog'

export function FileListPage({
  search,
  onSearchChange,
}: {
  search: FilesSearchParams
  onSearchChange: (next: FilesSearchParams) => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:file:list')
  const canUpload = useHasPermission('system:file:upload')
  const canDelete = useHasPermission('system:file:delete')

  const [keywordInput, setKeywordInput] = useState(search.keyword ?? '')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<FileAssetPublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [linkLoadingId, setLinkLoadingId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const filesQuery = useQuery({
    queryKey: filesQueryKey(actorId, tenantId, {
      keyword: search.keyword,
      storage_provider: search.storage_provider,
      is_public: search.is_public,
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listFiles({
        keyword: search.keyword,
        storage_provider: search.storage_provider,
        is_public: search.is_public,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const uploadConfigQuery = useQuery({
    queryKey: [...filesQueryKey(actorId, tenantId, {}), 'upload-config'],
    queryFn: getUploadConfig,
    enabled: canUpload && uploadOpen,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteFile(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: filesQueryKey(actorId, tenantId, {}),
      })
      if (removed) {
        toast.success(t('files.list.deleted', { name: removed.original_name }))
      }
    },
    onError: (error) => setDeleteError(getFileErrorMessage(error, t)),
  })

  async function copyDownloadLink(file: FileAssetPublic) {
    setLinkLoadingId(file.id)
    try {
      const result = await getFileDownloadUrl(file.id)
      await navigator.clipboard.writeText(result.url)
      setCopiedId(file.id)
      setTimeout(() => {
        setCopiedId((current) => (current === file.id ? null : current))
      }, 1500)
    } catch (error) {
      toast.error(getFileErrorMessage(error, t))
    } finally {
      setLinkLoadingId(null)
    }
  }

  const items = filesQuery.data?.items ?? []
  const total = filesQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:file:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('files.list.title')}
          description={t('files.list.desc')}
          showScopeBadge={false}
          actions={
            canUpload ? (
              <Button type='button' onClick={() => setUploadOpen(true)}>
                <Upload className='size-4' aria-hidden='true' />
                {t('files.list.upload')}
              </Button>
            ) : undefined
          }
        />
        {!canUpload && !canDelete && (
          <p className='text-xs text-muted-foreground'>
            {t('files.list.readOnlyHint')}
          </p>
        )}
        {filesQuery.isError && (
          <ErrorBox message={getFileErrorMessage(filesQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center'>
            <div className='relative w-full sm:max-w-xs'>
              <Search className='pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground' />
              <Input
                className='h-9 ps-9'
                placeholder={t('files.list.searchPlaceholder')}
                aria-label={t('files.list.searchPlaceholder')}
                value={keywordInput}
                onChange={(event) => {
                  const next = event.target.value
                  setKeywordInput(next)
                  onSearchChange({
                    ...search,
                    keyword: next.trim() || undefined,
                  })
                  setPage(1)
                }}
              />
            </div>
            <FacetFilter
              title={t('files.list.filterProvider')}
              value={search.storage_provider ?? ''}
              options={[
                {
                  value: 'local',
                  label: t('files.channels.form.provider.local'),
                },
                { value: 's3', label: t('files.channels.form.provider.s3') },
              ]}
              onChange={(value) => {
                onSearchChange({
                  ...search,
                  storage_provider: value || undefined,
                })
                setPage(1)
              }}
            />
            <FacetFilter
              title={t('files.list.filterVisibility')}
              value={
                search.is_public === undefined ? '' : String(search.is_public)
              }
              options={[
                { value: 'true', label: t('files.list.public') },
                { value: 'false', label: t('files.list.private') },
              ]}
              onChange={(value) => {
                onSearchChange({
                  ...search,
                  is_public: value === '' ? undefined : value === 'true',
                })
                setPage(1)
              }}
            />
            {Boolean(
              keywordInput ||
              search.keyword ||
              search.storage_provider ||
              search.is_public !== undefined
            ) && (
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
                  <TableHead>{t('files.list.colName')}</TableHead>
                  <TableHead>{t('files.list.colSize')}</TableHead>
                  <TableHead>{t('files.list.colType')}</TableHead>
                  <TableHead>{t('files.list.colProvider')}</TableHead>
                  <TableHead>{t('files.list.colVisibility')}</TableHead>
                  <TableHead>{t('files.list.colCreated')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filesQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={7} rowCount={5} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className='p-6'>
                      <EmptyState
                        title={
                          search.keyword ||
                          search.storage_provider ||
                          search.is_public !== undefined
                            ? t('tenants.table.emptyFiltered')
                            : t('tenants.table.emptyData')
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  items.map((file) => (
                    <TableRow key={file.id} className='group/row'>
                      <TableCell className='max-w-64'>
                        <p
                          className='truncate font-medium'
                          title={file.original_name}
                        >
                          {file.original_name}
                        </p>
                      </TableCell>
                      <TableCell className='text-muted-foreground tabular-nums'>
                        {formatFileSize(file.size)}
                      </TableCell>
                      <TableCell className='font-mono text-xs text-muted-foreground'>
                        {file.extension || '—'}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className='font-normal uppercase'
                        >
                          {file.storage_provider}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            file.is_public
                              ? 'border-sky-200 bg-sky-50 text-sky-700'
                              : ''
                          )}
                        >
                          {file.is_public
                            ? t('files.list.public')
                            : t('files.list.private')}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        {formatShortDate(file.created_at ?? null)}
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          <ListIconAction
                            label={t('files.list.download')}
                            disabled={linkLoadingId === file.id}
                            onClick={() => copyDownloadLink(file)}
                          >
                            {copiedId === file.id ? (
                              <Check
                                className='size-4 text-emerald-600'
                                aria-hidden='true'
                              />
                            ) : linkLoadingId === file.id ? (
                              <Copy
                                className='size-4 animate-pulse'
                                aria-hidden='true'
                              />
                            ) : (
                              <Link2 className='size-4' aria-hidden='true' />
                            )}
                          </ListIconAction>
                          {canDelete && (
                            <ListRowActionMenu
                              label={t('tenants.table.actions')}
                            >
                              <DropdownMenuItem
                                variant='destructive'
                                onClick={() => {
                                  setDeleteError(null)
                                  setDeleteTarget(file)
                                }}
                              >
                                <Trash2
                                  className='size-4'
                                  aria-hidden='true'
                                />
                                {t('tenants.common.delete')}
                              </DropdownMenuItem>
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
            disabled={filesQuery.isFetching}
          />
        </section>

        <FileUploadDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          config={uploadConfigQuery.data ?? null}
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
                {t('files.list.deleteTitle', {
                  name: deleteTarget?.original_name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('files.list.deleteDesc')}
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
