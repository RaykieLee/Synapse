import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteMailTemplate,
  listMailTemplates,
  listSimpleMailAccounts,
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
import { Pencil, Plus, Send, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { MailTemplatePublic } from '@/api/generated'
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
  getMailErrorMessage,
  mailAccountsQueryKey,
  mailTemplatesQueryKey,
} from './mail-helpers'
import {
  MailTemplateDialog,
  SendTestMailDialog,
  closedMailTemplateForm,
} from './mail-template-dialog'

export function MailTemplatesPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:mail-template:list')
  const canCreate = useHasPermission('system:mail-template:create')
  const canUpdate = useHasPermission('system:mail-template:update')
  const canDelete = useHasPermission('system:mail-template:delete')
  const canSend = useHasPermission('system:mail-template:send')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedMailTemplateForm)
  const [deleteTarget, setDeleteTarget] = useState<MailTemplatePublic | null>(
    null
  )
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [sendTestTarget, setSendTestTarget] =
    useState<MailTemplatePublic | null>(null)

  const templatesQuery = useQuery({
    queryKey: mailTemplatesQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listMailTemplates({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const accountsQuery = useQuery({
    queryKey: [...mailAccountsQueryKey(actorId, tenantId), 'simple'],
    queryFn: listSimpleMailAccounts,
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteMailTemplate(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: mailTemplatesQueryKey(actorId, tenantId),
      })
      if (removed) {
        toast.success(t('mail.templates.deleted', { name: removed.name }))
      }
    },
    onError: (error) => setDeleteError(getMailErrorMessage(error, t)),
  })

  const items = templatesQuery.data?.items ?? []
  const total = templatesQuery.data?.total ?? 0
  const accounts = accountsQuery.data ?? []
  const accountMap = new Map(accounts.map((account) => [account.id, account]))

  return (
    <PermissionGuard permission='system:mail-template:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('mail.templates.title')}
          description={t('mail.templates.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('mail.templates.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('mail.templates.readOnlyHint')}
          </p>
        )}
        {templatesQuery.isError && (
          <ErrorBox message={getMailErrorMessage(templatesQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('mail.templates.searchPlaceholder')}
            aria-label={t('mail.templates.searchPlaceholder')}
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
                  <TableHead>{t('mail.templates.colName')}</TableHead>
                  <TableHead>{t('mail.templates.colCode')}</TableHead>
                  <TableHead>{t('mail.templates.colAccount')}</TableHead>
                  <TableHead>{t('mail.templates.colTitle')}</TableHead>
                  <TableHead>{t('mail.templates.colStatus')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templatesQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={6} rowCount={4} />
                ) : items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className='p-6'>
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
                        {template.account_id
                          ? (accountMap.get(template.account_id)?.name ??
                            t('mail.templates.form.accountDefault'))
                          : t('mail.templates.form.accountDefault')}
                      </TableCell>
                      <TableCell className='max-w-64 truncate text-xs'>
                        {template.title}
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
                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {canSend && template.is_active && (
                            <ListIconAction
                              label={t('mail.templates.sendTest')}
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

        <MailTemplateDialog
          form={form}
          accounts={accounts}
          onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
        />
        <SendTestMailDialog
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
                {t('mail.templates.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('mail.templates.deleteDesc')}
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
