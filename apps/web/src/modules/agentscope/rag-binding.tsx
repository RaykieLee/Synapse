import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { nativeKnowledge } from './api/native-knowledge'
import { formatApiErrorMessage } from './api/request-meta'
import type { RagBinding } from './api/generated'
import { useKnowledgeKey } from './native-knowledge-page'

export const defaultRagBinding: RagBinding = { knowledge_base_ids: [], automatic: true, active: true }

export function RagBindingFields({ workspaceId, binding, change, shared = false }: {
  workspaceId: string; binding: RagBinding; change: (binding: RagBinding) => void; shared?: boolean
}) {
  const key = useKnowledgeKey(workspaceId)
  const [page, setPage] = useState(1)
  const list = useQuery({ queryKey: [...key, 'binding-options', shared, page], queryFn: () => nativeKnowledge.list(workspaceId, shared ? 'workspace' : undefined, page) })
  const ids = binding.knowledge_base_ids ?? []
  return <div className='space-y-3 text-sm'>
    <div className='flex flex-wrap gap-4'>
      <div className='flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-1.5'>
        <Switch id='rag-auto' checked={binding.automatic ?? true} onCheckedChange={(automatic) => change({ ...binding, automatic })} />
        <Label htmlFor='rag-auto' className='cursor-pointer text-xs font-medium'>自动检索</Label>
      </div>
      <div className='flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-1.5'>
        <Switch id='rag-active' checked={binding.active ?? true} onCheckedChange={(active) => change({ ...binding, active })} />
        <Label htmlFor='rag-active' className='cursor-pointer text-xs font-medium'>主动检索工具</Label>
      </div>
    </div>
    <p aria-live='polite' className='text-xs text-muted-foreground tabular-nums'>已选 {ids.length} / 10 个。{shared && '共享智能体只可绑定工作区共享知识库。'}</p>
    {list.isPending && <p role='status' className='text-xs text-muted-foreground'>正在读取知识库…</p>}
    {list.error && <p role='alert' className='text-xs text-destructive'>{formatApiErrorMessage(list.error, '无法读取知识库')}</p>}
    {list.data?.items.length === 0 && <p className='rounded-md border border-dashed p-3 text-xs text-muted-foreground'>没有可选知识库。</p>}
    <div className='max-h-44 space-y-1.5 overflow-y-auto'>
      {list.data?.items.map((option) => {
        const checked = ids.includes(option.id)
        const ready = option.stats?.ready ?? 0
        const disabled = !checked && (ready === 0 || ids.length >= 10)
        const optId = `rag-kb-${option.id}`
        return <label key={option.id} htmlFor={optId} className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs transition-colors ${checked ? 'border-primary/50 bg-primary/[0.04]' : 'hover:bg-muted/30'} ${disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'}`}>
          <span className='flex min-w-0 items-center gap-2'>
            <Checkbox id={optId} checked={checked} disabled={disabled} onCheckedChange={(next) => change({ ...binding, knowledge_base_ids: next === true ? [...ids, option.id] : ids.filter((id) => id !== option.id) })} />
            <span className='truncate font-medium'>{option.name}</span>
          </span>
          <span className='flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums'>
            {option.rerank_model && (
              <span
                title={`重排模型：${option.rerank_model}`}
                className='rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300'
              >
                Rerank
              </span>
            )}
            <span>
              {option.scope === 'workspace' ? '共享' : '私有'} · 就绪 {ready}
            </span>
          </span>
        </label>
      })}
    </div>
    <div className='flex flex-wrap gap-2'>
      {ids.length > 0 && <Button type='button' size='sm' variant='ghost' className='h-8 text-xs' onClick={() => change({ ...binding, knowledge_base_ids: [] })}>清空选择</Button>}
      {list.data && list.data.total > list.data.page_size && <>
        <Button type='button' size='sm' variant='outline' className='h-8 text-xs' disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button>
        <Button type='button' size='sm' variant='outline' className='h-8 text-xs' disabled={page * list.data.page_size >= list.data.total} onClick={() => setPage(page + 1)}>下一页</Button>
      </>}
    </div>
  </div>
}

export function ChatRagSettings({ workspaceId, sessionId, defaultBinding, disabled }: {
  workspaceId: string; sessionId: string; defaultBinding?: RagBinding | null; disabled: boolean
}) {
  const key = [...useKnowledgeKey(workspaceId), 'session', sessionId]
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<RagBinding>()
  const query = useQuery({ queryKey: key, queryFn: () => nativeKnowledge.override(workspaceId, sessionId) })
  const mutation = useMutation({ mutationFn: (value: RagBinding | null) => nativeKnowledge.saveOverride(workspaceId, sessionId, value),
    onSuccess: (value) => { client.setQueryData(key, value); setOpen(false) } })
  const currentBinding = query.data ?? defaultBinding ?? defaultRagBinding
  return <><Button type='button' size='sm' variant='outline' disabled={disabled || query.isPending} onClick={() => {
    mutation.reset(); setDraft(currentBinding); setOpen(true)
  }}>会话知识库 · {currentBinding.knowledge_base_ids?.length ?? 0}</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className='max-h-[90dvh] overflow-y-auto'>
      <DialogHeader><DialogTitle>会话知识库</DialogTitle><DialogDescription>覆盖仅用于当前私有会话，下一轮回复生效。可恢复智能体的设置。</DialogDescription></DialogHeader>
      {draft && <RagBindingFields workspaceId={workspaceId} binding={draft} change={setDraft} />}
      {(query.error || mutation.error) && <p role='alert' className='text-sm text-destructive'>{formatApiErrorMessage(query.error || mutation.error, '无法读取或保存会话配置')}</p>}
      <DialogFooter><Button type='button' variant='outline' disabled={mutation.isPending} onClick={() => mutation.mutate(null)}>恢复智能体设置</Button>
        <Button type='button' disabled={!draft || mutation.isPending} onClick={() => { if (draft) mutation.mutate(draft) }}>保存会话设置</Button></DialogFooter>
    </DialogContent></Dialog>
  </>
}
