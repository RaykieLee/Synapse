import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { PackagePlus, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import type { HubCard, ManagedResourcePublic } from './api/generated'
import { type HubKind, workspaceHub } from './api/workspace'
import { ResourceMountBadges } from './resource-mount-badges'

export function Marketplace({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore(s => s.user)
  const tenantId = useAuthStore(s => s.tenantId)
  const client = useQueryClient()
  const [kind, setKind] = useState<HubKind>('skill')
  const [draft, setDraft] = useState('')
  const [search, setSearch] = useState('')
  const [cursor, setCursor] = useState<string>()
  const [selected, setSelected] = useState<HubCard | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [installed, setInstalled] = useState<ManagedResourcePublic | null>(null)
  const key = synapseQueryKey(user?.id, tenantId, workspaceId, 'agentscope', 'marketplace')
  const catalog = useQuery({ queryKey: [...key, kind, search, cursor], queryFn: () => workspaceHub.list(workspaceId, kind, search, cursor), retry: false })
  const detail = useQuery({ queryKey: [...key, 'detail', selected?.kind, selected?.id],
    queryFn: () => workspaceHub.detail(workspaceId, selected!.kind, selected!.id), enabled: Boolean(selected), retry: false })
  const installation = useMutation({
    mutationFn: (card: HubCard) => workspaceHub.install(workspaceId, card.kind, { card_id: card.id, version: card.version ?? null, values }),
    onSuccess: (item) => {
      setValues({})
      setInstalled(item)
      void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey.includes(workspaceId) && (queryKey.includes('marketplace') || queryKey.includes('resources')) })
    },
  })
  const canInstall = catalog.data?.can_install === true
  const card = detail.data

  function open(item: HubCard | null) {
    setSelected(item)
    setValues({})
    setInstalled(null)
    installation.reset()
  }

  return <section className='space-y-4' aria-label='Hub 市场'>
    <div>
      <h2 className='text-lg font-semibold'>Hub 市场</h2>
      <p className='text-sm text-muted-foreground'>预览内容并确认凭据需求。安装后，具备运行权限的工作区成员可在各自的会话中使用。</p>
    </div>
    <form className='flex flex-col gap-3 rounded-lg border bg-card p-3 sm:flex-row sm:items-end' onSubmit={e => { e.preventDefault(); setSearch(draft.trim()); setCursor(undefined) }}>
      <div className='space-y-1.5 sm:w-44'><Label htmlFor='marketplace-type'>资源类型</Label>
        <select id='marketplace-type' className='border-input h-9 w-full rounded-md border bg-background px-3 text-sm' value={kind}
          onChange={e => { setKind(e.target.value as HubKind); setCursor(undefined) }}>
          <option value='skill'>Skill 技能</option><option value='mcp'>MCP 服务器</option>
        </select>
      </div>
      <div className='min-w-40 flex-1 space-y-1.5'><Label htmlFor='marketplace-search'>搜索 Hub</Label>
        <Input id='marketplace-search' className='h-9' value={draft} maxLength={120} onChange={e => setDraft(e.target.value)} placeholder='按名称或用途查找' />
      </div>
      <Button type='submit' variant='secondary' className='h-9 shrink-0 gap-1.5'><Search aria-hidden='true' className='size-4' />搜索</Button>
    </form>
    {!canInstall && catalog.isSuccess && <p className='text-sm text-muted-foreground'>当前仅可浏览。安装需要工作区配置权限。</p>}
    <div aria-live='polite' className='space-y-3'>
      {catalog.isPending && <p className='text-sm text-muted-foreground'>正在载入 Hub 条目…</p>}
      {catalog.isError && <div role='alert' className='space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm'><p>Hub 暂时无法访问。搜索条件已保留。</p><Button variant='outline' size='sm' onClick={() => void catalog.refetch()}>重试</Button></div>}
      {catalog.isSuccess && !catalog.data.items.length && <p className='rounded-lg border border-dashed p-6 text-sm text-muted-foreground'>没有匹配的条目。</p>}
      <div className='grid gap-4 sm:grid-cols-2 lg:grid-cols-3'>
        {catalog.data?.items.map(item => <Card key={item.id} className='flex h-full flex-col justify-between'>
          <CardHeader className='pb-2'>
            <div className='flex items-start justify-between gap-2'>
              <CardTitle className='break-words text-base'>{item.name}</CardTitle>
              {item.installed && <Badge className='shrink-0'>已安装</Badge>}
            </div>
          </CardHeader>
          <CardContent className='flex flex-1 flex-col justify-between gap-3 pt-0 text-sm'>
            <div className='space-y-2.5'>
              <p className='line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground'>{item.summary}</p>
              <div className='flex flex-wrap gap-1.5'><Badge variant='outline' className='text-[11px] font-normal'>{item.author || item.hub_id}</Badge>
                {item.version && <Badge variant='outline' className='font-mono text-[11px] font-normal'>{item.version}</Badge>}
              </div>
            </div>
            <div className='border-t border-border/60 pt-3'>
              <Button variant='outline' size='sm' className='w-full sm:w-auto' onClick={() => open(item)} aria-label={'预览 ' + item.name}>预览详情</Button>
            </div>
          </CardContent>
        </Card>)}
      </div>
      {(cursor || catalog.data?.next_cursor) && <div className='flex gap-2'>
        {cursor && <Button variant='outline' onClick={() => setCursor(undefined)}>第一页</Button>}
        {catalog.data?.next_cursor && <Button variant='outline' onClick={() => setCursor(catalog.data?.next_cursor ?? undefined)}>下一页</Button>}
      </div>}
    </div>
    <Sheet open={Boolean(selected)} onOpenChange={next => { if (!next && !installation.isPending) open(null) }}>
      <SheetContent className='w-full overflow-y-auto sm:max-w-xl'>
        <SheetHeader><SheetTitle>{selected?.name ?? 'Hub 条目预览'}</SheetTitle>
          <SheetDescription>安装目标为当前工作区，资源对工作区成员共享。</SheetDescription></SheetHeader>
        <div className='space-y-4 px-4 pb-6'>
          {detail.isPending && <p role='status'>正在加载预览…</p>}
          {detail.isError && <p role='alert'>预览不可用。<Button variant='link' onClick={() => void detail.refetch()}>重试</Button></p>}
          {card && <>
            <p className='break-words text-sm text-muted-foreground'>{card.summary}</p>
            {card.version && <Badge variant='outline'>版本 {card.version}</Badge>}
            {card.preview && <pre className='max-h-64 overflow-auto rounded-md bg-muted p-3 whitespace-pre-wrap break-words text-sm'>{card.preview}</pre>}
            {card.transport === 'stdio' && <p className='text-sm'>stdio 需要沙箱及平台命令白名单。</p>}
            {installed && <div role='status' className='space-y-2'><p>已安装到当前工作区。</p><ResourceMountBadges item={installed} /></div>}
            {(installed || card.installed) ? <Button variant='outline' asChild><Link to={card.kind === 'skill' ? '/w/$workspaceId/skills' : '/w/$workspaceId/mcp'} params={{ workspaceId }}>查看工作区列表</Link></Button> :
              <form className='space-y-3' onSubmit={e => { e.preventDefault(); installation.mutate(card) }}>
                {card.fields?.map(field => <div className='space-y-1' key={field.name}>
                  <Label htmlFor={'hub-' + field.name}>{field.label}{field.required ? '（必填）' : ''}</Label>
                  <Input id={'hub-' + field.name} type={field.secret ? 'password' : 'text'} autoComplete='off' maxLength={2048}
                    value={values[field.name] ?? ''} required={field.required} disabled={!canInstall || installation.isPending}
                    onChange={e => setValues(current => ({ ...current, [field.name]: e.target.value }))} />
                </div>)}
                {installation.isError && <p role='alert' className='text-sm text-destructive'>
                  {installation.error instanceof ApiError && installation.error.status >= 500 ? 'Hub 或运行服务暂时不可用。请稍后重试。' : installation.error.message}</p>}
                <Button type='submit' disabled={!canInstall || installation.isPending} title={!canInstall ? '需要工作区配置权限' : undefined}>
                  <PackagePlus aria-hidden='true' className='size-4' />{installation.isPending ? '正在安装…' : '安装到当前工作区'}</Button>
              </form>}
          </>}
        </div>
      </SheetContent>
    </Sheet>
  </section>
}
