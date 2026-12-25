import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { AgentCreateRequest, AgentPublic } from './api/generated'

type Settings = Pick<AgentCreateRequest, 'chat_config' | 'permission_mode' | 'team' | 'reme' | 'reply_budget' | 'tracing_enabled'>

export function agentSettings(agent?: AgentPublic): Settings {
  return {
    chat_config: agent?.chat_config ?? { context_config: {}, react_config: {}, invite_config: {} },
    permission_mode: agent?.permission_mode ?? 'default',
    team: agent?.team ?? { enabled: false, max_members: 3 },
    reme: agent?.reme ?? { enabled: false, mode: 'both', top_k: 5 },
    reply_budget: agent?.reply_budget ?? { enabled: false, token_budget: 10000, input_token_weight: 1, output_token_weight: 1 },
    tracing_enabled: agent?.tracing_enabled ?? false,
  }
}

const modes = {
  default: ['默认确认', '按原生规则确认工具调用，工作区的显式允许和拒绝仍生效。'],
  accept_edits: ['接受编辑', '自动放行工作目录内的文件读写，其余操作照常检查。'],
  explore: ['只读探索', '允许只读探索，拒绝修改类操作。'],
  dont_ask: ['无人值守', '需要确认的调用会被拒绝，适合无人值守。'],
  bypass: ['跳过原生询问（高风险）', '仅 K8s 主会话可用。其他部署和团队成员按无人值守执行。工作区限制始终生效。'],
} as const

function NumberField({ name, value, min, max, step = 1, change }: {
  name: string; value: number; min: number; max?: number; step?: number; change: (value: number) => void
}) {
  return <label className='grid gap-1 text-sm'>
    {name}
    <Input type='number' required min={min} max={max} step={step} value={value}
      onChange={event => {
        event.currentTarget.setCustomValidity('')
        const { valueAsNumber, validity } = event.currentTarget
        if (validity.valid && Number.isFinite(valueAsNumber)) change(valueAsNumber)
      }} />
    <span className='text-xs text-muted-foreground tabular-nums'>{max === undefined ? `${min}+` : `${min} – ${max}`}</span>
  </label>
}

function Check({ name, value, change }: { name: string; value: boolean; change: (value: boolean) => void }) {
  return <label className='flex min-h-9 items-center gap-2 text-sm'>
    <input type='checkbox' checked={value} onChange={(event) => change(event.currentTarget.checked)} /> {name}
  </label>
}

export function AgentConfigFields({ settings, change, readOnly = false }: {
  settings: Settings; change?: (settings: Settings) => void; readOnly?: boolean
}) {
  const chat = settings.chat_config ?? {}
  const context = chat.context_config ?? {}
  const react = chat.react_config ?? {}
  const invite = chat.invite_config ?? {}
  const mode = settings.permission_mode ?? 'default'
  const save = (next: Partial<Settings>) => change?.({ ...settings, ...next })
  const updateContext = (next: Partial<typeof context>) => save({ chat_config: { ...chat, context_config: { ...context, ...next } } })
  const updateReact = (next: Partial<typeof react>) => save({ chat_config: { ...chat, react_config: { ...react, ...next } } })
  const updateInvite = (next: Partial<typeof invite>) => save({ chat_config: { ...chat, invite_config: { ...invite, ...next } } })
  return <div className='space-y-3'>
    {readOnly && <p className='text-sm text-muted-foreground'>当前配置为只读。</p>}
    <details className='rounded-md border p-3'>
      <summary className='cursor-pointer text-sm font-medium'>对话与生成参数</summary>
      <fieldset disabled={readOnly} className='mt-3 space-y-3'>
        <div className='grid gap-3 sm:grid-cols-2'>
          <NumberField name='最大推理轮数' value={react.max_iters ?? 50} min={0} max={500} change={max_iters => updateReact({ max_iters })} />
          <NumberField name='结构化输出额外轮数' value={react.structured_output_grace_iters ?? 5} min={1} max={50} change={structured_output_grace_iters => updateReact({ structured_output_grace_iters })} />
          <NumberField name='压缩触发比例' value={context.trigger_ratio ?? 0.8} min={0.01} max={0.9} step={0.01} change={trigger_ratio => updateContext({ trigger_ratio })} />
          <NumberField name='上下文预留比例' value={context.reserve_ratio ?? 0.1} min={0.01} max={0.89} step={0.01} change={reserve_ratio => updateContext({ reserve_ratio })} />
          <NumberField name='上下文缓冲比例' value={context.context_buffer_ratio ?? 0.2} min={0} max={0.89} step={0.01} change={context_buffer_ratio => updateContext({ context_buffer_ratio })} />
          <NumberField name='工具结果 token 上限' value={context.tool_result_limit ?? 50000} min={0} change={tool_result_limit => updateContext({ tool_result_limit })} />
          <NumberField name='上下文图片上限' value={context.max_image_num ?? 5} min={0} change={max_image_num => updateContext({ max_image_num })} />
        </div>
        <Check name='允许主动压缩上下文' value={context.compression_tool_enabled ?? false} change={compression_tool_enabled => updateContext({ compression_tool_enabled })} />
        <Check name='压缩失败时截断旧上下文' value={context.compression_fallback_to_truncation ?? true} change={compression_fallback_to_truncation => updateContext({ compression_fallback_to_truncation })} />
        <Check name='工具被拒绝时停止推理' value={react.stop_on_reject ?? false} change={stop_on_reject => updateReact({ stop_on_reject })} />
        <Check name='中断后抛出取消错误' value={react.interruption_raise_cancelled_error ?? false} change={interruption_raise_cancelled_error => updateReact({ interruption_raise_cancelled_error })} />
        <label className='grid gap-1 text-sm'>中断回复<Input value={react.interruption_message ?? 'I notice the interruption. How can I help you?'} maxLength={2000} onChange={event => updateReact({ interruption_message: event.target.value })} /></label>
        <label className='grid gap-1 text-sm'>压缩提示词<Textarea value={context.compression_prompt ?? ''} maxLength={16000} placeholder='留空使用原生默认值' onChange={event => updateContext({ compression_prompt: event.target.value || null })} /></label>
        <label className='grid gap-1 text-sm'>摘要模板<Textarea value={context.summary_template ?? ''} maxLength={16000} placeholder='留空使用原生默认值' onChange={event => updateContext({ summary_template: event.target.value || null })} /></label>
        <label className='grid gap-1 text-sm'>摘要 JSON Schema<Textarea defaultValue={context.summary_schema ? JSON.stringify(context.summary_schema, null, 2) : ''} placeholder='留空使用原生默认值' onChange={event => {
          try {
            const value = event.target.value.trim() ? JSON.parse(event.target.value) : null
            if (value !== null && (typeof value !== 'object' || Array.isArray(value))) throw new Error()
            event.target.setCustomValidity('')
            updateContext({ summary_schema: value })
          } catch { event.target.setCustomValidity('请输入 JSON 对象') }
        }} /></label>
        <Check name='允许其他团队邀请此智能体' value={invite.invitable ?? false} change={invitable => updateInvite({ invitable })} />
        <label className='grid gap-1 text-sm'>邀请说明<Input required={invite.invitable} maxLength={2000} value={invite.invite_description ?? ''} onChange={event => updateInvite({ invite_description: event.target.value || null })} /></label>
      </fieldset>
    </details>
    <details className='rounded-md border p-3'>
      <summary className='cursor-pointer text-sm font-medium'>权限与安全模式</summary>
      <fieldset disabled={readOnly} className='mt-3 space-y-2'>
        <label className='grid gap-1 text-sm'>权限模式
          <select className='rounded-md border bg-background p-2' value={mode} onChange={e => save({ permission_mode: e.target.value as keyof typeof modes })}>
            {Object.entries(modes).map(([key, [title]]) => <option key={key} value={key}>{title}</option>)}
          </select>
        </label>
        <p className='text-sm text-muted-foreground'>{modes[mode][1]} 工作区工具策略与沙箱限制优先。</p>
      </fieldset>
    </details>
    <details className='rounded-md border p-3'>
      <summary className='cursor-pointer text-sm font-medium'>团队与中间件</summary>
      <fieldset disabled={readOnly} className='mt-3 space-y-3'>
        <Check name='启用智能体团队' value={settings.team?.enabled ?? false} change={enabled => save({ team: { ...settings.team, enabled } })} />
        <NumberField name='团队成员上限' value={settings.team?.max_members ?? 3} min={1} max={10} change={max_members => save({ team: { ...settings.team, max_members } })} />
        <Check name='启用 ReMe 长期记忆' value={settings.reme?.enabled ?? false} change={enabled => save({ reme: { ...settings.reme, enabled } })} />
        <p className='text-sm text-muted-foreground'>记忆仅在当前账号和工作区内跨会话使用。启用后会从对话提取可复用信息。</p>
        <label className='grid gap-1 text-sm'>记忆检索方式
          <select className='rounded-md border bg-background p-2' value={settings.reme?.mode ?? 'both'} onChange={e => save({ reme: { ...settings.reme, mode: e.target.value as NonNullable<Settings['reme']>['mode'] } })}>
            <option value='both'>自动检索和按需检索</option><option value='static_control'>自动检索</option><option value='agent_control'>按需检索</option>
          </select>
        </label>
        <NumberField name='每次检索记忆条数' value={settings.reme?.top_k ?? 5} min={1} max={20} change={top_k => save({ reme: { ...settings.reme, top_k } })} />
        <Check name='启用回复预算' value={settings.reply_budget?.enabled ?? false} change={enabled => save({ reply_budget: { ...settings.reply_budget, enabled } })} />
        <div className='grid gap-3 sm:grid-cols-3'>
          <NumberField name='加权 token 预算' value={settings.reply_budget?.token_budget ?? 10000} min={1} max={1000000} change={token_budget => save({ reply_budget: { ...settings.reply_budget, token_budget } })} />
          <NumberField name='输入 token 权重' value={settings.reply_budget?.input_token_weight ?? 1} min={0.01} max={100} step={0.01} change={input_token_weight => save({ reply_budget: { ...settings.reply_budget, input_token_weight } })} />
          <NumberField name='输出 token 权重' value={settings.reply_budget?.output_token_weight ?? 1} min={0.01} max={100} step={0.01} change={output_token_weight => save({ reply_budget: { ...settings.reply_budget, output_token_weight } })} />
        </div>
        <p className='text-sm text-muted-foreground'>达到阈值后，智能体将在下一轮停止调用工具并收尾。最终 token 用量可能高于阈值。</p>
        <Check name='启用回复追踪' value={settings.tracing_enabled ?? false} change={tracing_enabled => save({ tracing_enabled })} />
      </fieldset>
    </details>
  </div>
}
