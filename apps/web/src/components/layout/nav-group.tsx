import { type ReactNode } from 'react'
import { Link, useLocation } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Badge } from '../ui/badge'
import {
  type NavCollapsible,
  type NavGroup as NavGroupProps,
  type NavItem,
  type NavLink,
} from './types'

export function NavGroup({ title, items }: NavGroupProps) {
  const { state, isMobile } = useSidebar()
  const href = useLocation({ select: (location) => location.href })
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{title}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => {
          const key =
            item.id ?? `${item.title}-${'url' in item ? item.url : ''}`
          if (!Array.isArray(item.items)) {
            return (
              <SidebarMenuLink key={key} item={item as NavLink} href={href} />
            )
          }
          const collapsibleItem = item as NavCollapsible
          if (state === 'collapsed' && !isMobile) {
            return (
              <SidebarMenuCollapsedDropdown
                key={key}
                item={collapsibleItem}
                href={href}
              />
            )
          }
          return (
            <SidebarMenuCollapsible
              key={key}
              item={collapsibleItem}
              href={href}
            />
          )
        })}
      </SidebarMenu>
    </SidebarGroup>
  )
}

function NavBadge({ children }: { children: ReactNode }) {
  return <Badge className='rounded-full px-1 py-0 text-xs'>{children}</Badge>
}

function SidebarMenuLink({ item, href }: { item: NavLink; href: string }) {
  const { setOpenMobile } = useSidebar()
  const content = (
    <>
      {item.icon && <item.icon />}
      <span>{item.title}</span>
      {item.badge && <NavBadge>{item.badge}</NavBadge>}
    </>
  )
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={checkIsActive(href, item)}
        tooltip={item.title}
      >
        {item.external ? (
          <a
            href={item.url}
            target='_blank'
            rel='noreferrer'
            onClick={() => setOpenMobile(false)}
          >
            {content}
          </a>
        ) : (
          <Link to={item.url as never} onClick={() => setOpenMobile(false)}>
            {content}
          </Link>
        )}
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

function SidebarMenuCollapsible({
  item,
  href,
}: {
  item: NavCollapsible
  href: string
}) {
  return (
    <Collapsible
      asChild
      defaultOpen={item.defaultOpen ?? checkIsActive(href, item)}
      className='group/collapsible'
    >
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton
            tooltip={item.title}
            className='[&[data-state=open]>svg:last-child]:rotate-90'
          >
            {item.icon && <item.icon />}
            <span>{item.title}</span>
            {item.badge && <NavBadge>{item.badge}</NavBadge>}
            <ChevronRight className='ms-auto transition-transform duration-200 rtl:rotate-180' />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent className='CollapsibleContent'>
          <SidebarMenuSub>
            {item.items.map((subItem) => (
              <SidebarMenuSubNode
                key={
                  subItem.id ??
                  `${subItem.title}-${'url' in subItem ? subItem.url : ''}`
                }
                item={subItem}
                href={href}
              />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  )
}

function SidebarMenuSubNode({
  item,
  href,
}: {
  item: NavItem
  href: string
}) {
  const { setOpenMobile } = useSidebar()

  if (Array.isArray(item.items)) {
    return (
      <Collapsible asChild defaultOpen={checkIsActive(href, item)}>
        <SidebarMenuSubItem>
          <CollapsibleTrigger asChild>
            <SidebarMenuSubButton
              asChild
              isActive={checkIsActive(href, item)}
              className='w-full cursor-pointer [&[data-state=open]>svg:last-child]:rotate-90'
            >
              <button type='button'>
                {item.icon && <item.icon />}
                <span className='truncate'>{item.title}</span>
                {item.badge && <NavBadge>{item.badge}</NavBadge>}
                <ChevronRight className='ms-auto size-3.5 shrink-0 transition-transform duration-200 rtl:rotate-180' />
              </button>
            </SidebarMenuSubButton>
          </CollapsibleTrigger>
          <CollapsibleContent className='CollapsibleContent'>
            <SidebarMenuSub className='ms-2.5 me-0 pe-0'>
              {item.items.map((child) => (
                <SidebarMenuSubNode
                  key={
                    child.id ??
                    `${child.title}-${'url' in child ? child.url : ''}`
                  }
                  item={child}
                  href={href}
                />
              ))}
            </SidebarMenuSub>
          </CollapsibleContent>
        </SidebarMenuSubItem>
      </Collapsible>
    )
  }

  const linkItem = item as NavLink
  return (
    <SidebarMenuSubItem>
      <SidebarMenuSubButton asChild isActive={checkIsActive(href, linkItem)}>
        {linkItem.external ? (
          <a
            href={linkItem.url}
            target='_blank'
            rel='noreferrer'
            onClick={() => setOpenMobile(false)}
          >
            {linkItem.icon && <linkItem.icon />}
            <span>{linkItem.title}</span>
            {linkItem.badge && <NavBadge>{linkItem.badge}</NavBadge>}
          </a>
        ) : (
          <Link to={linkItem.url as never} onClick={() => setOpenMobile(false)}>
            {linkItem.icon && <linkItem.icon />}
            <span>{linkItem.title}</span>
            {linkItem.badge && <NavBadge>{linkItem.badge}</NavBadge>}
          </Link>
        )}
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  )
}

function SidebarMenuCollapsedDropdown({
  item,
  href,
}: {
  item: NavCollapsible
  href: string
}) {
  const { state, isMobile } = useSidebar()
  const active = checkIsActive(href, item)

  return (
    <SidebarMenuItem>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton isActive={active}>
                {item.icon && <item.icon />}
                <span>{item.title}</span>
                {item.badge && <NavBadge>{item.badge}</NavBadge>}
                <ChevronRight className='ms-auto transition-transform duration-200' />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent
            side='right'
            align='center'
            hidden={state !== 'collapsed' || isMobile}
          >
            {item.title}
          </TooltipContent>
        </Tooltip>
        <DropdownMenuContent side='right' align='start' sideOffset={4}>
          <DropdownMenuLabel>
            {item.title} {item.badge ? `(${item.badge})` : null}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {item.items.map((sub) => (
            <CollapsedDropdownNode
              key={sub.id ?? `${sub.title}-${'url' in sub ? sub.url : ''}`}
              item={sub}
              href={href}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  )
}

function CollapsedDropdownNode({
  item,
  href,
}: {
  item: NavItem
  href: string
}) {
  const { setOpenMobile } = useSidebar()

  if (Array.isArray(item.items)) {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger
          className={checkIsActive(href, item) ? 'bg-secondary' : ''}
        >
          {item.icon && <item.icon className='me-2 size-4' />}
          <span className='max-w-52 text-wrap'>{item.title}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {item.items.map((child) => (
            <CollapsedDropdownNode
              key={
                child.id ?? `${child.title}-${'url' in child ? child.url : ''}`
              }
              item={child}
              href={href}
            />
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  }

  const linkItem = item as NavLink
  return (
    <DropdownMenuItem asChild>
      {linkItem.external ? (
        <a
          href={linkItem.url}
          target='_blank'
          rel='noreferrer'
          onClick={() => setOpenMobile(false)}
          className={checkIsActive(href, linkItem) ? 'bg-secondary' : ''}
        >
          {linkItem.icon && <linkItem.icon />}
          <span className='max-w-52 text-wrap'>{linkItem.title}</span>
          {linkItem.badge && (
            <span className='ms-auto text-xs'>{linkItem.badge}</span>
          )}
        </a>
      ) : (
        <Link
          to={linkItem.url as never}
          onClick={() => setOpenMobile(false)}
          className={checkIsActive(href, linkItem) ? 'bg-secondary' : ''}
        >
          {linkItem.icon && <linkItem.icon />}
          <span className='max-w-52 text-wrap'>{linkItem.title}</span>
          {linkItem.badge && (
            <span className='ms-auto text-xs'>{linkItem.badge}</span>
          )}
        </Link>
      )}
    </DropdownMenuItem>
  )
}

function checkIsActive(href: string, item: NavItem): boolean {
  const pathname = href.split('?')[0]
  if ('items' in item && Array.isArray(item.items)) {
    return item.items.some((child) => checkIsActive(href, child))
  }
  const url = String(item.url)
  if (url === '/dashboard' || url === '/') {
    return pathname === url
  }
  return pathname === url || pathname.startsWith(`${url}/`)
}
