import { createElement } from 'react'
import {
  Archive,
  BarChart3,
  BookOpen,
  BriefcaseBusiness,
  Building,
  Building2,
  Circle,
  ClipboardList,
  Cpu,
  Database,
  FilePenLine,
  Files,
  Folder,
  HardDrive,
  History,
  Inbox,
  KeyRound,
  Layers,
  LayoutDashboard,
  LayoutTemplate,
  ListTodo,
  LogIn,
  Mail,
  MailCheck,
  Megaphone,
  Menu as LucideMenuIcon,
  MessageSquareMore,
  MessagesSquare,
  Package,
  Rocket,
  ScrollText,
  Send,
  Server,
  Settings,
  Settings2,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  UserCircle,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'

const ICON_MAP: Record<string, LucideIcon> = {
  'layout-dashboard': LayoutDashboard,
  'user-circle': UserCircle,
  layers: Layers,
  settings: Settings,
  'settings-2': Settings2,
  building: Building,
  'building-2': Building2,
  package: Package,
  'layout-template': LayoutTemplate,
  users: Users,
  'users-round': UsersRound,
  'shield-check': ShieldCheck,
  shield: Shield,
  menu: LucideMenuIcon,
  'briefcase-business': BriefcaseBusiness,
  'book-open': BookOpen,
  'sliders-horizontal': SlidersHorizontal,
  'hard-drive': HardDrive,
  'key-round': KeyRound,
  rocket: Rocket,
  'clipboard-list': ClipboardList,
  'log-in': LogIn,
  history: History,
  folder: Folder,
  database: Database,
  files: Files,
  'messages-square': MessagesSquare,
  megaphone: Megaphone,
  mail: Mail,
  'mail-check': MailCheck,
  inbox: Inbox,
  archive: Archive,
  'edit-3': FilePenLine,
  'message-square-more': MessageSquareMore,
  'scroll-text': ScrollText,
  send: Send,
  'list-todo': ListTodo,
  cpu: Cpu,
  server: Server,
  'bar-chart-3': BarChart3,
}

export function resolveMenuIcon(iconName: string | null | undefined): LucideIcon {
  if (!iconName) return Circle
  const normalized = iconName.replace(/^lucide:/, '').trim().toLowerCase()
  return ICON_MAP[normalized] ?? Circle
}

export function MenuIcon({
  name,
  className,
}: {
  name: string | null | undefined
  className?: string
}) {
  return createElement(resolveMenuIcon(name), {
    className,
    'aria-hidden': true,
  })
}
