import { type ReactNode, useState } from 'react'
import { CheckIcon, PlusCircledIcon } from '@radix-ui/react-icons'
import { Link } from '@tanstack/react-router'
import {
  Archive,
  CheckCircle2,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Clock,
  PauseCircle,
  ShieldAlert,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react'
import type { TenantLifecycleStatus } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  GOVERNANCE_PAGE_SIZES,
  type GovernancePageSize,
} from './tenant-helpers'

export const panelClass =
  'rounded-xl border bg-card text-card-foreground shadow-sm'

export function PageHeader({
  title,
  description,
  actions,
  showScopeBadge = true,
  className,
}: {
  title: ReactNode
  description: ReactNode
  actions?: ReactNode
  showScopeBadge?: boolean
  className?: string
}) {
  const { t } = useI18n()
  return (
    <header className={cn('space-y-3', className)}>
      <div className='flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between'>
        <div className='space-y-1.5'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-semibold tracking-tight'>{title}</h1>
            {showScopeBadge && (
              <Badge variant='secondary' className='gap-1 font-normal'>
                <ShieldAlert className='size-3.5' aria-hidden='true' />
                {t('tenants.governance.badge')}
              </Badge>
            )}
          </div>
          <p className='max-w-3xl text-sm leading-relaxed text-muted-foreground'>
            {description}
          </p>
        </div>
        {actions ? (
          <div className='flex flex-wrap items-center gap-2'>{actions}</div>
        ) : null}
      </div>
      {showScopeBadge && (
        <p className='text-xs text-muted-foreground'>
          {t('tenants.governance.reminder')}
        </p>
      )}
    </header>
  )
}

export function SuperuserGuard({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const user = useAuthStore((s) => s.user)

  if (user && !user.is_superuser) {
    return (
      <Card className='mx-auto max-w-xl'>
        <CardHeader>
          <div className='flex items-center gap-2 text-destructive'>
            <ShieldOff className='size-5' aria-hidden='true' />
            <CardTitle>{t('tenants.governance.forbiddenTitle')}</CardTitle>
          </div>
          <CardDescription>
            {t('tenants.governance.forbiddenDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant='outline'>
            <Link to='/dashboard'>{t('common.goDashboard')}</Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  return <>{children}</>
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div
      role='alert'
      className='rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive'
    >
      {message}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
  className,
}: {
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg bg-muted/20 p-4 text-center',
        className,
      )}
    >
      <p className='text-sm font-medium'>{title}</p>
      {description ? (
        <p className='max-w-md text-xs text-muted-foreground'>{description}</p>
      ) : null}
      {action}
    </div>
  )
}

const lifecycleBadgeStyles: Record<TenantLifecycleStatus, string> = {
  formal:
    'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300',
  trial:
    'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300',
  frozen:
    'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300',
  expired:
    'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300',
  archived:
    'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400',
}

export function LifecycleBadge({
  status = 'formal',
}: {
  status?: TenantLifecycleStatus
}) {
  const { t } = useI18n()
  const Icon =
    status === 'formal'
      ? CheckCircle2
      : status === 'trial'
        ? Sparkles
        : status === 'frozen'
          ? PauseCircle
          : status === 'expired'
            ? Clock
            : Archive
  return (
    <Badge
      variant='outline'
      className={cn('gap-1 font-medium', lifecycleBadgeStyles[status])}
    >
      <Icon className='size-3' aria-hidden='true' />
      <span>{t(`tenant.status.${status}`)}</span>
    </Badge>
  )
}

export function FacetFilter<T extends string>({
  title,
  value,
  options,
  onChange,
  disabled = false,
}: {
  title: string
  value: T | ''
  options: Array<{ value: T; label: string }>
  onChange: (value: T | '') => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const selected = options.find((opt) => opt.value === value)

  return (
    <Popover
      open={disabled ? false : open}
      onOpenChange={(nextOpen) => {
        if (!disabled) setOpen(nextOpen)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={disabled}
          className='h-8 border-dashed'
        >
          <PlusCircledIcon className='size-4' aria-hidden='true' />
          <span>{title}</span>
          {selected ? (
            <>
              <Separator orientation='vertical' className='mx-1 h-4' />
              <Badge
                variant='secondary'
                className='rounded-sm px-1 font-normal'
              >
                {selected.label}
              </Badge>
            </>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent className='w-52 p-0' align='start'>
        <Command>
          <CommandList>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option.value}
                  disabled={disabled}
                  onSelect={() => {
                    onChange(value === option.value ? '' : option.value)
                    setOpen(false)
                  }}
                >
                  <span
                    className={cn(
                      'flex size-4 items-center justify-center rounded-sm border border-primary',
                      value === option.value
                        ? 'bg-primary text-primary-foreground'
                        : 'opacity-50 [&_svg]:invisible',
                    )}
                  >
                    <CheckIcon className='size-4' aria-hidden='true' />
                  </span>
                  <span className='truncate'>{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            {selected ? (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    className='justify-center'
                    disabled={disabled}
                    onSelect={() => {
                      onChange('')
                      setOpen(false)
                    }}
                  >
                    {t('tenants.table.clearFilter')}
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function ColumnVisibilityMenu<T extends string>({
  columns,
  visibleColumns,
  onToggle,
}: {
  columns: ReadonlyArray<{ key: T; label: string }>
  visibleColumns: ReadonlySet<T>
  onToggle: (key: T) => void
}) {
  const { t } = useI18n()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type='button' variant='outline' size='sm' className='ms-auto h-8'>
          <SlidersHorizontal className='size-4' aria-hidden='true' />
          <span>{t('tenants.table.columns')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='w-44'>
        <DropdownMenuLabel>{t('tenants.table.columns')}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {columns.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.key}
            checked={visibleColumns.has(column.key)}
            onCheckedChange={() => onToggle(column.key)}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function TablePager({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  disabled = false,
}: {
  page: number
  pageSize: GovernancePageSize
  total: number
  onPageChange: (nextPage: number) => void
  onPageSizeChange: (nextSize: GovernancePageSize) => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const currentPage = Math.min(page, totalPages)

  return (
    <div className='flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between'>
      <div className='flex items-center gap-2 text-xs text-muted-foreground'>
        <span>{t('tenants.table.totalCount', { total })}</span>
        <Separator orientation='vertical' className='h-4' />
        <span>{t('tenants.table.rowsPerPage')}</span>
        <Select
          value={String(pageSize)}
          disabled={disabled}
          onValueChange={(value) => {
            const parsed = Number(value)
            if (parsed === 10 || parsed === 20 || parsed === 50) {
              onPageSizeChange(parsed)
            }
          }}
        >
          <SelectTrigger className='h-8 w-[72px]' aria-label={t('tenants.table.rowsPerPage')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent side='top'>
            {GOVERNANCE_PAGE_SIZES.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className='flex items-center justify-between gap-2 sm:justify-end'>
        <span className='text-xs font-medium text-muted-foreground'>
          {t('tenants.table.pageOf', { page: currentPage, total: totalPages })}
        </span>
        <div className='flex items-center gap-1'>
          <Button
            type='button'
            variant='outline'
            size='icon'
            className='size-8'
            disabled={disabled || currentPage <= 1}
            aria-label={t('tenants.table.firstPage')}
            onClick={() => onPageChange(1)}
          >
            <ChevronFirst className='size-4' aria-hidden='true' />
          </Button>
          <Button
            type='button'
            variant='outline'
            size='icon'
            className='size-8'
            disabled={disabled || currentPage <= 1}
            aria-label={t('tenants.table.prevPage')}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          >
            <ChevronLeft className='size-4' aria-hidden='true' />
          </Button>
          <Button
            type='button'
            variant='outline'
            size='icon'
            className='size-8'
            disabled={disabled || currentPage >= totalPages}
            aria-label={t('tenants.table.nextPage')}
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          >
            <ChevronRight className='size-4' aria-hidden='true' />
          </Button>
          <Button
            type='button'
            variant='outline'
            size='icon'
            className='size-8'
            disabled={disabled || currentPage >= totalPages}
            aria-label={t('tenants.table.lastPage')}
            onClick={() => onPageChange(totalPages)}
          >
            <ChevronLast className='size-4' aria-hidden='true' />
          </Button>
        </div>
      </div>
    </div>
  )
}
