import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteSmsTemplate,
  listSimpleSmsChannels,
  listSmsTemplates,
} from '@/modules/platform/api/sms'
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
import type { SmsTemplatePublic } from '@/api/generated'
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
  getSmsErrorMessage,
  smsChannelsQueryKey,
  smsTemplatesQueryKey,
} from './sms-helpers'
import {
  SendTestSmsDialog,
  SmsTemplateDialog,
  closedSmsTemplateForm,
} from './sms-template-dialog'

export function SmsTemplatesPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:sms-template:list')
  const canCreate = useHasPermission('system:sms-template:create')
  const canUpdate = useHasPermission('system:sms-template:update')
  const canDelete = useHasPermission('system:sms-template:delete')
  const canSend = useHasPermission('system:sms-template:send')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [form, setForm] = useState(closedSmsTemplateForm)
  const [deleteTarget, setDeleteTarget] = useState<SmsTemplatePublic | null>(
    null
  )
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [sendTestTarget, setSendTestTarget] =
    useState<SmsTemplatePublic | null>(null)

  const templatesQuery = useQuery({
    queryKey: smsTemplatesQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listSmsTemplates({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const channelsQuery = useQuery({
    queryKey: [...smsChannelsQueryKey(actorId, tenantId), 'simple'],
    queryFn: listSimpleSmsChannels,
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: () => deleteSmsTemplate(deleteTarget!.id),
    onSuccess: async () => {
      const removed = deleteTarget
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: smsTemplatesQueryKey(actorId, tenantId),
      })
      if (removed) {
        toast.success(t('sms.templates.deleted', { name: removed.name }))
      }
    },
    onError: (error) => setDeleteError(getSmsErrorMessage(error, t)),
  })

  const items = templatesQuery.data?.items ?? []
  const total = templatesQuery.data?.total ?? 0
  const channels = channelsQuery.data ?? []
  const channelMap = new Map(channels.map((channel) => [channel.id, channel]))

  return (
    <PermissionGuard permission='system:sms-template:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('sms.templates.title')}
          description={t('sms.templates.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('sms.templates.create')}
              </Button>
            ) : undefined
          }
        />
        {!(canCreate || canUpdate || canDelete) && (
          <p className='text-xs text-muted-foreground'>
            {t('sms.templates.readOnlyHint')}
          </p>
        )}
        {templatesQuery.isError && (
          <ErrorBox message={getSmsErrorMessage(templatesQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('sms.templates.searchPlaceholder')}
            aria-label={t('sms.templates.searchPlaceholder')}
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
                  <TableHead>{t('sms.templates.colName')}</TableHead>
                  <TableHead>{t('sms.templates.colCode')}</TableHead>
                  <TableHead>{t('sms.templates.colType')}</TableHead>
                  <TableHead>{t('sms.templates.colChannel')}</TableHead>
                  <TableHead>{t('sms.templates.colContent')}</TableHead>
                  <TableHead>{t('sms.templates.colStatus')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templatesQuery.isLoading ? (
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
                  items.map((template) => (
                    <TableRow key={template.id} className='group/row'>
                      <TableCell className='font-medium'>
                        {template.name}
                      </TableCell>
                      <TableCell className='font-mono text-xs'>
                        {template.code}
                      </TableCell>
                      <TableCell className='text-xs'>{template.type}</TableCell>
                      <TableCell className='text-xs'>
                        {template.channel_id
                          ? (channelMap.get(template.channel_id)?.name ??
                            t('sms.templates.form.channelDefault'))
                          : t('sms.templates.form.channelDefault')}
                      </TableCell>
                      <TableCell
                        className='max-w-72 truncate text-xs text-muted-foreground'
                        title={template.content}
                      >
                        {template.content}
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
                              label={t('sms.templates.sendTest')}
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

        <SmsTemplateDialog
          form={form}
          channels={channels}
          onOpenChange={(open) => setForm((prev) => ({ ...prev, open }))}
        />
        <SendTestSmsDialog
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
                {t('sms.templates.deleteTitle', {
                  name: deleteTarget?.name ?? '',
                })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('sms.templates.deleteDesc')}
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
