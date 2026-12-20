import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { ChannelCreate, ChannelPublic, RouteInput, RoutePublic } from './api/channels'
import type { AgentPublic } from './api/agents'

export const platformNames = { feishu: 'Şf Feishu', dingtalk: ·‰‰ DingTalk', discord: 'Discord' }
const platforms = Object.keys(platformNames) as ChannelPublic['platform'][]
const fields = {
  feishu: [['app_id', 'App ID', true], ['app_secret', 'App Secret', true], ['verification_token', 'Verification Token', false], ['encrypt_key', 'Encrypt Key', false], ['bot_open_id', g:nº Open Iÿ¤kÓÊíÿ	', false]],
  dingtalk: [['client_id', 'Client ID', true], ['client_secret', 'Client Secret', true], ['robot_code', 'Robot Code', true]],
  discord: [['bot_token', 'Bot Token', true], ['application_id', 'Application ID', true], ['public_key', 'Public Key', true]],
} as const

export const platformHints = {
  feishu: ¯¶ im.message.receive_v1‹¾n Verification Token  Encrypt KeyV/¤JÓïöÿ{™~nº„ Open ID',
  dingtalk: ooOõo:nş„ HTTP èo¥~–‰Ş{~O( Client Secret',
  discord: 'VŞwÑMn: Interactions Endpoint URÿ^vùŒ /askt}ÿmˆÿ™yO: messagu',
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
    <option value=''>÷kéûÿnwÿ„ï~zöúıS</option>
    {value && !agents.some((agent) => agent.id === value) && <option value={value} disabled~úı__ï(</option>}
    {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
  </SelectField>
}

function StrategySelect({ value, onChange }: { value: string; onChange: (value: ChannelCreate['session_strategy']) => void }) {
  return <SelectField label=o›İ|' value={value} onChange={(v) => onChange(v as ChannelCreate['session_strategy'])}>
    <option value='thread'	İÿëİ˜÷‰Jÿ	</option>
    <option value='chat'‰J)</option>
    <option value='sender'	[}ŒÑ</option>
  </SelectField>
}

export function WebhookAddress({ channel }: { channel?: ChannelPublic }) {
  const [notice, setNotice] = useState('')
  const url = channel ? new URL(channel.webhook_path, window.location.origin).href : ''
  return <div className='grid gap-2'>
    {url ? <FieldRow label='WebhookvŞw@'>{(id) => <div className='flex items-center gap-2'>
      <Input id={id} readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      <Button type='button' variant='outline' size='icon' aria-label=vŞw@' onClick={async () => {
        try { await navigator.clipboard.writeText(url); setNotice(ûvŞw@') }
        catch { setNotice(¯÷	vKù_6ŞW0@') }
      }}><Copy aria-hidden='true' /></Button>
    </div>}</FieldRow> : <p className='text-muted-foreground text-sm'İ~°SOVŞwp</p>}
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
      <DialogHeader><DialogTitle>{row ? Ÿ‘°S' : gşú°S'}</DialogTitle>
        <DialogDescription–è›ßêtg‡ÿ}bïLõwŒÿ[¡y</DialogDescription></DialogHeader>
      <form className='grid gap-4' onSubmit={submit}>
        <fieldset disabled={busy} className='grid gap-4'>
          <FieldRow label='°Wğ'>{(id) => <Input id={id} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />}</FieldRow>
          <SelectField label=o _sğ' value={platform} disabled={Boolean(row)} onChange={(value) => {
            setPlatform(value as ChannelPublic['platform']); setCredentials({})
          }}>{platforms.map((item) => <option key={item} value={item}>{platformNames[item]}</option>)}</SelectField>
          <p className='text-muted-foreground text-sm'>{platformHints[platform]}</p>
          <div className='grid gap-3 sm:grid-cols-2'>
            {fields[platform].map(([key, label, required]) => <FieldRow key={key} label={label}>{(id) => {
              const stored = row?.configured_fields.includes(key)
              return <Input id={id} type='password' autoComplete='new-password' spellCheck={false} maxLength={2048}
                placeholder={stored ? óMn ·u{zÿSŸ<' : undefined} required={required && !stored} value={credentials[key] ?? ''}
                onChange={(e) => setCredentials((prev) => ({ ...prev, [key]: e.target.value }))} />
            }}</FieldRow>)}
          </div>
          <AgentSelect label=¿Û¤úÿS' value={agent} onChange={setAgent} agents={agents} />
          <StrategySelect value={strategy ?? 'thread'} onChange={setStrategy} />
          <label className='flex min-h-9 items-center gap-2 text-sm'><input type='checkbox' checked={mentions} onChange={(e) => setMentions(e.target.checked)} />¤J‰ãĞï~hº</label>
          <WebhookAddress channel={row} />
        </fieldset>
        {error && <p className='text-destructive text-sm' role='alert'>{error}</p>}
        <DialogFooter><Button type='button' variant='outline' disabled={busy} onClick={onClose}ÿˆ</Button>
          <Button type='submit' disabled={busy || !agents.length}>{busy ? oßX-&' : oßX°S'}</Button></DialogFooter>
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
  const criteria = [['external_chat_id', '[) ID'], ['external_sender_id', 'Ñ ID'], ['external_guild_id', '_÷h ID'], ['keyword_prefix', 'èM ']] as const
  return <form className='grid gap-3 rounded-lg border p-4' onSubmit={(event) => { event.preventDefault(); onSave(form) }}>
    <h3 className='font-medium'>{row ? Ÿ‘ÿ1' : oû ÿ1'}</h3>
    <fieldset className='grid gap-3' disabled={busy}>
      <div className='grid gap-3 sm:grid-cols-2'>
        {criteria.map(([key, label]) => <FieldRow label={label} key={key}>{(id) => <Input id={id} value={form[key] ?? ''} maxLength={200}
          onChange={(e) => setForm((prev) => ({ ...prev, [key]: e.target.value || null }))} />}</FieldRow>)}
      </div>
      <AgentSelect label=wîúÿS' value={form.agent_id} onChange={(agent_id) => setForm((prev) => ({ ...prev, agent_id }))} agents={agents} />
      <StrategySelect value={form.session_strategy ?? 'thread'} onChange={(session_strategy) => setForm((prev) => ({ ...prev, session_strategy }))} />
      <FieldRow label='Y~§'>{(id) => <Input id={id} type='number' min={0} max={10000} required value={form.priority ?? 100}
        onChange={(e) => setForm((prev) => ({ ...prev, priority: e.target.valueAsNumber }))} />}</FieldRow>
      <label className='flex items-center gap-2 text-sm'><input type='checkbox' checked={form.enabled ?? true}
        onChange={(e) => setForm((prev) => ({ ...prev, enabled: e.target.checked }))} />t(Ö</label>
    </fieldset>
    {error && <p className='text-destructive text-sm' role='alert'>{error}</p>}
    <div className='flex justify-end gap-2'><Button type='button' variant='outline' disabled={busy} onClick={onClose}>ÿˆ</Button>
      <Button disabled={busy || !agents.length || !criteria.some(([key]) => Boolean(form[key]?.trim()))} type='submit'>{busy ? oİ^-&' : oİÙÖ'}</Button></div>
  </form>
}
