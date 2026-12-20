import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import {
  Brain,
  ExternalLink,
  Plug,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { synapseQueryKey } from '@/lib/query-keys'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { listManagedResources } from '../../api/resources'
import { RagBindingFields } from '../../rag-binding'
import { PERMISSION_MODES, type AgentDraftState } from '../schema'

interface CapabilitiesTabProps {
  workspaceId: string
  draft: AgentDraftState
  readOnly: boolean
  onChange: (updater: (prev: AgentDraftState) => AgentDraftState) => void
}

export function CapabilitiesTab({
  workspaceId,
  draft,
  readOnly,
  onChange,
}: CapabilitiesTabProps) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)

  const mcpQuery = useQuery({
    queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope', 'resources', 'mcp', {}),
    queryFn: () => listManagedResources({ workspaceId, kind: 'mcp' }),
    enabled: Boolean(workspaceId),
  })

  const skillsQuery = useQuery({
    queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope', 'resources', 'skill', {}),
    queryFn: () => listManagedResources({ workspaceId, kind: 'skill' }),
    enabled: Boolean(workspaceId),
  })

  const mode = draft.behavior.permission_mode ?? 'default'
  const reme = draft.behavior.reme ?? { enabled: false, mode: 'both', top_k: 5 }
  const mcpItems = mcpQuery.data?.items ?? []
  const skillItems = skillsQuery.data?.items ?? []

  return (
    <div className='space-y-4'>
      {/* Knowledge Base (RAG) */}
      <Card>
        <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2 pb-3'>
          <div className='space-y-1'>
            <CardTitle className='text-sm font-semibold'>知识库绑定（RAG）</CardTitle>
            <CardDescription className='text-xs'>
              绑定向量知识库，让智能体在对话中自动召回或按需检索私有资料。
            </CardDescription>
          </div>
          <Button variant='ghost' size='sm' asChild className='h-8 gap-1 text-xs'>
            <Link to='/w/$workspaceId/knowledge' params={{ workspaceId }}>
              <span>管理知识库</span>
              <ExternalLink className='size-3' aria-hidden='true' />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          <fieldset disabled={readOnly}>
            <RagBindingFields
              workspaceId={workspaceId}
              binding={draft.ragBinding}
              shared={draft.scope === 'workspace'}
              change={(ragBinding) =>
                onChange((prev) => ({ ...prev, ragBinding }))
              }
            />
          </fieldset>
        </CardContent>
      </Card>

      {/* Long-term Memory (ReMe) */}
      <Card>
        <CardHeader className='flex flex-row items-center justify-between gap-3 pb-3'>
          <div className='flex items-start gap-2.5'>
            <div className='bg-violet-500/10 text-violet-600 dark:text-violet-400 flex size-8 shrink-0 items-center justify-center rounded-lg'>
              <Brain className='size-4' aria-hidden='true' />
            </div>
            <div className='space-y-0.5'>
              <CardTitle className='text-sm font-semibold'>长期记忆（ReMe）</CardTitle>
              <CardDescription className='text-xs'>
                仅在当前账号和工作区内跨会话记忆可复用偏好与事实。
              </CardDescription>
            </div>
          </div>
          <Switch
            aria-label='启用 ReMe 长期记忆'
            disabled={readOnly}
            checked={Boolean(reme.enabled)}
            onCheckedChange={(enabled) =>
              onChange((prev) => ({
                ...prev,
                behavior: {
                  ...prev.behavior,
                  reme: { ...reme, enabled },
                },
              }))
            }
          />
        </CardHeader>
        {reme.enabled && (
          <CardContent className='grid gap-3 border-t border-border/60 pt-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label className='text-xs'>记忆检索方式</Label>
              <Select
                disabled={readOnly}
                value={reme.mode ?? 'both'}
                onValueChange={(value) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      reme: {
                        ...reme,
                        mode: value as 'both' | 'static_control' | 'agent_control',
                      },
                    },
                  }))
                }
              >
                <SelectTrigger className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='both'>自动检索 + 按需检索</SelectItem>
                  <SelectItem value='static_control'>仅自动检索</SelectItem>
                  <SelectItem value='agent_control'>仅按需检索</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor='reme-top-k' className='text-xs'>
                每次检索条数（1–20）
              </Label>
              <Input
                id='reme-top-k'
                type='number'
                min={1}
                max={20}
                disabled={readOnly}
                value={reme.top_k ?? 5}
                onChange={(e) => {
                  const num = e.currentTarget.valueAsNumber
                  if (!Number.isFinite(num)) return
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      reme: {
                        ...reme,
                        top_k: Math.max(1, Math.min(20, Math.round(num))),
                      },
                    },
                  }))
                }}
              />
            </div>
          </CardContent>
        )}
      </Card>

      {/* Workspace MCP & Skills Snapshot */}
      <div className='grid gap-4 sm:grid-cols-2'>
        <Card>
          <CardHeader className='flex flex-row items-center justify-between gap-2 pb-2'>
            <CardTitle className='flex items-center gap-1.5 text-sm font-semibold'>
              <Plug className='size-4 text-cyan-600 dark:text-cyan-400' aria-hidden='true' />
              <span>工作区 MCP 服务</span>
            </CardTitle>
            <Badge variant='secondary' className='font-normal'>
              {mcpItems.length} 个
            </Badge>
          </CardHeader>
          <CardContent className='space-y-2.5 text-xs text-muted-foreground'>
            <p>会话运行时自动加载工作区已启用的 MCP 工具，受风控策略约束。</p>
            <Button variant='outline' size='sm' asChild className='h-8 gap-1 text-xs'>
              <Link to='/w/$workspaceId/mcp' params={{ workspaceId }}>
                <span>前往管理 MCP</span>
                <ExternalLink className='size-3' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className='flex flex-row items-center justify-between gap-2 pb-2'>
            <CardTitle className='flex items-center gap-1.5 text-sm font-semibold'>
              <Sparkles className='size-4 text-pink-600 dark:text-pink-400' aria-hidden='true' />
              <span>工作区技能</span>
            </CardTitle>
            <Badge variant='secondary' className='font-normal'>
              {skillItems.length} 个
            </Badge>
          </CardHeader>
          <CardContent className='space-y-2.5 text-xs text-muted-foreground'>
            <p>已挂载的可复用技能指令会在对话中按工作区规则生效。</p>
            <Button variant='outline' size='sm' asChild className='h-8 gap-1 text-xs'>
              <Link to='/w/$workspaceId/skills' params={{ workspaceId }}>
                <span>前往管理技能</span>
                <ExternalLink className='size-3' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Permission & Safety Mode */}
      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='flex items-center gap-1.5 text-sm font-semibold'>
            <ShieldAlert className='size-4 text-amber-600 dark:text-amber-400' aria-hidden='true' />
            <span>权限与安全模式</span>
          </CardTitle>
          <CardDescription className='text-xs'>
            决定智能体调用工具时的默认确认方式；工作区风控策略与沙箱限制始终优先。
          </CardDescription>
        </CardHeader>
        <CardContent className='grid gap-2.5 sm:grid-cols-2'>
          {PERMISSION_MODES.map((item) => {
            const selected = mode === item.value
            const isDanger = item.value === 'bypass'
            return (
              <button
                key={item.value}
                type='button'
                role='radio'
                disabled={readOnly}
                aria-checked={selected}
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      permission_mode: item.value,
                    },
                  }))
                }
                className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  selected
                    ? isDanger
                      ? 'border-destructive bg-destructive/[0.04] ring-1 ring-destructive/20'
                      : 'border-primary bg-primary/[0.04] ring-1 ring-primary/20'
                    : 'border-border hover:bg-muted/40'
                } ${isDanger ? 'sm:col-span-2' : ''}`}
              >
                <div className='flex w-full items-center justify-between gap-2'>
                  <span className='text-sm font-medium'>{item.title}</span>
                  <Badge variant={item.tone} className='text-[10px] font-normal'>
                    {item.badge}
                  </Badge>
                </div>
                <span className='text-xs leading-relaxed text-muted-foreground'>
                  {item.desc}
                </span>
              </button>
            )
          })}
        </CardContent>
      </Card>
    </div>
  )
}
