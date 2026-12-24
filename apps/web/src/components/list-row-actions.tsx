import * as React from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export const listActionCellClass =
  'w-[96px] min-w-[96px] pe-4 text-end'
export const listActionHeaderClass =
  'w-[96px] min-w-[96px] pe-4 text-end text-xs font-normal text-muted-foreground'
export const listPrimaryActionClass =
  'size-8 text-muted-foreground opacity-100 [@media(hover:hover)]:opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100'
export const listMenuTriggerClass =
  'size-8 opacity-40 transition-opacity hover:opacity-100 focus-visible:opacity-100 group-hover/row:opacity-100 data-[state=open]:opacity-100'

function ListRowActions({
  className,
  children,
}: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot='list-row-actions'
      className={cn(
        'inline-flex items-center justify-end gap-0.5',
        className
      )}
      onClick={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  )
}

function ListIconAction({
  label,
  className,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className={cn(listPrimaryActionClass, className)}
          aria-label={label}
          {...props}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function ListRowActionMenu({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className={listMenuTriggerClass}
          aria-label={label}
        >
          <MoreHorizontal className='size-4' aria-hidden='true' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

export { ListIconAction, ListRowActionMenu, ListRowActions }
