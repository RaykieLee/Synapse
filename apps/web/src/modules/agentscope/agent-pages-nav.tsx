import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'

const pages = [
  { to: '/w/$workspaceId/agents', label: '流程工作台' },
  { to: '/w/$workspaceId/agent-library', label: '智能体' },
  { to: '/w/$workspaceId/chat', label: '对话' },
  { to: '/w/$workspaceId/sessions', label: '会话' },
  { to: '/w/$workspaceId/sop', label: 'SOP' },
  { to: '/w/$workspaceId/credential', label: '模型与凭据' },
  { to: '/w/$workspaceId/knowledge', label: '知识库' },
  { to: '/w/$workspaceId/mcp', label: 'MCP' },
  { to: '/w/$workspaceId/skills', label: '技能' },
  { to: '/w/$workspaceId/schedule', label: '定时任务' },
  { to: '/w/$workspaceId/channel', label: '渠道' },
  { to: '/w/$workspaceId/voice-profile', label: '语音配置' },
] as const

export function AgentPagesNav({ workspaceId }: { workspaceId: string }) {
  return (
    <nav
      className='flex flex-wrap items-center gap-1 border-b pb-2'
      aria-label='智能体工作区'
    >
      {pages.map(({ to, label }) => (
        <Button key={to} variant='ghost' size='sm' asChild>
          <Link
            to={to}
            params={{ workspaceId }}
            activeOptions={{ exact: true, includeSearch: false }}
            activeProps={{ className: 'bg-muted font-semibold' }}
          >
            {label}
          </Link>
        </Button>
      ))}
    </nav>
  )
}
