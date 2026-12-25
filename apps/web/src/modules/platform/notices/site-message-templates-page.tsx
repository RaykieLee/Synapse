import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteSiteMessageTemplate,
  listSiteMessageTemplates,
} from '@/modules/platform/api/notices'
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
import { Pencil, Plus, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { SiteMessageTemplatePublic } from '@/api/generated'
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
  getNoticesErrorMessage,
  siteMessageTemplatesQueryKey,
} from './notice-helpers'
import {
  SendTestMessageDialog,
  SiteMessageTemplateDialog,
  closedTemplateForm,
} from './site-message-dialogs'

export function SiteMessageTemplatesPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:site-message-template:list')
  const canCreate = useHasPermission('system:site-message-template:create')
  const canUpdate = useHasPermission('system:site-message-template:update')
  const canDelete = useHasPermission('system:site-message-template:delete')
  const canSend = useHasPermission('system:site-message-template:send')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedTemplateForm)
  const [deleteTarget, setDeleteTarget] =
    useState<SiteMessageTemplatePublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [sendTestTarget, setSendTestTarget] =
    useState<SiteMessageTemplatePublic | null>(null)

  const templatesQuery = useQuery({
    queryKey: siteMessageTemplatesQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listSiteMessageTemplates({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteSiteMessageTemplate(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: siteMessageTemplatesQueryKey(actorId, tenantId),
      })
      if (removed) {
        toast.success(t('notices.templates.deleted', { name: removed.name }))
      }
    },
    onError: (error) => setDeleteError(getNoticesErrorMessage(error, t)),
  })

  const items = templatesQuery.data?.items ?? []
  const total = templatesQuery.data?.total ?? 0

  return (
    <PermissionGuard permission='system:site-message-template:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('notices.templates.title')}
          description={t('notices.templates.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('notices.templates.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('notices.templates.readOnlyHint')}
          </p>
        )}
        {templatesQuery.isError && (
          <ErrorBox message={getNoticesErrorMessage(templatesQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('notices.templates.searchPlaceholder')}
            aria-label={t('notices.templates.searchPlaceholder')}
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
                  <TableHead>{t('notices.templates.colName')}</TableHead>
                  <TableHead>{t('notices.templates.colCode')}</TableHead>
                  <TableHead>{t('notices.templates.colSender')}</TableHead>
                  <TableHead>{t('notices.templates.colType')}</TableHead>
                  <TableHead>{t('notices.templates.colParams')}</TableHead>
                  <TableHead>{t('notices.templates.colStatus')}</TableHead>
                  <TableHead>{t('notices.colUpdated')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templatesQuery.isLoading ? (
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
                  items.map((template) => (
                    <TableRow key={template.id} className='group/row'>
                      <TableCell className='font-medium'>
                        {template.name}
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {template.code}
                      </TableCell>
                      <TableCell className='text-xs'>
                        {template.sender_name}
                      </TableCell>
                      <TableCell className='text-xs'>{template.type}</TableCell>
                      <TableCell className='max-w-48 truncate font-mono text-xs text-muted-foreground'>
                        {template.params || '—'}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant='outline'
                          className={cn(
                            'font-normal',
                            template.is_active &&
                              'border-emerald-200 bg-emerald-50 text-emerald-700'
                          )}
                        >
                          {template.is_active
                            ? t('tenants.common.enabled')
                            : t('tenants.common.disabled')}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-xs text-muted-foreground'>
                        {formatShortDate(template.updated_at ?? null)}
                      </TableCell>
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {canSend && template.is_active && (
                            <ListIconAction
                              label={t('notices.templates.sendTest')}
                              onClick={() => setSendTestTarget(template)}
                            >
                              <Send className='size-4' aria-hidden='true' />
                            </ListIconAction>
                          )}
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
                                      template,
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
                                      setDeleteTarget(template)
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
            disabled={templatesQuery.isFetching}
          />
        </section>

        <SiteMessageTemplateDialog
          form={form}
          onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
        />
        <SendTestMessageDialog
          template={sendTestTarget}
          onClose={() => setSendTestTarget(null)}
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
                {t('notices.templates.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('notices.templates.deleteDesc')}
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
