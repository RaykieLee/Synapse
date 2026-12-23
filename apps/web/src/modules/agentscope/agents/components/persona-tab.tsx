import { useId, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  ChevronRight,
  Lock,
  Maximize2,
  Minimize2,
  Plug,
  Plus,
  Sparkles,
  Users,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type {
  CredentialPublic,
  GatewayModelPublic,
} from '../../api/credentials'
import type { ManagedResourcePublic } from '../../api/resources'
import { ScopeBadge } from '../../shared-badges'
import {
  estimateTokens,
  PERMISSION_MODES,
  PROMPT_TEMPLATES,
  type AgentDraftState,
} from '../schema'

export type StudioTabValue =
  | 'persona'
  | 'model'
  | 'capabilities'
  | 'risk'
  | 'advanced'

export interface PersonaTabProps {
  mode: 'create' | 'edit'
  draft: AgentDraftState
  credentials: CredentialPublic[]
  gatewayModels: GatewayModelPublic[]
  gatewayModelsLoading?: boolean
  knowledgeItems: Array<{ id: string; name: string }>
  mcpItems: ManagedResourcePublic[]
  skillItems: ManagedResourcePublic[]
  credentialAvailable?: boolean
  identityEditing: boolean
  onIdentityEditingChange: (open: boolean) => void
  readOnly: boolean
  fieldErrors?: Record<string, string>
  onChange: (updater: (prev: AgentDraftState) => AgentDraftState) => void
  onSwitchTab: (tab: Exclude<StudioTabValue, 'persona'>) => void
}

function formatQuickRouteLabel(item: GatewayModelPublic): string {
  const title =
    item.name && item.name !== item.id ? `${item.name} (${item.id})` : item.id
  return `网关路由 · ${title}`
}

export function PersonaTab({
  mode,
  draft,
  credentials,
  gatewayModels,
  gatewayModelsLoading = false,
  knowledgeItems,
  mcpItems,
  skillItems,
  credentialAvailable,
  identityEditing,
  onIdentityEditingChange,
  readOnly,
  fieldErrors,
  onChange,
  onSwitchTab,
}: PersonaTabProps) {
  const nameId = useId()
  const descId = useId()
  const promptId = useId()
  const stopOnRejectQuickId = useId()
  const [promptExpanded, setPromptExpanded] = useState(false)

  const promptTokens = estimateTokens(draft.systemPrompt)
  const showIdentityPanel =
    mode === 'create' || identityEditing || Boolean(fieldErrors?.name)

  const matchedCredential = draft.defaultCredentialId
    ? credentials.find((c) => c.id === draft.defaultCredentialId)
    : undefined
  const hasBrokenCredential = Boolean(
    draft.defaultCredentialId && credentialAvailable === false,
  )
  const modelInGatewayList =
    !draft.defaultModel ||
    gatewayModels.some((m) => m.id === draft.defaultModel)
  const maxIters = draft.behavior.chat_config?.react_config?.max_iters ?? 50

  // Capability chips data
  const boundKbIds = draft.ragBinding.knowledge_base_ids ?? []
  const kbNameMap = new Map(knowledgeItems.map((kb) => [kb.id, kb.name]))
  const visibleKbIds = boundKbIds.slice(0, 2)
  const extraKbCount = Math.max(0, boundKbIds.length - 2)

  const visibleMcps = mcpItems.slice(0, 2)
  const extraMcpCount = Math.max(0, mcpItems.length - 2)

  const visibleSkills = skillItems.slice(0, 2)
  const extraSkillCount = Math.max(0, skillItems.length - 2)

  const toggleChips: string[] = []
  if (draft.behavior.plan_tools_enabled) toggleChips.push('任务规划')
  if (draft.behavior.reme?.enabled) {
    const engineLabel =
      draft.behavior.reme.engine === 'agentic'
        ? 'Agentic'
        : draft.behavior.reme.engine === 'mem0'
          ? 'Mem0'
          : 'ReMe'
    toggleChips.push(`记忆 · ${engineLabel}`)
  }
  const toolGroupCount = draft.behavior.tool_groups?.length ?? 0
  if (toolGroupCount > 0) toggleChips.push(`工具组 (${toolGroupCount})`)
  if (draft.behavior.goal_pipeline?.enabled) toggleChips.push('验收闭环')
  if (draft.behavior.a2a_config?.enabled) toggleChips.push('A2A')

  const currentMode =
    PERMISSION_MODES.find((item) => item.value === draft.behavior.permission_mode) ??
    PERMISSION_MODES[0]
  const stopOnReject =
    draft.behavior.chat_config?.react_config?.stop_on_reject ?? false

  return (
    <div className='space-y-5'>
      {/* 0. Collapsible Identity & Scope Panel */}
      {showIdentityPanel && (
        <section className='space-y-4 rounded-xl border border-border/80 bg-muted/20 p-4'>
          <div className='flex items-center justify-between gap-2'>
            <div>
              <h2 className='text-sm font-semibold text-foreground'>
                基础身份与作用域
              </h2>
              <p className='text-xs text-muted-foreground'>
                定义名称、职责简介与可见范围，系统将自动匹配对应岗位头像。
              </p>
            </div>
            {mode === 'edit' && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                onClick={() => onIdentityEditingChange(false)}
                className='h-8 shrink-0 rounded-lg px-2.5 text-xs'
              >
                完成编辑
              </Button>
            )}
          </div>

          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor={nameId}>
                智能体名称 <span className='text-destructive'>*</span>
              </Label>
              <Input
                id={nameId}
                value={draft.name}
                disabled={readOnly}
                maxLength={120}
                placeholder='例如：架构助手'
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, name: e.target.value }))
                }
                className='rounded-lg bg-background'
              />
              {fieldErrors?.name && (
                <p className='text-xs text-destructive'>{fieldErrors.name}</p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={descId}>简介（可选）</Label>
              <Input
                id={descId}
                value={draft.description}
                disabled={readOnly}
                maxLength={1000}
                placeholder='一句话说明适用场景'
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, description: e.target.value }))
                }
                className='rounded-lg bg-background'
              />
            </div>
          </div>

          <div className='space-y-2'>
            <Label>作用域</Label>
            {mode === 'create' && !readOnly ? (
              <div
                className='grid gap-2.5 sm:grid-cols-2'
                role='radiogroup'
                aria-label='作用域'
              >
                {(
                  [
                    {
                      value: 'personal',
                      icon: Lock,
                      title: '个人私有',
                      desc: '仅本人可见、编辑并在个人会话中使用',
                    },
                    {
                      value: 'workspace',
                      icon: Users,
                      title: '空间共享',
                      desc: '当前工作空间活跃成员均可用于发起对话',
                    },
                  ] as const
                ).map(({ value, icon: Icon, title, desc }) => {
                  const selected = draft.scope === value
                  return (
                    <button
                      key={value}
                      type='button'
                      role='radio'
                      aria-checked={selected}
                      onClick={() =>
                        onChange((prev) => {
                          const cred = credentials.find(
                            (c) => c.id === prev.defaultCredentialId,
                          )
                          const shouldClearCred =
                            value === 'workspace' && cred?.scope === 'personal'
                          return {
                            ...prev,
                            scope: value,
                            defaultCredentialId: shouldClearCred
                              ? ''
                              : prev.defaultCredentialId,
                            defaultModel: shouldClearCred
                              ? ''
                              : prev.defaultModel,
                          }
                        })
                      }
                      className={`flex flex-col items-start gap-1 rounded-xl border bg-background p-3 text-left transition-colors ${
                        selected
                          ? 'border-primary bg-primary/[0.04] ring-1 ring-primary/20'
                          : 'border-border/80 hover:bg-muted/40'
                      }`}
                    >
                      <span className='flex items-center gap-1.5 text-sm font-medium'>
                        <Icon className='size-3.5' aria-hidden='true' />
                        {title}
                      </span>
                      <span className='text-xs text-muted-foreground'>
                        {desc}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className='flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-xs text-muted-foreground'>
                <ScopeBadge scope={draft.scope} />
                <span>智能体创建后不可更改作用域</span>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 1. Model Route Quick Selector */}
      <section className='space-y-2.5'>
        <div className='flex items-center justify-between gap-2'>
          <h2 className='text-sm font-semibold text-foreground'>模型路由</h2>
          <button
            type='button'
            onClick={() => onSwitchTab('model')}
            className='inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
          >
            <span>完整路由与凭据</span>
            <ChevronRight className='size-3.5' aria-hidden='true' />
          </button>
        </div>

        {!draft.defaultCredentialId ? (
          <div className='flex flex-col gap-2 rounded-xl border border-border/80 bg-background px-3 py-2 transition-colors focus-within:ring-2 focus-within:ring-ring/20 sm:flex-row sm:items-center'>
            <select
              aria-label='快速选择模型路由'
              disabled={readOnly || (gatewayModelsLoading && !draft.defaultModel)}
              value={draft.defaultModel}
              onChange={(e) =>
                onChange((prev) => ({
                  ...prev,
                  defaultCredentialId: '',
                  defaultModel: e.target.value,
                }))
              }
              className='w-full min-w-0 flex-1 truncate bg-transparent py-1 pr-2 text-sm text-foreground outline-none disabled:cursor-not-allowed disabled:opacity-60'
            >
              <option value=''>不预设默认路由（对话时选择）</option>
              {!modelInGatewayList && draft.defaultModel && (
                <option value={draft.defaultModel}>
                  网关路由 · {draft.defaultModel}（当前绑定）
                </option>
              )}
              {gatewayModels.map((item) => (
                <option key={item.id} value={item.id}>
                  {formatQuickRouteLabel(item)}
                </option>
              ))}
            </select>
            <div className='flex shrink-0 items-center gap-1.5'>
              {draft.defaultModel ? (
                <>
                  <Badge
                    variant='secondary'
                    className='rounded-md px-2 py-0.5 text-[11px] font-normal text-muted-foreground'
                  >
                    免密钥路由
                  </Badge>
                  <Badge
                    variant='outline'
                    className='rounded-md px-2 py-0.5 text-[11px] font-normal text-muted-foreground tabular-nums'
                  >
                    最大 {maxIters} 轮
                  </Badge>
                </>
              ) : (
                <Badge
                  variant='outline'
                  className='rounded-md px-2 py-0.5 text-[11px] font-normal text-muted-foreground'
                >
                  对话时选择
                </Badge>
              )}
            </div>
          </div>
        ) : (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${
              hasBrokenCredential
                ? 'border-destructive/50 bg-destructive/[0.04]'
                : 'border-border/80 bg-background'
            }`}
          >
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <span className='truncate text-sm font-medium text-foreground'>
                {matchedCredential?.name || '自定义凭据'} ·{' '}
                {draft.defaultModel || '未选模型'}
              </span>
              {hasBrokenCredential ? (
                <Badge
                  variant='destructive'
                  className='gap-1 text-[11px] font-normal'
                >
                  <AlertTriangle className='size-3' aria-hidden='true' />
                  <span>凭据异常</span>
                </Badge>
              ) : (
                <Badge variant='secondary' className='text-[11px] font-normal'>
                  自定义凭据
                </Badge>
              )}
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => onSwitchTab('model')}
              className='h-8 shrink-0 rounded-lg text-xs'
            >
              修改凭据
            </Button>
          </div>
        )}
      </section>

      {/* 2. System Prompt */}
      <section className='space-y-2.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='text-sm font-semibold text-foreground'>系统提示词</h2>
          <div className='flex items-center gap-1.5'>
            {!readOnly && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-8 gap-1.5 rounded-lg text-xs'
                  >
                    <Sparkles className='size-3.5' aria-hidden='true' />
                    <span>插入模板</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end' className='w-44'>
                  {PROMPT_TEMPLATES.map((tpl) => (
                    <DropdownMenuItem
                      key={tpl.id}
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          systemPrompt: prev.systemPrompt.trim()
                            ? `${prev.systemPrompt.trim()}\n\n${tpl.content}`
                            : tpl.content,
                        }))
                      }
                    >
                      {tpl.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-8 gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground'
              onClick={() => setPromptExpanded((v) => !v)}
            >
              {promptExpanded ? (
                <>
                  <Minimize2 className='size-3.5' aria-hidden='true' />
                  <span>收起</span>
                </>
              ) : (
                <>
                  <Maximize2 className='size-3.5' aria-hidden='true' />
                  <span>展开</span>
                </>
              )}
            </Button>
          </div>
        </div>

        <div className='overflow-hidden rounded-xl border border-border/80 bg-muted/20 transition-colors focus-within:border-foreground/30 focus-within:ring-2 focus-within:ring-ring/15'>
          <Label htmlFor={promptId} className='sr-only'>
            系统提示词
          </Label>
          <Textarea
            id={promptId}
            disabled={readOnly}
            value={draft.systemPrompt}
            maxLength={16000}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, systemPrompt: e.target.value }))
            }
            placeholder='例如：你是一名资深的系统架构专家，请先给出整体结论，再按优先级列出分析依据与建议方案…'
            className={`resize-y rounded-none border-0 bg-transparent px-4 py-3 font-mono text-[13px] leading-relaxed shadow-none focus-visible:ring-0 ${
              promptExpanded ? 'min-h-[420px]' : 'min-h-[200px]'
            }`}
          />
          <div className='flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-background/40 px-4 py-2 text-xs text-muted-foreground tabular-nums'>
            <span>支持 Markdown 结构化指令</span>
            <div className='flex items-center gap-2'>
              <span>{draft.systemPrompt.length} / 16000 字符</span>
              <span className='text-border' aria-hidden='true'>
                ·
              </span>
              <span>≈ {promptTokens} tokens</span>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Capability Extension Chips */}
      <section className='space-y-2.5'>
        <div className='flex items-center justify-between gap-2'>
          <h2 className='text-sm font-semibold text-foreground'>能力扩展</h2>
          <button
            type='button'
            onClick={() => onSwitchTab('capabilities')}
            className='inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
          >
            <span>全部配置</span>
            <ChevronRight className='size-3.5' aria-hidden='true' />
          </button>
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          {visibleKbIds.map((kbId) => (
            <button
              key={`kb-${kbId}`}
              type='button'
              onClick={() => onSwitchTab('capabilities')}
              className='inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/80 bg-background px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-foreground/25 hover:bg-muted/40'
            >
              <BookOpen
                className='size-3.5 shrink-0 text-muted-foreground'
                aria-hidden='true'
              />
              <span className='truncate'>
                知识库 · {kbNameMap.get(kbId) ?? kbId}
              </span>
            </button>
          ))}
          {extraKbCount > 0 && (
            <button
              type='button'
              onClick={() => onSwitchTab('capabilities')}
              className='inline-flex items-center rounded-lg border border-border/80 bg-muted/30 px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground tabular-nums'
            >
              知识库 +{extraKbCount}
            </button>
          )}

          {visibleMcps.map((mcp) => (
            <button
              key={`mcp-${mcp.id}`}
              type='button'
              onClick={() => onSwitchTab('capabilities')}
              className='inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/80 bg-background px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-foreground/25 hover:bg-muted/40'
            >
              <Plug
                className='size-3.5 shrink-0 text-muted-foreground'
                aria-hidden='true'
              />
              <span className='truncate'>MCP · {mcp.name}</span>
            </button>
          ))}
          {extraMcpCount > 0 && (
            <button
              type='button'
              onClick={() => onSwitchTab('capabilities')}
              className='inline-flex items-center rounded-lg border border-border/80 bg-muted/30 px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground tabular-nums'
            >
              MCP +{extraMcpCount}
            </button>
          )}

          {visibleSkills.map((skill) => (
            <button
              key={`skill-${skill.id}`}
              type='button'
              onClick={() => onSwitchTab('capabilities')}
              className='inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/80 bg-background px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-foreground/25 hover:bg-muted/40'
            >
              <Sparkles
                className='size-3.5 shrink-0 text-muted-foreground'
                aria-hidden='true'
              />
              <span className='truncate'>技能 · {skill.name}</span>
            </button>
          ))}
          {extraSkillCount > 0 && (
            <button
              type='button'
              onClick={() => onSwitchTab('capabilities')}
              className='inline-flex items-center rounded-lg border border-border/80 bg-muted/30 px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground tabular-nums'
            >
              技能 +{extraSkillCount}
            </button>
          )}

          {toggleChips.map((label) => (
            <button
              key={`cap-${label}`}
              type='button'
              onClick={() => onSwitchTab('capabilities')}
              className='inline-flex items-center rounded-lg border border-border/80 bg-muted/30 px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-foreground/25 hover:bg-muted/60'
            >
              {label}
            </button>
          ))}

          <button
            type='button'
            onClick={() => onSwitchTab('capabilities')}
            className='inline-flex items-center gap-1 rounded-lg border border-dashed border-border px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-foreground/35 hover:bg-muted/30 hover:text-foreground'
          >
            <Plus className='size-3.5' aria-hidden='true' />
            <span>添加能力</span>
          </button>
        </div>
      </section>

      {/* 4. Risk & Safety Summary */}
      <section className='space-y-2.5'>
        <div className='flex items-center justify-between gap-2'>
          <h2 className='text-sm font-semibold text-foreground'>风控与安全</h2>
          <button
            type='button'
            onClick={() => onSwitchTab('risk')}
            className='inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
          >
            <span>审批模式设置</span>
            <ChevronRight className='size-3.5' aria-hidden='true' />
          </button>
        </div>

        <div className='divide-y divide-border/70 rounded-xl border border-border/80 bg-background'>
          <div className='flex flex-wrap items-center justify-between gap-3 px-4 py-3'>
            <div className='min-w-0 flex-1 space-y-0.5'>
              <div className='flex flex-wrap items-center gap-2'>
                <p className='text-sm font-medium text-foreground'>
                  权限模式 · {currentMode.title}
                </p>
                <Badge
                  variant={currentMode.tone}
                  className='text-[10px] font-normal'
                >
                  {currentMode.badge}
                </Badge>
              </div>
              <p className='text-xs leading-relaxed text-muted-foreground'>
                {currentMode.desc}
              </p>
            </div>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => onSwitchTab('risk')}
              className='h-8 shrink-0 rounded-lg text-xs'
            >
              调整模式
            </Button>
          </div>

          <div className='flex items-center justify-between gap-4 px-4 py-3'>
            <div className='min-w-0 space-y-0.5'>
              <Label
                htmlFor={stopOnRejectQuickId}
                className='text-sm font-medium text-foreground'
              >
                工具被拒绝时停止推理
              </Label>
              <p className='text-xs text-muted-foreground'>
                人工或策略拒绝工具调用时直接结束当前轮次
              </p>
            </div>
            <Switch
              id={stopOnRejectQuickId}
              disabled={readOnly}
              checked={stopOnReject}
              onCheckedChange={(checked) =>
                onChange((prev) => ({
                  ...prev,
                  behavior: {
                    ...prev.behavior,
                    chat_config: {
                      ...(prev.behavior.chat_config ?? {}),
                      react_config: {
                        ...(prev.behavior.chat_config?.react_config ?? {}),
                        stop_on_reject: checked,
                      },
                    },
                  },
                }))
              }
            />
          </div>
        </div>
      </section>
    </div>
  )
}
