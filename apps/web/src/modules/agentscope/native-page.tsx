import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiRequest } from '@/lib/api-client'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

type Mode = 'agents' | 'credentials' | 'chat' | 'unsupported'
type RecordView = { id: string; name?: string; data?: { name?: string; system_prompt?: string }; system_prompt?: string }
type SessionView = { session: { id: string; config: { name?: string } }; status: string }
type Message = { id: string; role: string; content: { type: string; text?: string }[] }

export function NativeAgentPage({ workspaceId, mode }: { workspaceId: string; mode: Mode }) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const workspace = useActiveWorkspace()
  const queryClient = useQueryClient()
  const scope = ['native-agent', tenantId, workspaceId, user?.id]
  const permitted = (permission: string) => hasPermission(permissions, permission, Boolean(user?.is_superuser))
  const read = permitted('agent:read')
  const writable = workspace?.status === 'active' && workspace.my_role !== 'viewer'
  const configure = writable && permitted('agent:configure')
  const execute = writable && permitted('agent:execute')
  const [name, setName] = useState('')
  const [prompt, setPrompt] = useState('You are a helpful assistant.')
  const [key, setKey] = useState('')
  const [agentId, setAgentId] = useState('')
  const [credentialId, setCredentialId] = useState('')
  const [model, setModel] = useState('')
  const [sessionId, setSessionId] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const request = <T,>(path: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET', body?: unknown, query?: Record<string, string>) =>
    apiRequest<T>(`/ai/native/${path}`, { workspaceId, method, body, query })
  const agents = useQuery({
    queryKey: [...scope, 'agents'],
    queryFn: () => request<{ agents: RecordView[] }>('agent/'),
    enabled: read && (mode === 'agents' || mode === 'chat'),
    retry: false,
  })
  const credentials = useQuery({
    queryKey: [...scope, 'credentials'],
    queryFn: () => request<{ credentials: RecordView[] }>('credential/'),
    enabled: read && (mode === 'credentials' || mode === 'chat'),
    retry: false,
  })
  const sessions = useQuery({
    queryKey: [...scope, 'sessions', agentId],
    queryFn: () => request<{ sessions: SessionView[] }>('sessions/', 'GET', undefined, { agent_id: agentId }),
    enabled: read && mode === 'chat' && Boolean(agentId),
    refetchInterval: 3000,
    retry: false,
  })
  const messages = useQuery({
    queryKey: [...scope, 'messages', agentId, sessionId],
    queryFn: () => request<{ messages: Message[]; has_more: boolean }>(`sessions/${sessionId}/messages`, 'GET', undefined, { agent_id: agentId }),
    enabled: read && mode === 'chat' && Boolean(agentId && sessionId),
    refetchInterval: 1500,
    retry: false,
  })
  useEffect(() => {
    setSessionId('')
  }, [agentId])
  const mutation = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => action(),
    onSuccess: () => { setError(''); void queryClient.invalidateQueries({ queryKey: scope }) },
    onError: (err) => setError(err instanceof Error ? err.message : '请求失败'),
  })
  const busy = mutation.isPending
  const run = (action: () => Promise<unknown>) => mutation.mutate(action)
  const selectClass = 'w-full rounded-md border bg-background p-2 text-sm'
  const queryError = agents.error || credentials.error || sessions.error || messages.error
  if (!read) return <p className='p-6'>没有智能体访问权限。</p>
  if (mode === 'unsupported') return <section className='p-6'><h1 className='text-xl font-semibold'>原生 AgentScope 服务</h1><p className='mt-3 text-muted-foreground'>此功能尚未通过新版租户隔离与权限验收，暂不开放。旧数据未删除。</p></section>
  return (
    <section className='mx-auto max-w-5xl space-y-5 p-6'>
      <h1 className='text-2xl font-semibold'>{mode === 'agents' ? '智能体' : mode === 'credentials' ? '模型凭据' : '智能对话'}</h1>
      <p className='text-sm text-muted-foreground'>AgentScope 原生服务 · 当前工作空间内的个人资源</p>
      {(error || queryError) && <p role='alert' className='text-sm text-destructive'>{error || queryError?.message}</p>}
      {mode === 'agents' && <>
        <div className='space-y-3 rounded-lg border p-4'>
          <Input aria-label='智能体名称' placeholder='智能体名称' value={name} onChange={(e) => setName(e.target.value)} />
          <Textarea aria-label='系统提示词' value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <Button disabled={!configure || busy || !name.trim()} onClick={() => run(async () => { await request('agent/', 'POST', { name, system_prompt: prompt }); setName('') })}>创建智能体</Button>
        </div>
        {agents.data?.agents.map((a) => <div key={a.id} className='flex items-center justify-between rounded-lg border p-4'><span>{a.data?.name || a.name || a.id}</span><Button variant='outline' disabled={!configure || busy} onClick={() => { if (window.confirm('删除该智能体？')) run(() => request(`agent/${a.id}`, 'DELETE')) }}>删除</Button></div>)}
      </>}
      {mode === 'credentials' && <>
        <div className='space-y-3 rounded-lg border p-4'>
          <Input aria-label='模型网关 API Key' type='password' autoComplete='off' placeholder='Synapse 模型网关 API Key' value={key} onChange={(e) => setKey(e.target.value)} />
          <Button disabled={!configure || busy || !key.trim()} onClick={() => run(async () => { await request('credential/', 'POST', { data: { type: 'openai_credential', api_key: key } }); setKey('') })}>保存凭据</Button>
        </div>
        {credentials.data?.credentials.map((c) => <div key={c.id} className='flex items-center justify-between rounded-lg border p-4'><span>{c.name || c.id}</span><Button variant='outline' disabled={!configure || busy} onClick={() => { if (window.confirm('删除该凭据？')) run(() => request(`credential/${c.id}`, 'DELETE')) }}>删除</Button></div>)}
      </>}
      {mode === 'chat' && <>
        <div className='grid gap-3 rounded-lg border p-4'>
          <select className={selectClass} aria-label='智能体' value={agentId} onChange={(e) => setAgentId(e.target.value)}><option value=''>选择智能体</option>{agents.data?.agents.map((a) => <option key={a.id} value={a.id}>{a.data?.name || a.name || a.id}</option>)}</select>
          <select className={selectClass} aria-label='凭据' value={credentialId} onChange={(e) => setCredentialId(e.target.value)}><option value=''>选择模型网关凭据</option>{credentials.data?.credentials.map((c) => <option key={c.id} value={c.id}>{c.name || c.id}</option>)}</select>
          <Input aria-label='模型' placeholder='模型网关中的模型名称' value={model} onChange={(e) => setModel(e.target.value)} />
          <Button disabled={!execute || busy || !agentId || !credentialId || !model.trim()} onClick={() => run(async () => {
            const result = await request<{ session_id: string }>('sessions/', 'POST', { agent_id: agentId, chat_model_config: { type: 'openai_credential', model_class: 'openai_chat', credential_id: credentialId, model, parameters: {} } })
            setSessionId(result.session_id)
          })}>创建会话</Button>
          <select className={selectClass} aria-label='会话' value={sessionId} onChange={(e) => setSessionId(e.target.value)}><option value=''>选择会话</option>{sessions.data?.sessions.map((s) => <option key={s.session.id} value={s.session.id}>{s.session.config.name || s.session.id} · {s.status}</option>)}</select>
        </div>
        <div className='min-h-48 space-y-3 rounded-lg border p-4'>
          {messages.data?.has_more && <p className='text-sm text-muted-foreground'>当前仅展示最近一页消息。</p>}
          {messages.data?.messages.map((m) => <article key={m.id} className='rounded-md bg-muted p-3'><p className='mb-1 text-xs font-medium'>{m.role}</p><p className='whitespace-pre-wrap break-words'>{m.content?.filter((c) => c.type === 'text').map((c) => c.text).join('\n')}</p></article>)}
        </div>
        <Textarea aria-label='消息' placeholder='输入消息' value={message} onChange={(e) => setMessage(e.target.value)} />
        <div className='flex gap-2'>
          <Button disabled={!execute || busy || !sessionId || !message.trim()} onClick={() => run(async () => { await request('chat/', 'POST', { agent_id: agentId, session_id: sessionId, input: { name: 'user', role: 'user', content: [{ type: 'text', text: message }] } }); setMessage('') })}>发送</Button>
          <Button variant='outline' disabled={!execute || busy || !sessionId} onClick={() => run(() => request(`sessions/${sessionId}/interrupt`, 'POST', undefined, { agent_id: agentId }))}>停止</Button>
        </div>
        <p className='text-xs text-muted-foreground'>第一版通过原生消息 API 轮询展示回复；工具审批与增量 SSE 渲染尚未接入。</p>
      </>}
    </section>
  )
}
