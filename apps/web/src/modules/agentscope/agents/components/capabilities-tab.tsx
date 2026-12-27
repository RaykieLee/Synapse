import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import {
  Brain,
  CheckCircle2,
  ExternalLink,
  Globe,
  Layers,
  ListChecks,
  Loader2,
  Plug,
  Plus,
  Sparkles,
  Target,
  Trash2,
  XCircle,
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
import { Textarea } from '@/components/ui/textarea'
import { listAgents } from '../../api/agents'
import {
  resolveA2ACard,
  type A2AResolveResponse,
  type MemoryEngine,
} from '../../api/extensions'
import { listManagedResources } from '../../api/resources'
import { RagBindingFields } from '../../rag-binding'
import type { AgentDraftState } from '../schema'

interface CapabilitiesTabProps {
  workspaceId: string
  agentId?: string
  draft: AgentDraftState
  readOnly: boolean
  onChange: (updater: (prev: AgentDraftState) => AgentDraftState) => void
}

export function CapabilitiesTab({
  workspaceId,
  agentId,
  draft,
  readOnly,
  onChange,
}: CapabilitiesTabProps) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const [a2aAuthHeaderValue, setA2aAuthHeaderValue] = useState('')
  const [a2aProbing, setA2aProbing] = useState(false)
  const [a2aResult, setA2aResult] = useState<A2AResolveResponse | null>(null)
  const toolGroupsId = useId()
  const toolGroupFieldId = (index: number, field: string) =>
    `${toolGroupsId}-group-${index}-${field}`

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

  const agentsQuery = useQuery({
    queryKey: synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope', 'agents', {}),
    queryFn: () => listAgents({ workspaceId }),
    enabled: Boolean(workspaceId),
  })

  const reme = draft.behavior.reme ?? {
    enabled: false,
    engine: 'reme',
    mode: 'both',
    top_k: 5,
    memory_dir: 'Memory',
  }
  const toolGroups = draft.behavior.tool_groups ?? []
  const goalPipeline = draft.behavior.goal_pipeline ?? {
    enabled: false,
    verifier_agent_id: null,
    max_iters: 3,
    max_retries: 2,
    verifier_reset_context: true,
    acceptance_criteria: '',
  }
  const a2a = draft.behavior.a2a_config ?? {
    enabled: false,
    agent_card_url: null,
    auth_header_name: null,
    timeout_seconds: 60,
    resolved_name: null,
    resolved_description: null,
    resolved_protocol_version: null,
  }

  const mcpItems = mcpQuery.data?.items ?? []
  const skillItems = skillsQuery.data?.items ?? []
  const verifierCandidates = (agentsQuery.data?.items ?? []).filter(
    (a) => a.id !== agentId,
  )

  const handleProbeA2A = async () => {
    const url = (a2a.agent_card_url ?? '').trim()
    if (!url) return
    setA2aProbing(true)
    setA2aResult(null)
    try {
      const res = await resolveA2ACard({
        workspaceId,
        body: {
          agent_card_url: url,
          auth_header_name: a2a.auth_header_name || null,
          auth_header_value: a2aAuthHeaderValue || null,
        },
      })
      setA2aResult(res)
      if (res.reachable) {
        onChange((prev) => ({
          ...prev,
          behavior: {
            ...prev.behavior,
            a2a_config: {
              ...(prev.behavior.a2a_config ?? a2a),
              resolved_name: res.name,
              resolved_description: res.description,
              resolved_protocol_version: res.protocol_version,
            },
          },
        }))
      }
    } catch (err) {
      setA2aResult({
        reachable: false,
        name: '',
        description: '',
        protocol_version: '',
        url,
        capabilities: {},
        skills: [],
        error: err instanceof Error ? err.message : '探测失败',
      })
    } finally {
      setA2aProbing(false)
    }
  }

  return (
    <div className='space-y-4'>
      {/* Knowledge Base (RAG) */}
      <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-col gap-2 p-4 pb-3 sm:flex-row sm:items-start sm:justify-between sm:px-5 sm:pt-5'>
          <div className='min-w-0 flex-1 space-y-1'>
            <CardTitle className='text-sm font-semibold'>知识库绑定（RAG）</CardTitle>
            <CardDescription className='text-xs leading-relaxed'>
              绑定向量知识库，让智能体在对话中自动召回或按需检索私有资料；已配置 Rerank 的知识库会在召回后自动重排。
            </CardDescription>
          </div>
          <Button variant='ghost' size='sm' asChild className='h-8 shrink-0 self-start gap-1 text-xs'>
            <Link to='/w/$workspaceId/knowledge' params={{ workspaceId }}>
              <span>管理知识库</span>
              <ExternalLink className='size-3' aria-hidden='true' />
            </Link>
          </Button>
        </CardHeader>
        <CardContent className='px-4 pb-4 sm:px-5 sm:pb-5'>
          <fieldset disabled={readOnly} aria-label='知识库绑定（RAG）'>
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

      <Card className='gap-3'>
        <CardHeader>
          <CardTitle>决策引擎</CardTitle>
          <CardDescription>结构化决策仅允许查询和预检。写入前必须由本人在会话计划卡中确认。</CardDescription>
        </CardHeader>
        <CardContent className='space-y-3'>
          <Label htmlFor='structured-decisions'>使用结构化决策
            <Switch id='structured-decisions' disabled={readOnly} checked={draft.behavior.engine==='builtin.harness.structured_decision'} onCheckedChange={checked=>onChange(prev=>({...prev,behavior:{...prev.behavior,engine:checked?'builtin.harness.structured_decision':'native_react'}}))}/>
          </Label>
          {draft.behavior.engine==='builtin.harness.structured_decision'&&<>
            <p className='text-sm text-muted-foreground'>选择已配置独立凭据的 HTTP MCP 服务。未选择服务时仅支持对话。</p>
            {mcpItems.map(item=>{
              const entry=Object.entries(draft.behavior.decision_services??{}).find(([,v])=>v.resource_id===item.id)
              const key=entry?.[0]??item.id
              const config=entry?.[1]
              const change=(value:typeof config)=>onChange(prev=>{
                const services={...prev.behavior.decision_services}
                if(value)services[key]=value
                else delete services[key]
                return {...prev,behavior:{...prev.behavior,decision_services:services}}
              })
              return <fieldset key={item.id} className='space-y-2 rounded-lg border p-3' disabled={readOnly}>
                <Label>{item.name}<Switch disabled={readOnly} checked={!!config} onCheckedChange={checked=>change(checked?{resource_id:item.id,prepare_tool:'',allowed_domains:[],readonly_tools:[]}:undefined)}/></Label>
                {config&&<>
                  <label className='block text-sm'>领域包服务槽位<Input defaultValue={key} onBlur={e=>{const slot=e.target.value.trim();if(!/^[a-zA-Z0-9_.-]{1,80}$/.test(slot)||slot===key||slot in (draft.behavior.decision_services??{})){e.target.value=key;return}onChange(prev=>{const services={...prev.behavior.decision_services};delete services[key];services[slot]=config;return {...prev,behavior:{...prev.behavior,decision_services:services}}})}}/></label>
                  <label className='block text-sm'>预检工具名称<Input required value={config.prepare_tool} onChange={e=>change({...config,prepare_tool:e.target.value})}/></label>
                  <label className='block text-sm'>允许预检的业务域（逗号分隔）<Input value={config.allowed_domains.join(',')} onChange={e=>change({...config,allowed_domains:e.target.value.split(/[,，]/).map(v=>v.trim())})}/></label>
                  <label className='block text-sm'>允许查询的工具（逗号分隔）<Input value={config.readonly_tools.join(',')} onChange={e=>change({...config,readonly_tools:e.target.value.split(/[,，]/).map(v=>v.trim())})}/></label>
                  <label className='block text-sm'>授权直接写入（仅个人智能体，无需逐次确认，每轮最多两次，逗号分隔）<Input value={(config.direct_tools??[]).join(',')} onChange={e=>change({...config,direct_tools:e.target.value.split(/[,，]/).map(v=>v.trim())})}/></label>
                </>}
              </fieldset>
            })}
          </>}
        </CardContent>
      </Card>
      {/* Workspace MCP & Skills Snapshot */}
      <div className='grid gap-4 sm:grid-cols-2'>
        <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
          <CardHeader className='flex flex-row items-center justify-between gap-2 p-4 pb-3 sm:px-5 sm:pt-5'>
            <CardTitle className='flex items-center gap-1.5 text-sm font-semibold'>
              <Plug className='size-4 text-muted-foreground' aria-hidden='true' />
              <span>工作区 MCP 服务</span>
            </CardTitle>
            <span className='text-[11px] text-muted-foreground tabular-nums'>
              {mcpItems.length} 个
            </span>
          </CardHeader>
          <CardContent className='space-y-2.5 px-4 pb-4 text-xs leading-relaxed text-muted-foreground sm:px-5 sm:pb-5'>
            <p>会话运行时自动加载工作区已启用的 MCP 工具，受风控策略约束。</p>
            {mcpItems.length > 0 && (
              <div className='flex flex-wrap gap-1.5'>
                {mcpItems.slice(0, 6).map((item) => (
                  <Badge
                    key={item.id}
                    variant='outline'
                    className='rounded-md font-normal text-foreground'
                  >
                    {item.name}
                  </Badge>
                ))}
                {mcpItems.length > 6 && (
                  <Badge variant='secondary' className='rounded-md font-normal'>
                    +{mcpItems.length - 6}
                  </Badge>
                )}
              </div>
            )}
            <Button variant='ghost' size='sm' asChild className='-ml-2 h-8 gap-1 text-xs'>
              <Link to='/w/$workspaceId/mcp' params={{ workspaceId }}>
                <span>前往管理 MCP</span>
                <ExternalLink className='size-3' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
          <CardHeader className='flex flex-row items-center justify-between gap-2 p-4 pb-3 sm:px-5 sm:pt-5'>
            <CardTitle className='flex items-center gap-1.5 text-sm font-semibold'>
              <Sparkles className='size-4 text-muted-foreground' aria-hidden='true' />
              <span>工作区技能</span>
            </CardTitle>
            <span className='text-[11px] text-muted-foreground tabular-nums'>
              {skillItems.length} 个
            </span>
          </CardHeader>
          <CardContent className='space-y-2.5 px-4 pb-4 text-xs leading-relaxed text-muted-foreground sm:px-5 sm:pb-5'>
            <p>已挂载的可复用技能指令会在对话中按工作区规则生效。</p>
            {skillItems.length > 0 && (
              <div className='flex flex-wrap gap-1.5'>
                {skillItems.slice(0, 6).map((item) => (
                  <Badge
                    key={item.id}
                    variant='outline'
                    className='rounded-md font-normal text-foreground'
                  >
                    {item.name}
                  </Badge>
                ))}
                {skillItems.length > 6 && (
                  <Badge variant='secondary' className='rounded-md font-normal'>
                    +{skillItems.length - 6}
                  </Badge>
                )}
              </div>
            )}
            <Button variant='ghost' size='sm' asChild className='-ml-2 h-8 gap-1 text-xs'>
              <Link to='/w/$workspaceId/skills' params={{ workspaceId }}>
                <span>前往管理技能</span>
                <ExternalLink className='size-3' aria-hidden='true' />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Plan Tools */}
      <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-row items-center justify-between gap-3 p-4 sm:px-5 sm:py-4'>
          <div className='space-y-1'>
            <CardTitle className='flex items-center gap-2 text-sm font-semibold'>
              <ListChecks className='size-4 text-muted-foreground' aria-hidden='true' />
              <span>结构化任务规划（Plan Tools）</span>
            </CardTitle>
            <CardDescription className='text-xs leading-relaxed'>
              装配 TaskCreate / TaskGet / TaskList / TaskUpdate 工具，将复杂多步任务拆解为可追踪的依赖清单。
            </CardDescription>
          </div>
          <Switch
            aria-label='启用结构化任务规划'
            disabled={readOnly}
            checked={Boolean(draft.behavior.plan_tools_enabled)}
            onCheckedChange={(plan_tools_enabled) =>
              onChange((prev) => ({
                ...prev,
                behavior: { ...prev.behavior, plan_tools_enabled },
              }))
            }
          />
        </CardHeader>
      </Card>

      {/* Long-term Memory Engine Selector */}
      <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-row items-center justify-between gap-3 p-4 pb-3 sm:px-5 sm:pt-5'>
          <div className='space-y-1'>
            <CardTitle className='flex items-center gap-2 text-sm font-semibold'>
              <Brain className='size-4 text-muted-foreground' aria-hidden='true' />
              <span>长期记忆引擎</span>
            </CardTitle>
            <CardDescription className='text-xs leading-relaxed'>
              支持 ReMe、原生 Agentic Memory（MEMORY.md）或 Mem0，仅在当前账号和工作区内跨会话隔离复用。
            </CardDescription>
          </div>
          <Switch
            aria-label='启用长期记忆'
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
          <CardContent className='grid gap-3 border-t border-border/40 px-4 pt-4 pb-4 sm:grid-cols-2 sm:px-5 sm:pb-5'>
            <div className='space-y-1.5 sm:col-span-2'>
              <Label className='text-xs'>记忆引擎</Label>
              <Select
                disabled={readOnly}
                value={reme.engine ?? 'reme'}
                onValueChange={(value) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      reme: { ...reme, engine: value as MemoryEngine },
                    },
                  }))
                }
              >
                <SelectTrigger className='w-full' aria-label='记忆引擎'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='reme'>ReMe（自动提取与检索）</SelectItem>
                  <SelectItem value='agentic'>Agentic Memory（原生 MEMORY.md · 零依赖）</SelectItem>
                  <SelectItem value='mem0'>Mem0（外部服务适配器）</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {reme.engine === 'agentic' ? (
              <div className='space-y-1.5 sm:col-span-2'>
                <Label htmlFor='memory-dir' className='text-xs'>
                  记忆目录名（位于工作区隔离保险库内）
                </Label>
                <Input
                  id='memory-dir'
                  disabled={readOnly}
                  maxLength={64}
                  value={reme.memory_dir ?? 'Memory'}
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      behavior: {
                        ...prev.behavior,
                        reme: { ...reme, memory_dir: e.target.value || 'Memory' },
                      },
                    }))
                  }
                />
              </div>
            ) : (
              <>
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
                    <SelectTrigger className='w-full' aria-label='记忆检索方式'>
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
              </>
            )}
          </CardContent>
        )}
      </Card>

      {/* P1.5: Tool Groups & Meta Tool (reset_tools) */}
      <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 p-4 pb-3 sm:px-5 sm:pt-5'>
          <div className='flex items-start gap-2.5'>
            <Layers className='mt-0.5 size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
            <div className='space-y-0.5'>
              <div className='flex flex-wrap items-center gap-2'>
                <CardTitle className='text-sm font-semibold'>工具分组与动态激活（Meta Tool）</CardTitle>
                <span className='text-[11px] text-muted-foreground tabular-nums'>
                  {toolGroups.length} 组
                </span>
              </div>
              <CardDescription className='text-xs leading-relaxed'>
                匹配的工具将被放入独立 ToolGroup，默认隐藏，由智能体按需调用 reset_tools 激活以节省上下文。
              </CardDescription>
            </div>
          </div>
          {!readOnly && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='h-8 gap-1 text-xs'
              onClick={() =>
                onChange((prev) => ({
                  ...prev,
                  behavior: {
                    ...prev.behavior,
                    tool_groups: [
                      ...(prev.behavior.tool_groups ?? []),
                      {
                        name: `group_${(prev.behavior.tool_groups?.length ?? 0) + 1}`,
                        description: '',
                        instructions: '',
                        tool_patterns: [],
                      },
                    ],
                  },
                }))
              }
            >
              <Plus className='size-3.5' aria-hidden='true' />
              <span>新增分组</span>
            </Button>
          )}
        </CardHeader>
        {toolGroups.length > 0 && (
          <CardContent className='space-y-3 border-t border-border/40 px-4 pt-4 pb-4 sm:px-5 sm:pb-5'>
            {toolGroups.map((group, index) => (
              <div
                key={index}
                className='space-y-2.5 rounded-xl bg-background/60 p-3'
              >
                <div className='flex items-center justify-between gap-2'>
                  <span className='text-xs font-medium text-muted-foreground'>
                    分组 #{index + 1}
                  </span>
                  {!readOnly && (
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      aria-label={`删除分组 ${group.name}`}
                      className='h-7 w-7 p-0 text-muted-foreground hover:text-destructive'
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          behavior: {
                            ...prev.behavior,
                            tool_groups: (prev.behavior.tool_groups ?? []).filter(
                              (_, i) => i !== index,
                            ),
                          },
                        }))
                      }
                    >
                      <Trash2 className='size-3.5' aria-hidden='true' />
                    </Button>
                  )}
                </div>
                <div className='grid gap-2.5 sm:grid-cols-2'>
                  <div className='space-y-1'>
                    <Label htmlFor={toolGroupFieldId(index, 'name')} className='text-xs'>分组标识（非 basic）</Label>
                    <Input
                      id={toolGroupFieldId(index, 'name')}
                      disabled={readOnly}
                      value={group.name}
                      placeholder='如 database / shell'
                      onChange={(e) => {
                        const val = e.target.value
                        onChange((prev) => ({
                          ...prev,
                          behavior: {
                            ...prev.behavior,
                            tool_groups: (prev.behavior.tool_groups ?? []).map(
                              (g, i) => (i === index ? { ...g, name: val } : g),
                            ),
                          },
                        }))
                      }}
                    />
                  </div>
                  <div className='space-y-1'>
                    <Label htmlFor={toolGroupFieldId(index, 'patterns')} className='text-xs'>匹配工具名（逗号分隔，支持 *）</Label>
                    <Input
                      id={toolGroupFieldId(index, 'patterns')}
                      disabled={readOnly}
                      value={group.tool_patterns.join(', ')}
                      placeholder='如 Bash, Grep, mcp_github_*'
                      onChange={(e) => {
                        const patterns = e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                        onChange((prev) => ({
                          ...prev,
                          behavior: {
                            ...prev.behavior,
                            tool_groups: (prev.behavior.tool_groups ?? []).map(
                              (g, i) =>
                                i === index ? { ...g, tool_patterns: patterns } : g,
                            ),
                          },
                        }))
                      }}
                    />
                  </div>
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={toolGroupFieldId(index, 'description')} className='text-xs'>分组描述</Label>
                  <Input
                    id={toolGroupFieldId(index, 'description')}
                    disabled={readOnly}
                    value={group.description}
                    placeholder='向智能体说明这组工具的适用场景'
                    onChange={(e) => {
                      const val = e.target.value
                      onChange((prev) => ({
                        ...prev,
                        behavior: {
                          ...prev.behavior,
                          tool_groups: (prev.behavior.tool_groups ?? []).map(
                            (g, i) =>
                              i === index ? { ...g, description: val } : g,
                          ),
                        },
                      }))
                    }}
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={toolGroupFieldId(index, 'instructions')} className='text-xs'>激活指令（可选）</Label>
                  <Input
                    id={toolGroupFieldId(index, 'instructions')}
                    disabled={readOnly}
                    value={group.instructions}
                    placeholder='激活该分组后返回给智能体的使用规范'
                    onChange={(e) => {
                      const val = e.target.value
                      onChange((prev) => ({
                        ...prev,
                        behavior: {
                          ...prev.behavior,
                          tool_groups: (prev.behavior.tool_groups ?? []).map(
                            (g, i) =>
                              i === index ? { ...g, instructions: val } : g,
                          ),
                        },
                      }))
                    }}
                  />
                </div>
              </div>
            ))}
          </CardContent>
        )}
      </Card>

      {/* P1.8: Goal Pipeline (Executor + Verifier) */}
      <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-row items-center justify-between gap-3 p-4 pb-3 sm:px-5 sm:pt-5'>
          <div className='flex items-start gap-2.5'>
            <Target className='mt-0.5 size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
            <div className='space-y-0.5'>
              <CardTitle className='text-sm font-semibold'>目标验收闭环（Goal Pipeline）</CardTitle>
              <CardDescription className='text-xs leading-relaxed'>
                绑定验收智能体，在执行产出未通过评审时自动带着反馈返工，直到通过或达到最大轮数。
              </CardDescription>
            </div>
          </div>
          <Switch
            aria-label='启用目标验收闭环'
            disabled={readOnly}
            checked={Boolean(goalPipeline.enabled)}
            onCheckedChange={(enabled) =>
              onChange((prev) => ({
                ...prev,
                behavior: {
                  ...prev.behavior,
                  goal_pipeline: { ...goalPipeline, enabled },
                },
              }))
            }
          />
        </CardHeader>
        {goalPipeline.enabled && (
          <CardContent className='space-y-3 border-t border-border/40 px-4 pt-4 pb-4 sm:px-5 sm:pb-5'>
            <div className='space-y-1.5'>
              <Label className='text-xs'>验收智能体</Label>
              <Select
                disabled={readOnly}
                value={goalPipeline.verifier_agent_id ?? ''}
                onValueChange={(value) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      goal_pipeline: {
                        ...goalPipeline,
                        verifier_agent_id: value || null,
                      },
                    },
                  }))
                }
              >
                <SelectTrigger className='w-full' aria-label='验收智能体'>
                  <SelectValue placeholder='请选择负责验收评审的智能体' />
                </SelectTrigger>
                <SelectContent>
                  {verifierCandidates.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='goal-max-iters' className='text-xs'>
                  最大验收轮数（1–20）
                </Label>
                <Input
                  id='goal-max-iters'
                  type='number'
                  min={1}
                  max={20}
                  disabled={readOnly}
                  value={goalPipeline.max_iters}
                  onChange={(e) => {
                    const num = e.currentTarget.valueAsNumber
                    if (!Number.isFinite(num)) return
                    onChange((prev) => ({
                      ...prev,
                      behavior: {
                        ...prev.behavior,
                        goal_pipeline: {
                          ...goalPipeline,
                          max_iters: Math.max(1, Math.min(20, Math.round(num))),
                        },
                      },
                    }))
                  }}
                />
              </div>
              <div className='flex items-center justify-between gap-2 rounded-lg bg-background/60 px-3 py-2'>
                <Label htmlFor='goal-reset-ctx' className='text-xs'>
                  每轮重置验收上下文
                </Label>
                <Switch
                  id='goal-reset-ctx'
                  disabled={readOnly}
                  checked={goalPipeline.verifier_reset_context}
                  onCheckedChange={(verifier_reset_context) =>
                    onChange((prev) => ({
                      ...prev,
                      behavior: {
                        ...prev.behavior,
                        goal_pipeline: {
                          ...goalPipeline,
                          verifier_reset_context,
                        },
                      },
                    }))
                  }
                />
              </div>
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='goal-criteria' className='text-xs'>
                默认验收标准（可选）
              </Label>
              <Textarea
                id='goal-criteria'
                disabled={readOnly}
                rows={2}
                value={goalPipeline.acceptance_criteria}
                placeholder='例如：必须给出可执行结论、包含风险清单且格式符合 Markdown 规范'
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      goal_pipeline: {
                        ...goalPipeline,
                        acceptance_criteria: e.target.value,
                      },
                    },
                  }))
                }
              />
            </div>
          </CardContent>
        )}
      </Card>

      {/* P1.7: Remote A2A Agent Proxy */}
      <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
        <CardHeader className='flex flex-row items-center justify-between gap-3 p-4 pb-3 sm:px-5 sm:pt-5'>
          <div className='flex items-start gap-2.5'>
            <Globe className='mt-0.5 size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
            <div className='space-y-0.5'>
              <CardTitle className='text-sm font-semibold'>外部 A2A 智能体接入</CardTitle>
              <CardDescription className='text-xs leading-relaxed'>
                通过 Agent2Agent（A2A）协议探测并绑定远端 Agent Card，将其纳管到当前工作空间。
              </CardDescription>
            </div>
          </div>
          <Switch
            aria-label='启用 A2A 远程接入'
            disabled={readOnly}
            checked={Boolean(a2a.enabled)}
            onCheckedChange={(enabled) =>
              onChange((prev) => ({
                ...prev,
                behavior: {
                  ...prev.behavior,
                  a2a_config: { ...a2a, enabled },
                },
              }))
            }
          />
        </CardHeader>
        {a2a.enabled && (
          <CardContent className='space-y-3 border-t border-border/40 px-4 pt-4 pb-4 sm:px-5 sm:pb-5'>
            <div className='space-y-1.5'>
              <Label htmlFor='a2a-url' className='text-xs'>
                Agent Card 地址
              </Label>
              <div className='flex flex-col gap-2 sm:flex-row'>
                <Input
                  id='a2a-url'
                  disabled={readOnly}
                  value={a2a.agent_card_url ?? ''}
                  placeholder='https://example.com/.well-known/agent-card.json'
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      behavior: {
                        ...prev.behavior,
                        a2a_config: {
                          ...a2a,
                          agent_card_url: e.target.value || null,
                        },
                      },
                    }))
                  }
                />
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={a2aProbing || !(a2a.agent_card_url ?? '').trim()}
                  onClick={() => void handleProbeA2A()}
                  className='h-9 shrink-0 gap-1.5'
                >
                  {a2aProbing ? (
                    <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
                  ) : (
                    <Globe className='size-3.5' aria-hidden='true' />
                  )}
                  <span>探测 Agent Card</span>
                </Button>
              </div>
            </div>
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label htmlFor='a2a-auth-name' className='text-xs'>
                  鉴权 Header 名（可选）
                </Label>
                <Input
                  id='a2a-auth-name'
                  disabled={readOnly}
                  value={a2a.auth_header_name ?? ''}
                  placeholder='Authorization'
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      behavior: {
                        ...prev.behavior,
                        a2a_config: {
                          ...a2a,
                          auth_header_name: e.target.value || null,
                        },
                      },
                    }))
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='a2a-auth-value' className='text-xs'>
                  临时探测 Token（不落盘）
                </Label>
                <Input
                  id='a2a-auth-value'
                  type='password'
                  disabled={readOnly}
                  value={a2aAuthHeaderValue}
                  placeholder='Bearer ...'
                  onChange={(e) => setA2aAuthHeaderValue(e.target.value)}
                />
              </div>
            </div>
            {a2aResult && (
              <div
                className={`flex items-start gap-2 rounded-lg p-2.5 text-xs ${
                  a2aResult.reachable
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'bg-destructive/10 text-destructive'
                }`}
              >
                {a2aResult.reachable ? (
                  <CheckCircle2 className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
                ) : (
                  <XCircle className='mt-0.5 size-4 shrink-0' aria-hidden='true' />
                )}
                <div className='space-y-0.5'>
                  {a2aResult.reachable ? (
                    <>
                      <p className='font-medium'>
                        已连接：{a2aResult.name}（A2A v{a2aResult.protocol_version}）
                      </p>
                      {a2aResult.description && (
                        <p className='text-muted-foreground'>{a2aResult.description}</p>
                      )}
                    </>
                  ) : (
                    <p>探测未连通：{a2aResult.error}</p>
                  )}
                </div>
              </div>
            )}
            {a2a.resolved_name && !a2aResult && (
              <p className='text-xs text-muted-foreground'>
                已解析：{a2a.resolved_name}（A2A v{a2a.resolved_protocol_version || '1.0'}）
                {a2a.resolved_description ? ` · ${a2a.resolved_description}` : ''}
              </p>
            )}
          </CardContent>
        )}
      </Card>

    </div>
  )
}
