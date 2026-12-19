import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { ChannelCreate, ChannelPublic, RouteInput, RoutePublic } from './api/channels'
import type { AgentPublic } from './api/agents'

export const platformNames = { feishu: '飞书 Feishu', dingtalk: '钉钉 DingTalk', discord: 'Discord' }
const platforms = Object.keys(platformNames) as ChannelPublic['platform'][]
const fields = {
  feishu: [['app_id', 'App ID', true], ['app_secret', 'App Secret', true], ['verification_token', 'Verification Token', false], ['encrypt_key', 'Encrypt Key', false], ['bot_open_id', '机器人 Open ID（群聊提及检测）', false]],
  dingtalk: [['client_id', 'Client ID', true], ['client_secret', 'Client Secret', true], ['robot_code', 'Robot Code', true]],
  discord: [['bot_token', 'Bot Token', true], ['application_id', 'Application ID', true], ['public_key', 'Public Key', true]],
} as const

export const platformHints = {
  feishu: '订阅 im.message.receive_v1。设置 Verification Token 或 Encrypt Key。启用群聊提及时请填写机器人的 Open ID。',
  dingtalk: '使用企业应用机器人的 HTTP 消息接收模式。钉钉回调签名使用 Client Secret。',
  discord: '将回调地址配置为 Interactions Endpoint URL，并注册 /ask 命令，消息选项名为 message。',
}

const selectStyle = 'border-input bg-background focus-visible:ring-ring min-h-10 w-full rounded-md border px-3 text-sm focus-visible:ring-2'

export function FieldRow({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div className='grid gap-1.5'><Label htmlFor={id}>{label}</Label>{children(id)}</div>
}

export function SelectField({ label, value, onChange, children, disabled, required }: {
  label: string; value: string; onChange: (value: string) => void; children: ReactNode; disabled?: boolean; required?: boolean
}) {
  return <FieldRow label={label}>{(id) => <select id={id} value={value} onChange={(e) => onChange(e.target.value)}
    className={selectStyle} disabled={disabled} required={required}>{children}</select>}</FieldRow>
}

function AgentSelect({ value, onChange, agents, label }: {
  value: string; onChange: (value: string) => void; agents: AgentPublic[]; label: string
}) {
  return <SelectField label={label} value={value} onChange={onChange} required>
    <option value=''>请选择已设置模型的工作空间智能体</option>
    {value && !agents.some((agent) => agent.id === value) && <option value={value} disabled>智能体不可用</option>}
    {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
  </SelectField>
}

function StrategySelect({ value, onChange }: { value: string; onChange: (value: ChannelCreate['session_strategy']) => void }) {
  return <SelectField label='会话映射' value={value} onChange={(v) => onChange(v as ChannelCreate['session_strategy'])}>
    <option value='thread'>按话题（无话题时按聊天）</option>
    <option value='chat'>按聊天</option>
    <option value='sender'>按聊天和发送者</option>
  </SelectField>
}

export function WebhookAddress({ channel }: { channel?: ChannelPublic }) {
  const [notice, setNotice] = useState('')
  const url = channel ? new URL(channel.webhook_path, window.location.origin).href : ''
  return <div className='grid gap-2'>
    {url ? <FieldRow label='Webhook 回调地址'>{(id) => <div className='flex items-center gap-2'>
      <Input id={id} readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      <Button type='button' variant='outline' size='icon' aria-label='复制回调地址' onClick={async () => {
        try { await navigator.clipboard.writeText(url); setNotice('已复制回调地址') }
        catch { setNotice('请选中并手动复制回调地址') }
      }}><Copy aria-hidden='true' /></Button>
    </div>}</FieldRow> : <p className='text-muted-foreground text-sm'>保存渠道后会生成回调地址。</p>}
    <span className='sr-only' aria-live='polite'>{notice}</span>
  </div>
}

export function ChannelDialog({ row, agents, busy, error, onClose, onSave }: {
  row?: ChannelPublic; agents: AgentPublic[]; busy: boolean; error?: string; onClose: () => void; onSave: (data: ChannelCreate) => void
}) {
  const [platform, setPlatform] = useState<ChannelPublic['platform']>(row?.platform ?? 'feishu')
  const [credentials, setCredentials] = useState<Record<string, string>>({})
  const [name, setName] = useState(row?.name ?? '')
  const [agent, setAgent] = useState(row?.default_agent_id ?? '')
  const [strategy, setStrategy] = useState<ChannelCreate['session_strategy']>(row?.session_strategy ?? 'thread')
  const [mentions, setMentions] = useState(row?.mention_required ?? true)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSave({ name: name.trim(), platform, credentials, default_agent_id: agent, session_strategy: strategy, mention_required: mentions })
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
    <DialogContent className='max-h-[90dvh] overflow-auto sm:max-w-xl'>
      <DialogHeader><DialogTitle>{row ? '编辑渠道' : '新建渠道'}</DialogTitle>
        <DialogDescription>外部会话只处理文本，禁止执行工具和请求审批。</DialogDescription></DialogHeader>
      <form className='grid gap-4' onSubmit={submit}>
        <fieldset disabled={busy} className='grid gap-4'>
          <FieldRow label='渠道名称'>{(id) => <Input id={id} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</FieldRow>
          <SelectField label='渠道平台' value={platform} disabled={Boolean(row)} onChange={(value) => {
            setPlatform(value as ChannelPublic['platform']); setCredentials({})
          }}>{platforms.map((item) => <option key={item} value={item}>{platformNames[item]}</option>)}</SelectField>
          <p className='text-muted-foreground text-sm'>{platformHints[platform]}</p>
          <div className='grid gap-3 sm:grid-cols-2'>
            {fields[platform].map(([key, label, required]) => <FieldRow key={key} label={label}>{(id) => {
              const stored = row?.configured_fields.includes(key)
              return <Input id={id} type='password' autoComplete='new-password' spellCheck={false} maxLength={2048}
                placeholder={stored ? '已配置 · 留空保持原值' : undefined} required={required && !stored} value={credentials[key] ?? ''}
                onChange={(e) => setCredentials((prev) => ({ ...prev, [key]: e.target.value }))} />
            }}</FieldRow>)}
          </div>
          <AgentSelect label='默认智能体' value={agent} onChange={setAgent} agents={agents} />
          <StrategySelect value={strategy ?? 'thread'} onChange={setStrategy} />
          <label className='flex min-h-9 items-center gap-2 text-sm'><input type='checkbox' checked={mentions} onChange={(e) => setMentions(e.target.checked)} /> 群聊需要提及机器人</label>
          <WebhookAddress channel={row} />
        </fieldset>
        {error && <p className='text-destructive text-sm' role='alert'>{error}</p>}
        <DialogFooter><Button type='button' variant='outline' disabled={busy} onClick={onClose}>取消</Button>
          <Button type='submit' disabled={busy || !agents.length}>{busy ? '保存中…' : '保存渠道'}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

export function RouteForm({ row, agents, busy, error, onClose, onSave }: {
  row?: RoutePublic; agents: AgentPublic[]; busy: boolean; error?: string; onClose: () => void; onSave: (body: RouteInput) => void
}) {
  const [form, setForm] = useState<RouteInput>(row ? {
    agent_id: row.agent_id, external_chat_id: row.external_chat_id, external_sender_id: row.external_sender_id,
    external_guild_id: row.external_guild_id, keyword_prefix: row.keyword_prefix,
    session_strategy: row.session_strategy, priority: row.priority, enabled: row.enabled,
  } : { agent_id: '', session_strategy: 'thread', priority: 100, enabled: true })
  const criteria = [['external_chat_id', '聊天 ID'], ['external_sender_id', '发送者 ID'], ['external_guild_id', '服务器 ID'], ['keyword_prefix', '消息前缀']] as const
  return <form className='grid gap-3 rounded-lg border p-4' onSubmit={(event) => { event.preventDefault(); onSave(form) }}>
    <h3 className='font-medium'>{row ? '编辑路由' : '添加路由'}</h3>
    <fieldset className='grid gap-3' disabled={busy}>
      <div className='grid gap-3 sm:grid-cols-2'>
        {criteria.map(([key, label]) => <FieldRow label={label} key={key}>{(id) => <Input id={id} value={form[key] ?? ''} maxLength={200}
          onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value || null }))} />}</FieldRow>)}
      </div>
      <AgentSelect label='目标智能体' value={form.agent_id} onChange={(agent_id) => setForm((prev) => ({ ...prev, agent_id }))} agents={agents} />
      <StrategySelect value={form.session_strategy ?? 'thread'} onChange={(session_strategy) => setForm((prev) => ({ ...prev, session_strategy }))} />
      <FieldRow label='优先级'>{(id) => <Input id={id} type='number' min={0} max={10000} required value={form.priority ?? 100}
        onChange={(e) => setForm((prev) => ({ ...prev, priority: e.target.valueAsNumber }))} />}</FieldRow>
      <label className='flex items-center gap-2 text-sm'><input type='checkbox' checked={form.enabled ?? true}
        onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))} /> 启用规则</label>
    </fieldset>
    {error && <p className='text-destructive text-sm' role='alert'>{error}</p>}
    <div className='flex justify-end gap-2'><Button type='button' variant='outline' disabled={busy} onClick={onClose}>取消</Button>
      <Button disabled={busy || !agents.length || !criteria.some(([key]) => Boolean(form[key]?.trim()))} type='submit'>{busy ? '保存中…' : '保存规则'}</Button></div>
  </form>
}
