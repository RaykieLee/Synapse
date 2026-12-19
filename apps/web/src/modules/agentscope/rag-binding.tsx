import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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
  return <fieldset className='space-y-2 rounded-md border p-3 text-sm'><legend className='px-1 font-medium'>知识库绑定</legend>
    <div className='flex flex-wrap gap-3'>
      <label className='flex items-center gap-2'><input type='checkbox' checked={binding.automatic ?? true} onChange={(event) => change({ ...binding, automatic: event.target.checked })} />自动检索</label>
      <label className='flex items-center gap-2'><input type='checkbox' checked={binding.active ?? true} onChange={(event) => change({ ...binding, active: event.target.checked })} />主动检索工具</label>
    </div>
    <p aria-live='polite' className='text-xs text-muted-foreground'>已选 {ids.length} / 10 个。{shared && '共享智能体只可绑定工作区共享知识库。'}</p>
    {list.isPending && <p role='status'>正在读取知识库…</p>}
    {list.error && <p role='alert' className='text-destructive'>{formatApiErrorMessage(list.error, '无法读取知识库')}</p>}
    {list.data?.items.length === 0 && <p className='text-muted-foreground'>没有可选知识库。</p>}
    <div className='max-h-36 space-y-2 overflow-y-auto'>
      {list.data?.items.map((option) => {
        const checked = ids.includes(option.id)
        const ready = option.stats?.ready ?? 0
        return <label key={option.id} className='flex items-center gap-2 break-all'><input type='checkbox' checked={checked} disabled={!checked && (ready === 0 || ids.length >= 10)}
          onChange={(e) => change({ ...binding, knowledge_base_ids: e.target.checked ? [...ids, option.id] : ids.filter((id) => id !== option.id) })} />
          {option.name} · {option.scope === 'workspace' ? '工作区共享' : '私有'} · 就绪 {ready}</label>
      })}
    </div>
    <div className='flex flex-wrap gap-2'>
      {ids.length > 0 && <Button type='button' size='sm' variant='ghost' onClick={() => change({ ...binding, knowledge_base_ids: [] })}>清空选择</Button>}
      {list.data && list.data.total > list.data.page_size && <>
        <Button type='button' size='sm' variant='outline' disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</Button>
        <Button type='button' size='sm' variant='outline' disabled={page * list.data.page_size >= list.data.total} onClick={() => setPage(page + 1)}>下一页</Button>
      </>}
    </div>
  </fieldset>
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
