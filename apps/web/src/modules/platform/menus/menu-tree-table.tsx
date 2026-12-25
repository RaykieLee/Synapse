import { type ReactNode, Fragment } from 'react'
import { MenuIcon } from '@/modules/platform/shell/icon-map'
import { EmptyState } from '@/modules/platform/tenants/tenant-shared'
import {
  ChevronDown,
  ChevronRight,
  Lock,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import type { MenuPublic } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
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
import type { MenuTreeNode, MenuType } from './menu-helpers'

export type MenuRowActions = {
  canCreate: boolean
  canUpdate: boolean
  canDelete: boolean
  forceExpanded: boolean
  collapsedIds: ReadonlySet<string>
  onToggleCollapse: (menuId: string) => void
  onAddChild: (parent: MenuPublic) => void
  onEdit: (menu: MenuPublic) => void
  onDelete: (menu: MenuPublic) => void
}

const TYPE_BADGE_CLASS: Record<MenuType, string> = {
  directory:
    'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-300',
  menu: 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300',
  button:
    'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300',
}

function MenuRow({
  node,
  depth,
  actions,
}: {
  node: MenuTreeNode
  depth: number
  actions: MenuRowActions
}) {
  const { t } = useI18n()
  const menu = node.menu
  const displayTitle = t(menu.title)
  const hasChildren = node.children.length > 0
  const isExpanded = actions.forceExpanded || !actions.collapsedIds.has(menu.id)
  return (
    <Fragment>
      <TableRow className='group/row'>
        <TableCell className='min-w-56'>
          <div
            className='flex items-center gap-1.5'
            style={{ paddingInlineStart: `${Math.min(depth, 6) * 20}px` }}
          >
            {hasChildren ? (
              <button
                type='button'
                className='inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted'
                aria-label={
                  isExpanded ? t('menus.collapseAll') : t('menus.expandAll')
                }
                onClick={() => actions.onToggleCollapse(menu.id)}
              >
                {isExpanded ? (
                  <ChevronDown className='size-4' aria-hidden='true' />
                ) : (
                  <ChevronRight className='size-4' aria-hidden='true' />
                )}
              </button>
            ) : (
              <span className='inline-block w-6 shrink-0' />
            )}
            <MenuIcon
              name={menu.icon}
              className='size-4 shrink-0 text-muted-foreground'
            />
            <span className='min-w-0 truncate font-medium'>{displayTitle}</span>
            {displayTitle !== menu.title && (
              <span className='hidden truncate font-mono text-[11px] text-muted-foreground sm:inline'>
                ({menu.title})
              </span>
            )}
            {hasChildren && !isExpanded && (
              <Badge variant='secondary' className='shrink-0 font-normal'>
                {t('menus.childCount', { count: node.children.length })}
              </Badge>
            )}
          </div>
        </TableCell>
        <TableCell>
          <Badge
            variant='outline'
            className={cn(
              'font-normal',
              TYPE_BADGE_CLASS[(menu.type as MenuType) ?? 'menu']
            )}
          >
            {t(`menus.type.${menu.type as MenuType}`)}
          </Badge>
        </TableCell>
        <TableCell className='max-w-48 truncate font-mono text-xs text-muted-foreground'>
          {menu.permission_code || '—'}
        </TableCell>
        <TableCell className='max-w-56 text-xs text-muted-foreground'>
          {menu.route_path ? (
            <div className='min-w-0'>
              <p className='truncate font-mono'>{menu.route_path}</p>
              {menu.route_name && (
                <p className='truncate font-mono'>{menu.route_name}</p>
              )}
            </div>
          ) : (
            '—'
          )}
        </TableCell>
        <TableCell className='text-xs text-muted-foreground tabular-nums'>
          {menu.sort}
        </TableCell>
        <TableCell className='text-center text-xs text-muted-foreground'>
          {menu.type === 'button' ? '—' : menu.is_visible ? '✓' : '—'}
        </TableCell>
        <TableCell>
          <Badge
            variant={menu.is_active ? 'outline' : 'secondary'}
            className={cn(
              'font-normal',
              menu.is_active &&
                'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
            )}
          >
            {menu.is_active
              ? t('tenants.common.enabled')
              : t('tenants.common.disabled')}
          </Badge>
        </TableCell>
        <TableCell className={listActionCellClass}>
          <ListRowActions>
            {actions.canCreate && (
              <ListIconAction
                label={t('menus.addChild')}
                onClick={() => actions.onAddChild(menu)}
              >
                <Plus className='size-4' aria-hidden='true' />
              </ListIconAction>
            )}
            {(actions.canUpdate || actions.canDelete) && (
              <ListRowActionMenu label={t('tenants.table.actions')}>
                {actions.canUpdate && (
                  <DropdownMenuItem onClick={() => actions.onEdit(menu)}>
                    <Pencil className='size-4' aria-hidden='true' />
                    {t('tenants.common.edit')}
                  </DropdownMenuItem>
                )}
                {actions.canDelete &&
                  (hasChildren ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled>
                        <Lock className='size-4' aria-hidden='true' />
                        {t('menus.hasChildrenHint')}
                      </DropdownMenuItem>
                    </>
                  ) : (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant='destructive'
                        onClick={() => actions.onDelete(menu)}
                      >
                        <Trash2 className='size-4' aria-hidden='true' />
                        {t('tenants.common.delete')}
                      </DropdownMenuItem>
                    </>
                  ))}
              </ListRowActionMenu>
            )}
          </ListRowActions>
        </TableCell>
      </TableRow>
      {hasChildren &&
        isExpanded &&
        node.children.map((child) => (
          <MenuRow
            key={child.menu.id}
            node={child}
            depth={depth + 1}
            actions={actions}
          />
        ))}
    </Fragment>
  )
}

export function MenuTreeTable({
  tree,
  isLoading,
  hasFilters,
  actions,
}: {
  tree: MenuTreeNode[]
  isLoading: boolean
  hasFilters: boolean
  actions: MenuRowActions
}) {
  const { t } = useI18n()
  let body: ReactNode
  if (isLoading) {
    body = <DataTableSkeletonRows columnCount={8} rowCount={4} />
  } else if (tree.length === 0) {
    body = (
      <TableRow>
        <TableCell colSpan={8} className='p-6'>
          <EmptyState
            title={
              hasFilters
                ? t('tenants.table.emptyFiltered')
                : t('tenants.table.emptyData')
            }
          />
        </TableCell>
      </TableRow>
    )
  } else {
    body = tree.map((node) => (
      <MenuRow key={node.menu.id} node={node} depth={0} actions={actions} />
    ))
  }
  return (
    <div className='overflow-x-auto rounded-lg border'>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('menus.colTitle')}</TableHead>
            <TableHead>{t('menus.colType')}</TableHead>
            <TableHead>{t('menus.colPermission')}</TableHead>
            <TableHead>{t('menus.colRoute')}</TableHead>
            <TableHead>{t('menus.colSort')}</TableHead>
            <TableHead className='text-center'>
              {t('menus.colVisible')}
            </TableHead>
            <TableHead>{t('menus.colStatus')}</TableHead>
            <TableHead className={listActionHeaderClass}>
              {t('tenants.table.actions')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{body}</TableBody>
      </Table>
    </div>
  )
}
