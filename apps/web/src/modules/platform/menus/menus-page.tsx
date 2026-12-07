import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { deleteMenu, listAllMenus } from '@/modules/platform/api/menus'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  ErrorBox,
  FacetFilter,
  PageHeader,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { Plus, Search, X } from 'lucide-react'
import { toast } from 'sonner'
import type { MenuPublic } from '@/api/generated'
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
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MenuFormDialog, type MenuFormState } from './menu-form-dialog'
import {
  MENU_TYPES,
  type MenusSearchParams,
  buildMenuTree,
  collectExpandableIds,
  filterMenuTree,
  getMenusErrorMessage,
  menusQueryKey,
  mergeMenusSearch,
} from './menu-helpers'
import { MenuTreeTable, type MenuRowActions } from './menu-tree-table'

export function MenusPage({ search }: { search: MenusSearchParams }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:menu:list')
  const canCreate = useHasPermission('system:menu:create')
  const canUpdate = useHasPermission('system:menu:update')
  const canDelete = useHasPermission('system:menu:delete')
  const canManage = canCreate || canUpdate || canDelete

  const keyword = search.keyword ?? ''
  const typeFilter = search.type
  const [searchInput, setSearchInput] = useState(keyword)
  const [lastSyncedKeyword, setLastSyncedKeyword] = useState(keyword)
  if (keyword !== lastSyncedKeyword) {
    setLastSyncedKeyword(keyword)
    setSearchInput(keyword)
  }

  const updateSearch = useCallback(
    (next: Partial<MenusSearchParams>) => {
      void navigate({
        to: '/system/menus',
        search: (prev) => mergeMenusSearch(prev as MenusSearchParams, next),
        replace: true,
      })
    },
    [navigate]
  )

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === keyword) return
    const timer = window.setTimeout(() => {
      updateSearch({ keyword: trimmed || undefined })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput, keyword, updateSearch])

  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set())
  const [formState, setFormState] = useState<MenuFormState>({
    open: false,
    mode: 'create',
    menu: null,
    defaultParentId: null,
  })
  const [deleteTarget, setDeleteTarget] = useState<MenuPublic | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const menusQuery = useQuery({
    queryKey: menusQueryKey(actorId, currentTenantId),
    queryFn: listAllMenus,
    enabled: canList,
  })

  const deleteMutation = useMutation({
    mutationFn: (menuId: string) => deleteMenu(menuId),
    onSuccess: async () => {
      const removedTitle = deleteTarget?.title ?? ''
      setDeleteTarget(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: menusQueryKey(actorId, currentTenantId),
      })
      await queryClient.invalidateQueries({
        queryKey: ['synapse', actorId ?? 'anonymous'],
      })
      toast.success(t('menus.deletedToast', { name: removedTitle }))
    },
    onError: (error) => setDeleteError(getMenusErrorMessage(error, t)),
  })

  const fullTree = useMemo(
    () => buildMenuTree(menusQuery.data ?? []),
    [menusQuery.data]
  )
  const visibleTree = useMemo(
    () => filterMenuTree(fullTree, keyword, typeFilter),
    [fullTree, keyword, typeFilter]
  )
  const expandableIds = useMemo(
    () => collectExpandableIds(visibleTree),
    [visibleTree]
  )
  const hasFilters = Boolean(keyword || typeFilter)

  const rowActions = useMemo<MenuRowActions>(
    () => ({
      canCreate,
      canUpdate,
      canDelete,
      forceExpanded: Boolean(keyword.trim()),
      collapsedIds,
      onToggleCollapse: (menuId) =>
        setCollapsedIds((previous) => {
          const next = new Set(previous)
          if (next.has(menuId)) next.delete(menuId)
          else next.add(menuId)
          return next
        }),
      onAddChild: (parent) =>
        setFormState({
          open: true,
          mode: 'create',
          menu: null,
          defaultParentId: parent.id,
          defaultType: parent.type === 'button' ? 'button' : 'menu',
        }),
      onEdit: (menu) =>
        setFormState({
          open: true,
          mode: 'edit',
          menu,
          defaultParentId: menu.parent_id,
        }),
      onDelete: (menu) => {
        setDeleteError(null)
        setDeleteTarget(menu)
      },
    }),
    [canCreate, canUpdate, canDelete, collapsedIds, keyword]
  )

  return (
    <PermissionGuard permission='system:menu:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('menus.title')}
          description={t('menus.desc')}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() =>
                  setFormState({
                    open: true,
                    mode: 'create',
                    menu: null,
                    defaultParentId: null,
                  })
                }
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('menus.createButton')}
              </Button>
            ) : undefined
          }
        />
        {!canManage && (
          <p className='text-xs text-muted-foreground'>
            {t('menus.permissionHint')}
          </p>
        )}

        <section className={cn(panelClass, 'p-4 sm:p-5')}>
          <div className='space-y-4'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex flex-wrap items-center gap-2'>
                <div className='relative w-full sm:w-64'>
                  <Search
                    className='pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground'
                    aria-hidden='true'
                  />
                  <Input
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder={t('menus.searchPlaceholder')}
                    aria-label={t('menus.searchPlaceholder')}
                    className='h-8 pl-8'
                  />
                </div>
                <FacetFilter
                  title={t('menus.filterType')}
                  value={typeFilter ?? ''}
                  options={MENU_TYPES.map((menuType) => ({
                    value: menuType,
                    label: t(`menus.type.${menuType}`),
                  }))}
                  onChange={(value) =>
                    updateSearch({ type: value || undefined })
                  }
                />
                {hasFilters && (
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-8 px-2 text-xs'
                    onClick={() => {
                      setSearchInput('')
                      updateSearch({ keyword: undefined, type: undefined })
                    }}
                  >
                    <X className='size-3.5' aria-hidden='true' />
                    {t('tenants.table.resetFilters')}
                  </Button>
                )}
              </div>

              {expandableIds.length > 0 && (
                <div className='flex items-center gap-1'>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-8 text-xs'
                    onClick={() => setCollapsedIds(new Set())}
                  >
                    {t('menus.expandAll')}
                  </Button>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-8 text-xs'
                    onClick={() => setCollapsedIds(new Set(expandableIds))}
                  >
                    {t('menus.collapseAll')}
                  </Button>
                </div>
              )}
            </div>

            {menusQuery.isError && (
              <ErrorBox message={getMenusErrorMessage(menusQuery.error, t)} />
            )}

            <MenuTreeTable
              tree={visibleTree}
              isLoading={menusQuery.isLoading}
              hasFilters={hasFilters}
              actions={rowActions}
            />
          </div>
        </section>

        <MenuFormDialog
          formState={formState}
          tree={fullTree}
          onOpenChange={(open) => setFormState((prev) => ({ ...prev, open }))}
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
                {t('menus.deleteTitle', { name: deleteTarget?.title ?? '' })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('menus.deleteDesc')}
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
                  if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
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
