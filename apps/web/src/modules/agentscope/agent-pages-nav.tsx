import { Link, useRouterState } from '@tanstack/react-router'
import {
  BookOpen,
  Bot,
  CalendarClock,
  History,
  KeyRound,
  LayoutGrid,
  MessageSquare,
  Plug,
  Radio,
  Sparkles,
  Workflow,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export const ACTIVE_M2_PAGES = [
  { to: '/w/$workspaceId/agents', suffix: '/agents', label: '工作台', icon: LayoutGrid },
  { to: '/w/$workspaceId/agent-library', suffix: '/agent-library', label: '智能体', icon: Bot },
  { to: '/w/$workspaceId/chat', suffix: '/chat', label: '对话', icon: MessageSquare },
  { to: '/w/$workspaceId/sessions', suffix: '/sessions', label: '会话', icon: History },
  { to: '/w/$workspaceId/credential', suffix: '/credential', label: '模型与凭据', icon: KeyRound },
  { to: '/w/$workspaceId/knowledge', suffix: '/knowledge', label: '知识库', icon: BookOpen },
  { to: '/w/$workspaceId/mcp', suffix: '/mcp', label: 'MCP', icon: Plug },
  { to: '/w/$workspaceId/skills', suffix: '/skills', label: '技能', icon: Sparkles },
  { to: '/w/$workspaceId/schedule', suffix: '/schedule', label: '定时任务', icon: CalendarClock },
  { to: '/w/$workspaceId/sop', suffix: '/sop', label: 'SOP 流程', icon: Workflow },
  { to: '/w/$workspaceId/channel', suffix: '/channel', label: '外部渠道', icon: Radio },
] as const

export function AgentPagesNav({ workspaceId }: { workspaceId: string }) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  return (
    <div className='-mx-1 overflow-x-auto border-b border-border/80 px-1'>
      <nav
        className='flex min-w-max items-center gap-1'
        aria-label='智能体工作区导航'
      >
        {ACTIVE_M2_PAGES.map(({ to, suffix, label, icon: Icon }) => {
          const expectedPath = `/w/${workspaceId}${suffix}`
          const isActive = pathname === expectedPath
          return (
            <Link
              key={to}
              to={to}
              params={{ workspaceId }}
              activeOptions={{ exact: true, includeSearch: false }}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'relative inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-t-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                isActive
                  ? 'text-foreground'
                  : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}
            >
              <Icon className='size-3.5 shrink-0' aria-hidden='true' />
              <span>{label}</span>
              {isActive && (
                <span
                  aria-hidden='true'
                  className='bg-primary absolute inset-x-2 bottom-0 h-0.5 rounded-full'
                />
              )}
            </Link>
          )
        })}
      </nav>
    </div>
  )
}
