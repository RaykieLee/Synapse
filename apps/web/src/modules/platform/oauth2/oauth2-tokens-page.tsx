import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  listOAuth2Tokens,
  revokeOAuth2Token,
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
import { toast } from 'sonner'
import type { OAuth2AccessTokenPublic } from '@/api/generated'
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
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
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
  getOAuth2ErrorMessage,
  maskToken,
  oauth2TokensQueryKey,
  resolveTokenState,
} from './oauth2-helpers'

export function OAuth2TokensPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:oauth2-token:list')
  const canRevoke = useHasPermission('system:oauth2-token:delete')

  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<GovernancePageSize>(20)
  const [revokeTarget, setRevokeTarget] =
    useState<OAuth2AccessTokenPublic | null>(null)
  const [revokeError, setRevokeError] = useState<string | null>(null)

  const tokensQuery = useQuery({
    queryKey: oauth2TokensQueryKey(actorId, tenantId, {
      keyword: keyword.trim(),
      page,
      page_size: pageSize,
    }),
    queryFn: () =>
      listOAuth2Tokens({
        keyword: keyword.trim() || undefined,
        page,
        page_size: pageSize,
      }),
    enabled: canList,
  })

  const revokeMutation = useMutation({
    mutationFn: () => revokeOAuth2Token(revokeTarget!.id),
    onSuccess: async () => {
      setRevokeTarget(null)
      setRevokeError(null)
      await queryClient.invalidateQueries({
        queryKey: oauth2TokensQueryKey(actorId, tenantId),
      })
      toast.success(t('oauth2.tokens.revokedToast'))
    },
    onError: (error) => setRevokeError(getOAuth2ErrorMessage(error, t)),
  })

  const items = tokensQuery.data?.items ?? []
  const total = tokensQuery.data?.total ?? 0

  const now = useState(() => Date.now())[0]

  return (
    <PermissionGuard permission='system:oauth2-token:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('oauth2.tokens.title')}
          description={t('oauth2.tokens.desc')}
          showScopeBadge={false}
        />
        {!canRevoke && (
          <p className='text-xs text-muted-foreground'>
            {t('oauth2.tokens.readOnlyHint')}
          </p>
        )}
        {tokensQuery.isError && (
          <ErrorBox message={getOAuth2ErrorMessage(tokensQuery.error, t)} />
        )}

        <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
          <input
            className='mb-4 h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm sm:w-72'
            placeholder={t('oauth2.tokens.searchPlaceholder')}
            aria-label={t('oauth2.tokens.searchPlaceholder')}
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
                  <TableHead>{t('oauth2.tokens.colUser')}</TableHead>
                  <TableHead>{t('oauth2.tokens.colClient')}</TableHead>
                  <TableHead>{t('oauth2.tokens.colScopes')}</TableHead>
                  <TableHead>{t('oauth2.tokens.colAccessToken')}</TableHead>
                  <TableHead>{t('oauth2.tokens.colExpires')}</TableHead>
                  <TableHead>{t('oauth2.tokens.colStatus')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('tenants.table.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokensQuery.isLoading ? (
                  <DataTableSkeletonRows columnCount={7} rowCount={5} />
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
                  items.map((token) => {
                    const state = resolveTokenState(token, now)
                    return (
                      <TableRow key={token.id} className='group/row'>
                        <TableCell className='text-xs'>
                          {token.user_full_name || token.user_email || '—'}
                        </TableCell>
                        <TableCell className='font-mono text-xs'>
                          {token.client_id}
                        </TableCell>
                        <TableCell className='max-w-48 truncate text-xs'>
                          {token.scopes || '—'}
                        </TableCell>
                        <TableCell className='font-mono text-xs'>
                          {maskToken(token.access_token)}
                        </TableCell>
                        <TableCell className='text-xs whitespace-nowrap text-muted-foreground'>
                          {new Date(token.expires_at).toLocaleString('zh-CN', {
                            hour12: false,
                          })}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant='outline'
                            className={cn(
                              'font-normal',
                              state === 'active' &&
                                'border-emerald-200 bg-emerald-50 text-emerald-700',
                              state === 'revoked' &&
                                'border-rose-200 bg-rose-50 text-rose-700',
                              state === 'expired' &&
                                'border-amber-200 bg-amber-50 text-amber-700'
                            )}
                          >
                            {state === 'active'
                              ? t('oauth2.tokens.active')
                              : state === 'revoked'
                                ? t('oauth2.tokens.revoked')
                                : t('oauth2.tokens.expired')}
                          </Badge>
                        </TableCell>
                        <TableCell className={listActionCellClass}>
                          <ListRowActions>
                            {canRevoke && state === 'active' && (
                              <ListRowActionMenu
                                label={t('tenants.table.actions')}
                              >
                                <DropdownMenuItem
                                  variant='destructive'
                                  onClick={() => {
                                    setRevokeError(null)
                                    setRevokeTarget(token)
                                  }}
                                >
                                  <Trash2
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                  {t('oauth2.tokens.revoke')}
                                </DropdownMenuItem>
                              </ListRowActionMenu>
                            )}
                          </ListRowActions>
                        </TableCell>
                      </TableRow>
                    )
                  })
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
            disabled={tokensQuery.isFetching}
          />
        </section>

        <AlertDialog
          open={Boolean(revokeTarget)}
          onOpenChange={(open) => {
            if (!open) {
              setRevokeTarget(null)
              setRevokeError(null)
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('oauth2.tokens.revoke')}</AlertDialogTitle>
              <AlertDialogDescription>
                {revokeTarget
                  ? `${revokeTarget.user_email ?? ''} · ${maskToken(revokeTarget.access_token)}`
                  : ''}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {revokeError && <ErrorBox message={revokeError} />}
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className='text-destructive-foreground bg-destructive hover:bg-destructive/90'
                disabled={revokeMutation.isPending}
                onClick={(event) => {
                  event.preventDefault()
                  revokeMutation.mutate()
                }}
              >
                {t('oauth2.tokens.revoke')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PermissionGuard>
  )
}
