import type { UseQueryResult } from '@tanstack/react-query'
import {
  EmptyState,
  ErrorBox,
  panelClass,
} from '@/modules/platform/tenants/tenant-shared'
import { ListPlus, Pencil, Trash2 } from 'lucide-react'
import type {
  DictionaryItemPublic,
  DictionaryTypePublic,
} from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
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
import { getConfigurationErrorMessage } from './configuration-helpers'

export function DictionaryItemsPanel({
  selectedType,
  itemsQuery,
  itemKeyword,
  canCreate,
  canUpdate,
  canDelete,
  onItemKeywordChange,
  onEditType,
  onDeleteType,
  onCreateItem,
  onEditItem,
  onDeleteItem,
}: {
  selectedType: DictionaryTypePublic | undefined
  itemsQuery: UseQueryResult<{ items: DictionaryItemPublic[] }, unknown>
  itemKeyword: string
  canCreate: boolean
  canUpdate: boolean
  canDelete: boolean
  onItemKeywordChange: (value: string) => void
  onEditType: () => void
  onDeleteType: () => void
  onCreateItem: () => void
  onEditItem: (item: DictionaryItemPublic) => void
  onDeleteItem: (item: DictionaryItemPublic) => void
}) {
  const { t } = useI18n()
  const items = itemsQuery.data?.items ?? []

  return (
    <section className={cn(panelClass, 'min-w-0 p-4 sm:p-5')}>
      <div className='space-y-4'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <h2 className='truncate text-sm font-semibold'>
              {selectedType?.name}
            </h2>
            {canUpdate && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-7 px-2 text-xs'
                onClick={onEditType}
              >
                <Pencil className='me-1 size-3' aria-hidden='true' />
                {t('tenants.common.edit')}
              </Button>
            )}
            {canDelete && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-7 px-2 text-xs text-destructive hover:text-destructive'
                onClick={onDeleteType}
              >
                <Trash2 className='me-1 size-3' aria-hidden='true' />
                {t('tenants.common.delete')}
              </Button>
            )}
          </div>
          {canCreate && (
            <Button type='button' size='sm' onClick={onCreateItem}>
              <ListPlus className='me-1 size-3.5' aria-hidden='true' />
              {t('configuration.dictionaries.createItem')}
            </Button>
          )}
        </div>

        <input
          className='h-8 w-full rounded-md border border-input bg-transparent px-2.5 text-sm sm:w-64'
          placeholder={t('configuration.dictionaries.itemSearchPlaceholder')}
          aria-label={t('configuration.dictionaries.itemSearchPlaceholder')}
          value={itemKeyword}
          onChange={(event) => onItemKeywordChange(event.target.value)}
        />

        {itemsQuery.isError && (
          <ErrorBox
            message={getConfigurationErrorMessage(itemsQuery.error, t)}
          />
        )}

        <div className='overflow-x-auto rounded-lg border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {t('configuration.dictionaries.colLabel')}
                </TableHead>
                <TableHead>
                  {t('configuration.dictionaries.colValue')}
                </TableHead>
                <TableHead>
                  {t('configuration.dictionaries.colColor')}
                </TableHead>
                <TableHead>{t('configuration.dictionaries.colSort')}</TableHead>
                <TableHead>
                  {t('configuration.dictionaries.colStatus')}
                </TableHead>
                <TableHead>
                  {t('configuration.dictionaries.colExtra')}
                </TableHead>
                <TableHead className={listActionHeaderClass}>
                  {t('tenants.table.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {itemsQuery.isLoading ? (
                <DataTableSkeletonRows columnCount={7} rowCount={4} />
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className='p-6'>
                    <EmptyState
                      title={
                        itemKeyword
                          ? t('tenants.table.emptyFiltered')
                          : t('tenants.table.emptyData')
                      }
                    />
                  </TableCell>
                </TableRow>
              ) : (
                items.map((item) => (
                  <TableRow key={item.id} className='group/row'>
                    <TableCell className='font-medium'>{item.label}</TableCell>
                    <TableCell className='font-mono text-xs'>
                      {item.value}
                    </TableCell>
                    <TableCell>
                      {item.color ? (
                        <Badge variant='outline' className='font-normal'>
                          {item.color}
                        </Badge>
                      ) : (
                        <span className='text-muted-foreground'>—</span>
                      )}
                    </TableCell>
                    <TableCell className='text-muted-foreground tabular-nums'>
                      {item.sort}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={item.is_active ? 'outline' : 'secondary'}
                        className={cn(
                          'font-normal',
                          item.is_active &&
                            'border-emerald-200 bg-emerald-50 text-emerald-700'
                        )}
                      >
                        {item.is_active
                          ? t('tenants.common.enabled')
                          : t('tenants.common.disabled')}
                      </Badge>
                    </TableCell>
                    <TableCell
                      className='max-w-48 truncate font-mono text-xs text-muted-foreground'
                      title={item.extra_data ?? undefined}
                    >
                      {item.extra_data || '—'}
                    </TableCell>
                    <TableCell className={listActionCellClass}>
                      <ListRowActions>
                        {(canUpdate || canDelete) && (
                          <ListRowActionMenu
                            label={t('tenants.table.actions')}
                          >
                            {canUpdate && (
                              <DropdownMenuItem
                                onClick={() => onEditItem(item)}
                              >
                                <Pencil className='size-4' aria-hidden='true' />
                                {t('tenants.common.edit')}
                              </DropdownMenuItem>
                            )}
                            {canDelete && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant='destructive'
                                  onClick={() => onDeleteItem(item)}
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
      </div>
    </section>
  )
}
