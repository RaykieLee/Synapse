import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  deleteDictionaryItem,
  deleteDictionaryType,
  listAllDictionaryTypes,
  listDictionaryItems,
} from '@/modules/platform/api/configuration'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import {
  EmptyState,
  ErrorBox,
  PageHeader,
} from '@/modules/platform/tenants/tenant-shared'
import { FolderPlus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type {
  DictionaryItemPublic,
  DictionaryTypePublic,
} from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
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
import {
  dictionariesQueryKey,
  dictionaryItemsQueryKey,
  getConfigurationErrorMessage,
} from './configuration-helpers'
import {
  DictionaryItemDialog,
  DictionaryTypeDialog,
  closedItemForm,
  closedTypeForm,
  type DictionaryItemFormState,
  type DictionaryTypeFormState,
} from './dictionary-dialogs'
import { DictionaryItemsPanel } from './dictionary-items-panel'
import { DictionaryTypeList } from './dictionary-type-list'

type DeleteState =
  | { kind: 'type'; target: DictionaryTypePublic }
  | { kind: 'item'; target: DictionaryItemPublic }
  | null

export function DictionariesPage() {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)

  const canList = useHasPermission('system:dict:list')
  const canCreate = useHasPermission('system:dict:create')
  const canUpdate = useHasPermission('system:dict:update')
  const canDelete = useHasPermission('system:dict:delete')
  const canManage = canCreate || canUpdate || canDelete

  const [typeKeyword, setTypeKeyword] = useState('')
  const [itemKeyword, setItemKeyword] = useState('')
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null)
  const [typeForm, setTypeForm] =
    useState<DictionaryTypeFormState>(closedTypeForm)
  const [itemForm, setItemForm] =
    useState<DictionaryItemFormState>(closedItemForm)
  const [deleteState, setDeleteState] = useState<DeleteState>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const typesQuery = useQuery({
    queryKey: dictionariesQueryKey(actorId, tenantId),
    queryFn: listAllDictionaryTypes,
    enabled: canList,
  })

  const effectiveTypeId =
    selectedTypeId &&
    typesQuery.data?.some((type) => type.id === selectedTypeId)
      ? selectedTypeId
      : (typesQuery.data?.[0]?.id ?? null)

  const itemsQuery = useQuery({
    queryKey: dictionaryItemsQueryKey(
      actorId,
      tenantId,
      effectiveTypeId ?? 'none',
      itemKeyword.trim()
    ),
    queryFn: () =>
      listDictionaryItems({
        type_id: effectiveTypeId ?? undefined,
        page: 1,
        page_size: 200,
        keyword: itemKeyword.trim() || undefined,
      }),
    enabled: canList && Boolean(effectiveTypeId),
  })

  const filteredTypes = useMemo(() => {
    const needle = typeKeyword.trim().toLowerCase()
    const types = typesQuery.data ?? []
    if (!needle) return types
    return types.filter(
      (type) =>
        type.name.toLowerCase().includes(needle) ||
        type.code.toLowerCase().includes(needle)
    )
  }, [typesQuery.data, typeKeyword])

  const selectedType = typesQuery.data?.find(
    (type) => type.id === effectiveTypeId
  )

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!deleteState) return
      if (deleteState.kind === 'type') {
        await deleteDictionaryType(deleteState.target.id)
      } else {
        await deleteDictionaryItem(deleteState.target.id)
      }
    },
    onSuccess: async () => {
      const removed = deleteState
      setDeleteState(null)
      setDeleteError(null)
      await queryClient.invalidateQueries({
        queryKey: dictionariesQueryKey(actorId, tenantId),
      })
      await queryClient.invalidateQueries({
        queryKey: dictionaryItemsQueryKey(
          actorId,
          tenantId,
          effectiveTypeId ?? 'none'
        ).slice(0, -1),
      })
      if (removed?.kind === 'type') {
        toast.success(
          t('configuration.dictionaries.typeDeleted', {
            name: removed.target.name,
          })
        )
        if (selectedTypeId === removed.target.id) setSelectedTypeId(null)
      } else if (removed) {
        toast.success(
          t('configuration.dictionaries.itemDeleted', {
            name: removed.target.label,
          })
        )
      }
    },
    onError: (error) => setDeleteError(getConfigurationErrorMessage(error, t)),
  })

  return (
    <PermissionGuard permission='system:dict:list'>
      <div className='space-y-6'>
        <PageHeader
          title={t('configuration.dictionaries.title')}
          description={t('configuration.dictionaries.desc')}
          showScopeBadge={false}
          actions={
            canCreate ? (
              <Button
                type='button'
                onClick={() => setTypeForm({ open: true, mode: 'create' })}
              >
                <Plus className='size-4' aria-hidden='true' />
                {t('configuration.dictionaries.createType')}
              </Button>
            ) : undefined
          }
        />
        {!canManage && (
          <p className='text-xs text-muted-foreground'>
            {t('configuration.dictionaries.readOnlyHint')}
          </p>
        )}

        {typesQuery.isError && (
          <ErrorBox
            message={getConfigurationErrorMessage(typesQuery.error, t)}
          />
        )}

        <div className='grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]'>
          <DictionaryTypeList
            types={filteredTypes}
            loading={typesQuery.isLoading}
            keyword={typeKeyword}
            activeTypeId={effectiveTypeId}
            canCreate={canCreate}
            onKeywordChange={setTypeKeyword}
            onSelect={setSelectedTypeId}
            onCreate={() => setTypeForm({ open: true, mode: 'create' })}
          />

          {effectiveTypeId ? (
            <DictionaryItemsPanel
              selectedType={selectedType}
              itemsQuery={itemsQuery}
              itemKeyword={itemKeyword}
              canCreate={canCreate}
              canUpdate={canUpdate}
              canDelete={canDelete}
              onItemKeywordChange={setItemKeyword}
              onEditType={() =>
                setTypeForm({ open: true, mode: 'edit', type: selectedType })
              }
              onDeleteType={() => {
                if (!selectedType) return
                setDeleteError(null)
                setDeleteState({ kind: 'type', target: selectedType })
              }}
              onCreateItem={() =>
                setItemForm({
                  open: true,
                  mode: 'create',
                  typeId: effectiveTypeId,
                })
              }
              onEditItem={(item) =>
                setItemForm({
                  open: true,
                  mode: 'edit',
                  item,
                  typeId: item.type_id,
                })
              }
              onDeleteItem={(item) => {
                setDeleteError(null)
                setDeleteState({ kind: 'item', target: item })
              }}
            />
          ) : (
            <section className='rounded-xl border bg-card p-4 shadow-sm sm:p-5'>
              <EmptyState
                title={
                  typesQuery.isLoading
                    ? t('common.loading')
                    : t('configuration.dictionaries.noTypeSelected')
                }
                action={
                  canCreate && !typesQuery.isLoading ? (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() =>
                        setTypeForm({ open: true, mode: 'create' })
                      }
                    >
                      <FolderPlus className='me-1 size-4' aria-hidden='true' />
                      {t('configuration.dictionaries.createType')}
                    </Button>
                  ) : undefined
                }
              />
            </section>
          )}
        </div>

        <DictionaryTypeDialog
          form={typeForm}
          onOpenChange={(open) => setTypeForm((prev) => ({ ...prev, open }))}
        />
        <DictionaryItemDialog
          form={itemForm}
          types={typesQuery.data ?? []}
          onOpenChange={(open) => setItemForm((prev) => ({ ...prev, open }))}
        />

        <AlertDialog
          open={Boolean(deleteState)}
          onOpenChange={(open) => {
            if (!open) {
              setDeleteState(null)
              setDeleteError(null)
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {deleteState?.kind === 'type'
                  ? t('configuration.dictionaries.deleteTypeTitle', {
                      name: deleteState.target.name,
                    })
                  : t('configuration.dictionaries.deleteItemTitle', {
                      name: deleteState?.target.label ?? '',
                    })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {deleteState?.kind === 'type'
                  ? t('configuration.dictionaries.deleteTypeDesc')
                  : t('configuration.dictionaries.deleteItemDesc')}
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
