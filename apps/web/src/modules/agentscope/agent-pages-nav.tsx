import { Link, useRouterState } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'

export const ACTIVE_M2_PAGES = [
  { to: '/w/$workspaceId/agents', suffix: '/agents', label: '智能体工作台' },
  { to: '/w/$workspaceId/agent-library', suffix: '/agent-library', label: '智能体' },
  { to: '/w/$workspaceId/chat', suffix: '/chat', label: '智能体对话' },
  { to: '/w/$workspaceId/sessions', suffix: '/sessions', label: '会话管理' },
  { to: '/w/$workspaceId/credential', suffix: '/credential', label: '模型与凭据' },
  { to: '/w/$workspaceId/knowledge', suffix: '/knowledge', label: '知识库' },
  { to: '/w/$workspaceId/mcp', suffix: '/mcp', label: 'MCP' },
  { to: '/w/$workspaceId/skills', suffix: '/skills', label: '技能' },
  { to: '/w/$workspaceId/schedule', suffix: '/schedule', label: '定时任务' },
  { to: '/w/$workspaceId/channel', suffix: '/channel', label: '外部渠道' },
] as const

export function AgentPagesNav({ workspaceId }: { workspaceId: string }) {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  return (
    <nav
      className='flex flex-wrap items-center gap-1.5 border-b pb-2.5'
      aria-label='智能体工作区导航'
    >
      {ACTIVE_M2_PAGES.map(({ to, suffix, label }) => {
        const expectedPath = `/w/${workspaceId}${suffix}`
        const isActive = pathname === expectedPath
        return (
          <Button
            key={to}
            variant={isActive ? 'secondary' : 'ghost'}
            size='sm'
            className='min-h-11 px-3'
            asChild
          >
            <Link
              to={to}
              params={{ workspaceId }}
              activeOptions={{ exact: true, includeSearch: false }}
              aria-current={isActive ? 'page' : undefined}
            >
              {label}
            </Link>
          </Button>
        )
      })}
    </nav>
  )
}
