import { useState } from 'react'
import { ChevronDown, Clock, Cpu, Layers, Users } from 'lucide-react'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { AgentDraftState } from '../schema'

function ControlledNumberField({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  hint,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: number
  min: number
  max?: number
  step?: number
  hint?: string
  disabled?: boolean
  onChange: (value: number) => void
}) {
  return (
    <div className='space-y-1.5'>
      <Label htmlFor={id} className='text-xs'>
        {label}
      </Label>
      <Input
        id={id}
        type='number'
        required
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={value}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber
          if (Number.isFinite(next)) onChange(next)
        }}
      />
      <p className='text-[11px] text-muted-foreground tabular-nums'>
        {hint ?? (max === undefined ? `范围：${min}+` : `范围：${min} – ${max}`)}
      </p>
    </div>
  )
}

function SwitchRow({
  id,
  title,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string
  title: string
  description?: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className='flex items-center justify-between gap-4 py-1'>
      <div className='space-y-0.5'>
        <Label htmlFor={id} className='text-sm font-medium'>
          {title}
        </Label>
        {description && (
          <p className='text-xs text-muted-foreground'>{description}</p>
        )}
      </div>
      <Switch
        id={id}
        disabled={disabled}
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
    </div>
  )
}

interface AdvancedTabProps {
  draft: AgentDraftState
  readOnly: boolean
  fieldErrors?: Record<string, string>
  onChange: (updater: (prev: AgentDraftState) => AgentDraftState) => void
}

export function AdvancedTab({
  draft,
  readOnly,
  fieldErrors,
  onChange,
}: AdvancedTabProps) {
  const [openReasoning, setOpenReasoning] = useState(true)
  const [openAwareness, setOpenAwareness] = useState(true)
  const [openContext, setOpenContext] = useState(false)
  const [openCollaboration, setOpenCollaboration] = useState(false)

  const isContextOpen = openContext || Boolean(fieldErrors?.summarySchemaText)
  const isCollaborationOpen =
    openCollaboration || Boolean(fieldErrors?.inviteDescription)

  const awareness = draft.behavior.injection_config ?? {
    enabled: true,
    timezone: 'Asia/Shanghai',
    time_interval: 0.5,
    tool_retries_limit: 3,
    context_buffer_ratio: null,
    emit_hint_event: true,
  }

  const chat = draft.behavior.chat_config ?? {}
  const react = chat.react_config ?? {}
  const context = chat.context_config ?? {}
  const invite = chat.invite_config ?? {}
  const team = draft.behavior.team ?? { enabled: false, max_members: 3 }
  const budget = draft.behavior.reply_budget ?? {
    enabled: false,
    token_budget: 10000,
    input_token_weight: 1,
    output_token_weight: 1,
  }

  const updateReact = (patch: Partial<typeof react>) =>
    onChange((prev) => ({
      ...prev,
      behavior: {
        ...prev.behavior,
        chat_config: {
          ...chat,
          react_config: { ...react, ...patch },
        },
      },
    }))

  const updateContext = (patch: Partial<typeof context>) =>
    onChange((prev) => ({
      ...prev,
      behavior: {
        ...prev.behavior,
        chat_config: {
          ...chat,
          context_config: { ...context, ...patch },
        },
      },
    }))

  const updateInvite = (patch: Partial<typeof invite>) =>
    onChange((prev) => ({
      ...prev,
      behavior: {
        ...prev.behavior,
        chat_config: {
          ...chat,
          invite_config: { ...invite, ...patch },
        },
      },
    }))

  return (
    <div className='space-y-4'>
      {/* 1. Reasoning & Interruption */}
      <Collapsible open={openReasoning} onOpenChange={setOpenReasoning}>
        <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
          <CollapsibleTrigger asChild>
            <CardHeader className='cursor-pointer select-none p-4 pb-3 transition-colors hover:bg-muted/40 sm:px-5 sm:pt-5'>
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <Cpu className='size-4 text-muted-foreground' aria-hidden='true' />
                  <div>
                    <CardTitle className='text-sm font-semibold'>
                      推理与中断控制
                    </CardTitle>
                    <CardDescription className='text-xs leading-relaxed'>
                      控制最大 ReAct 轮数、工具拒绝后的行为与用户打断提示。
                    </CardDescription>
                  </div>
                </div>
                <ChevronDown
                  className={`size-4 text-muted-foreground transition-transform ${openReasoning ? 'rotate-180' : ''}`}
                  aria-hidden='true'
                />
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className='space-y-4 border-t border-border/40 px-4 pt-4 pb-4 sm:px-5 sm:pb-5'>
              <div className='grid gap-4 sm:grid-cols-2'>
                <ControlledNumberField
                  id='max-iters'
                  label='最大推理轮数'
                  value={react.max_iters ?? 50}
                  min={0}
                  max={500}
                  disabled={readOnly}
                  onChange={(max_iters) => updateReact({ max_iters })}
                />
                <ControlledNumberField
                  id='grace-iters'
                  label='结构化输出额外轮数'
                  value={react.structured_output_grace_iters ?? 5}
                  min={1}
                  max={50}
                  disabled={readOnly}
                  onChange={(structured_output_grace_iters) =>
                    updateReact({ structured_output_grace_iters })
                  }
                />
              </div>
              <SwitchRow
                id='stop-on-reject'
                title='工具被拒绝时停止推理'
                description='开启后，当人工或策略拒绝工具调用时直接结束当前轮次。'
                checked={react.stop_on_reject ?? false}
                disabled={readOnly}
                onCheckedChange={(stop_on_reject) =>
                  updateReact({ stop_on_reject })
                }
              />
              <SwitchRow
                id='interrupt-cancel-error'
                title='中断后抛出取消错误'
                checked={react.interruption_raise_cancelled_error ?? false}
                disabled={readOnly}
                onCheckedChange={(interruption_raise_cancelled_error) =>
                  updateReact({ interruption_raise_cancelled_error })
                }
              />
              <div className='space-y-1.5'>
                <Label htmlFor='interrupt-message' className='text-xs'>
                  中断回复文案
                </Label>
                <Input
                  id='interrupt-message'
                  disabled={readOnly}
                  maxLength={2000}
                  value={
                    react.interruption_message ??
                    'I notice the interruption. How can I help you?'
                  }
                  onChange={(e) =>
                    updateReact({ interruption_message: e.target.value })
                  }
                />
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      {/* 1.5. Environment Awareness & Offloading (P0.1 & P0.3) */}
      <Collapsible open={openAwareness} onOpenChange={setOpenAwareness}>
        <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
          <CollapsibleTrigger asChild>
            <CardHeader className='cursor-pointer select-none p-4 pb-3 transition-colors hover:bg-muted/40 sm:px-5 sm:pt-5'>
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <Clock className='size-4 text-muted-foreground' aria-hidden='true' />
                  <div>
                    <CardTitle className='text-sm font-semibold'>
                      环境感知注入与上下文卸载
                    </CardTitle>
                    <CardDescription className='text-xs leading-relaxed'>
                      通过 HintBlock 注入时间、待办任务与工具重试熔断提醒，不破坏 Prompt Cache。
                    </CardDescription>
                  </div>
                </div>
                <ChevronDown
                  className={`size-4 text-muted-foreground transition-transform ${openAwareness ? 'rotate-180' : ''}`}
                  aria-hidden='true'
                />
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className='space-y-4 border-t border-border/40 px-4 pt-4 pb-4 sm:px-5 sm:pb-5'>
              <SwitchRow
                id='awareness-enabled'
                title='启用环境感知注入（InjectionConfig）'
                description='自动感知当前时间/时区、规划任务进度与连续工具失败提醒。'
                checked={awareness.enabled}
                disabled={readOnly}
                onCheckedChange={(enabled) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      injection_config: { ...awareness, enabled },
                    },
                  }))
                }
              />
              {awareness.enabled && (
                <div className='grid gap-4 sm:grid-cols-3'>
                  <div className='space-y-1.5'>
                    <Label htmlFor='awareness-tz' className='text-xs'>
                      时区
                    </Label>
                    <Input
                      id='awareness-tz'
                      disabled={readOnly}
                      value={awareness.timezone}
                      placeholder='Asia/Shanghai'
                      onChange={(e) =>
                        onChange((prev) => ({
                          ...prev,
                          behavior: {
                            ...prev.behavior,
                            injection_config: {
                              ...awareness,
                              timezone: e.target.value,
                            },
                          },
                        }))
                      }
                    />
                  </div>
                  <ControlledNumberField
                    id='awareness-interval'
                    label='时间刷新间隔（小时）'
                    value={awareness.time_interval}
                    min={0}
                    max={168}
                    step={0.5}
                    disabled={readOnly}
                    onChange={(time_interval) =>
                      onChange((prev) => ({
                        ...prev,
                        behavior: {
                          ...prev.behavior,
                          injection_config: { ...awareness, time_interval },
                        },
                      }))
                    }
                  />
                  <ControlledNumberField
                    id='awareness-retries'
                    label='工具失败熔断阈值'
                    value={awareness.tool_retries_limit}
                    min={3}
                    max={20}
                    disabled={readOnly}
                    onChange={(tool_retries_limit) =>
                      onChange((prev) => ({
                        ...prev,
                        behavior: {
                          ...prev.behavior,
                          injection_config: { ...awareness, tool_retries_limit },
                        },
                      }))
                    }
                  />
                </div>
              )}
              <SwitchRow
                id='offload-enabled'
                title='压缩与截断内容卸载到工作区（Offload）'
                description='将超长工具返回和已压缩消息写入工作区，允许智能体按需 Read/Grep 回溯。'
                checked={draft.behavior.offload_enabled ?? true}
                disabled={readOnly}
                onCheckedChange={(offload_enabled) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: { ...prev.behavior, offload_enabled },
                  }))
                }
              />
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      {/* 2. Context & Compression */}
      <Collapsible open={isContextOpen} onOpenChange={setOpenContext}>
        <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
          <CollapsibleTrigger asChild>
            <CardHeader className='cursor-pointer select-none p-4 pb-3 transition-colors hover:bg-muted/40 sm:px-5 sm:pt-5'>
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <Layers className='size-4 text-muted-foreground' aria-hidden='true' />
                  <div>
                    <CardTitle className='text-sm font-semibold'>
                      上下文与压缩策略
                    </CardTitle>
                    <CardDescription className='text-xs leading-relaxed'>
                      调优长对话压缩阈值、工具结果上限、图片数量及摘要模板。
                    </CardDescription>
                  </div>
                </div>
                <ChevronDown
                  className={`size-4 text-muted-foreground transition-transform ${isContextOpen ? 'rotate-180' : ''}`}
                  aria-hidden='true'
                />
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className='space-y-4 border-t border-border/40 px-4 pt-4 pb-4 sm:px-5 sm:pb-5'>
              <div className='grid gap-4 sm:grid-cols-3'>
                <ControlledNumberField
                  id='trigger-ratio'
                  label='压缩触发比例'
                  value={context.trigger_ratio ?? 0.8}
                  min={0.01}
                  max={0.9}
                  step={0.01}
                  disabled={readOnly}
                  onChange={(trigger_ratio) => updateContext({ trigger_ratio })}
                />
                <ControlledNumberField
                  id='reserve-ratio'
                  label='上下文预留比例'
                  value={context.reserve_ratio ?? 0.1}
                  min={0.01}
                  max={0.89}
                  step={0.01}
                  disabled={readOnly}
                  onChange={(reserve_ratio) => updateContext({ reserve_ratio })}
                />
                <ControlledNumberField
                  id='buffer-ratio'
                  label='上下文缓冲比例'
                  value={context.context_buffer_ratio ?? 0.2}
                  min={0}
                  max={0.89}
                  step={0.01}
                  disabled={readOnly}
                  onChange={(context_buffer_ratio) =>
                    updateContext({ context_buffer_ratio })
                  }
                />
              </div>
              <div className='grid gap-4 sm:grid-cols-2'>
                <ControlledNumberField
                  id='tool-result-limit'
                  label='工具结果 token 上限'
                  value={context.tool_result_limit ?? 50000}
                  min={0}
                  disabled={readOnly}
                  onChange={(tool_result_limit) =>
                    updateContext({ tool_result_limit })
                  }
                />
                <ControlledNumberField
                  id='max-image-num'
                  label='上下文图片上限'
                  value={context.max_image_num ?? 5}
                  min={0}
                  disabled={readOnly}
                  onChange={(max_image_num) => updateContext({ max_image_num })}
                />
              </div>
              <SwitchRow
                id='compression-tool'
                title='允许主动压缩上下文'
                checked={context.compression_tool_enabled ?? false}
                disabled={readOnly}
                onCheckedChange={(compression_tool_enabled) =>
                  updateContext({ compression_tool_enabled })
                }
              />
              <SwitchRow
                id='compression-fallback'
                title='压缩失败时截断旧上下文'
                checked={context.compression_fallback_to_truncation ?? true}
                disabled={readOnly}
                onCheckedChange={(compression_fallback_to_truncation) =>
                  updateContext({ compression_fallback_to_truncation })
                }
              />
              <div className='space-y-1.5'>
                <Label htmlFor='compression-prompt' className='text-xs'>
                  压缩提示词（留空使用默认值）
                </Label>
                <Textarea
                  id='compression-prompt'
                  disabled={readOnly}
                  maxLength={16000}
                  value={context.compression_prompt ?? ''}
                  placeholder='留空使用原生默认值'
                  onChange={(e) =>
                    updateContext({
                      compression_prompt: e.target.value || null,
                    })
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='summary-template' className='text-xs'>
                  摘要模板（留空使用默认值）
                </Label>
                <Textarea
                  id='summary-template'
                  disabled={readOnly}
                  maxLength={16000}
                  value={context.summary_template ?? ''}
                  placeholder='留空使用原生默认值'
                  onChange={(e) =>
                    updateContext({
                      summary_template: e.target.value || null,
                    })
                  }
                />
              </div>
              <div className='space-y-1.5'>
                <Label htmlFor='summary-schema' className='text-xs'>
                  摘要 JSON Schema（可选）
                </Label>
                <Textarea
                  id='summary-schema'
                  disabled={readOnly}
                  className='min-h-[96px] font-mono text-xs'
                  value={draft.summarySchemaText}
                  placeholder='{"type": "object", "properties": {}}'
                  onChange={(e) =>
                    onChange((prev) => ({
                      ...prev,
                      summarySchemaText: e.target.value,
                    }))
                  }
                />
                {fieldErrors?.summarySchemaText && (
                  <p className='text-xs text-destructive'>
                    {fieldErrors.summarySchemaText}
                  </p>
                )}
              </div>
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      {/* 3. Collaboration, Budget & Tracing */}
      <Collapsible open={isCollaborationOpen} onOpenChange={setOpenCollaboration}>
        <Card className='rounded-2xl border-0 bg-muted/20 shadow-none gap-0 overflow-hidden py-0'>
          <CollapsibleTrigger asChild>
            <CardHeader className='cursor-pointer select-none p-4 pb-3 transition-colors hover:bg-muted/40 sm:px-5 sm:pt-5'>
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <Users className='size-4 text-muted-foreground' aria-hidden='true' />
                  <div>
                    <CardTitle className='text-sm font-semibold'>
                      团队协作、预算与追踪
                    </CardTitle>
                    <CardDescription className='text-xs leading-relaxed'>
                      管理多智能体团队协同、回复 token 预算与调用追踪。
                    </CardDescription>
                  </div>
                </div>
                <ChevronDown
                  className={`size-4 text-muted-foreground transition-transform ${isCollaborationOpen ? 'rotate-180' : ''}`}
                  aria-hidden='true'
                />
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className='space-y-4 border-t border-border/40 px-4 pt-4 pb-4 sm:px-5 sm:pb-5'>
              <SwitchRow
                id='team-enabled'
                title='启用智能体团队'
                description='允许在会话中编排子智能体协同完成复杂任务。'
                checked={Boolean(team.enabled)}
                disabled={readOnly}
                onCheckedChange={(enabled) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      team: { ...team, enabled },
                    },
                  }))
                }
              />
              {team.enabled && (
                <ControlledNumberField
                  id='team-max-members'
                  label='团队成员上限'
                  value={team.max_members ?? 3}
                  min={1}
                  max={10}
                  disabled={readOnly}
                  onChange={(max_members) =>
                    onChange((prev) => ({
                      ...prev,
                      behavior: {
                        ...prev.behavior,
                        team: { ...team, max_members },
                      },
                    }))
                  }
                />
              )}

              <SwitchRow
                id='invitable'
                title='允许其他团队邀请此智能体'
                checked={invite.invitable ?? false}
                disabled={readOnly}
                onCheckedChange={(invitable) => updateInvite({ invitable })}
              />
              {invite.invitable && (
                <div className='space-y-1.5'>
                  <Label htmlFor='invite-desc' className='text-xs'>
                    邀请说明 <span className='text-destructive'>*</span>
                  </Label>
                  <Input
                    id='invite-desc'
                    disabled={readOnly}
                    maxLength={2000}
                    value={invite.invite_description ?? ''}
                    placeholder='说明该智能体擅长承接的任务范围'
                    onChange={(e) =>
                      updateInvite({
                        invite_description: e.target.value || null,
                      })
                    }
                  />
                  {fieldErrors?.inviteDescription && (
                    <p className='text-xs text-destructive'>
                      {fieldErrors.inviteDescription}
                    </p>
                  )}
                </div>
              )}

              <SwitchRow
                id='budget-enabled'
                title='启用回复预算'
                description='达到阈值后，智能体将在下一轮停止调用工具并收尾。'
                checked={Boolean(budget.enabled)}
                disabled={readOnly}
                onCheckedChange={(enabled) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: {
                      ...prev.behavior,
                      reply_budget: { ...budget, enabled },
                    },
                  }))
                }
              />
              {budget.enabled && (
                <div className='grid gap-3 sm:grid-cols-3'>
                  <ControlledNumberField
                    id='token-budget'
                    label='加权 token 预算'
                    value={budget.token_budget ?? 10000}
                    min={1}
                    max={1000000}
                    disabled={readOnly}
                    onChange={(token_budget) =>
                      onChange((prev) => ({
                        ...prev,
                        behavior: {
                          ...prev.behavior,
                          reply_budget: { ...budget, token_budget },
                        },
                      }))
                    }
                  />
                  <ControlledNumberField
                    id='input-weight'
                    label='输入 token 权重'
                    value={budget.input_token_weight ?? 1}
                    min={0.01}
                    max={100}
                    step={0.01}
                    disabled={readOnly}
                    onChange={(input_token_weight) =>
                      onChange((prev) => ({
                        ...prev,
                        behavior: {
                          ...prev.behavior,
                          reply_budget: { ...budget, input_token_weight },
                        },
                      }))
                    }
                  />
                  <ControlledNumberField
                    id='output-weight'
                    label='输出 token 权重'
                    value={budget.output_token_weight ?? 1}
                    min={0.01}
                    max={100}
                    step={0.01}
                    disabled={readOnly}
                    onChange={(output_token_weight) =>
                      onChange((prev) => ({
                        ...prev,
                        behavior: {
                          ...prev.behavior,
                          reply_budget: { ...budget, output_token_weight },
                        },
                      }))
                    }
                  />
                </div>
              )}

              <SwitchRow
                id='tracing-enabled'
                title='启用回复追踪'
                description='记录完整推理轨迹与工具耗时以便排查与评估。'
                checked={draft.behavior.tracing_enabled ?? false}
                disabled={readOnly}
                onCheckedChange={(tracing_enabled) =>
                  onChange((prev) => ({
                    ...prev,
                    behavior: { ...prev.behavior, tracing_enabled },
                  }))
                }
              />
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </div>
  )
}
