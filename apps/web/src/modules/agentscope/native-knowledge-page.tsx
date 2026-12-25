import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AlertCircle, BookOpen, CheckCircle2, Clock3, Eye, Loader2, Pencil, RefreshCw, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ListIconAction, ListRowActionMenu, ListRowActions } from '@/components/list-row-actions'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { synapseQueryKey } from '@/lib/query-keys'
import emptyKnowledge from '@/assets/empty/empty-knowledge.webp'
import { listCredentials, listGatewayModels } from './api/credentials'
import {
  buildKnowledgePayload,
  formatPlatformFileSize,
  hasKnowledgeRerankConfig,
  nativeKnowledge,
  resolveEffectiveUseRerank,
} from './api/native-knowledge'
import { formatApiErrorMessage } from './api/request-meta'
import type {
  NativeBaseCreate,
  NativeBasePublic,
  NativeDocumentPublic,
} from './api/generated'
import { computeAgentScopePermissions } from './permissions'
import { MissingReadPermissionCard } from './shared-badges'

const picker = 'min-h-10 rounded-md border bg-background px-2 text-sm'
const indexing = (status: string) => status === 'pending' || status === 'indexing'

export function useKnowledgeKey(workspaceId: string) {
  const actor = useAuthStore((state) => state.user?.id)
  const tenant = useAuthStore((state) => state.tenantId)
  return synapseQueryKey(actor, tenant, workspaceId, 'agentscope', 'native-knowledge-bases')
}

function Failure({ error }: { error: unknown }) {
  return error ? <p role='alert' className='text-sm text-destructive'>{formatApiErrorMessage(error, '操作失败，请稍后重试。')}</p> : null
}

function Pages({ page, total, size, change }: { page: number; total: number; size: number; change: (page: number) => void }) {
  const last = Math.max(1, Math.ceil(total / size))
  return <div className='flex flex-wrap items-center gap-2 text-sm'>
    <Button type='button' size='sm' variant='outline' disabled={page <= 1} onClick={() => change(page - 1)}>上一页</Button>
    <span>第 {page} / {last} 页 · 共 {total} 项</span>
    <Button type='button' size='sm' variant='outline' disabled={page >= last} onClick={() => change(page + 1)}>下一页</Button>
  </div>
}

function Sharing({ base }: { base: NativeBasePublic }) {
  return <Badge variant='secondary'>{base.scope === 'personal' ? '私有' : base.can_edit ? '工作区共享' : '工作区共享（只读）'}</Badge>
}

function KnowledgeForm({ workspaceId, target, close, saved }: {
  workspaceId: string; target?: NativeBasePublic; close: () => void; saved: (result: NativeBasePublic) => void
}) {
  const key = useKnowledgeKey(workspaceId)
  const [name, setName] = useState(target?.name ?? '')
  const [description, setDescription] = useState(target?.description ?? '')
  const [shared, setShared] = useState(target?.scope === 'workspace')
  const [credential, setCredential] = useState('')
  const [model, setModel] = useState('')
  const [size, setSize] = useState(512)
  const [overlap, setOverlap] = useState(50)
  const [rerankEnabled, setRerankEnabled] = useState(() =>
    target ? hasKnowledgeRerankConfig(target) : false,
  )
  const [rerankCredential, setRerankCredential] = useState(target?.rerank_credential_id ?? '')
  const [rerankModel, setRerankModel] = useState(target?.rerank_model ?? '')
  const credentials = useQuery({ queryKey: [...key, 'credentials'], queryFn: () => listCredentials({ workspaceId }) })
  const models = useQuery({ queryKey: [...key, 'models', credential], queryFn: () => listGatewayModels({ workspaceId, credentialId: credential }), enabled: Boolean(credential && !target) })
  const rerankModels = useQuery({
    queryKey: [...key, 'models', rerankCredential],
    queryFn: () => listGatewayModels({ workspaceId, credentialId: rerankCredential }),
    enabled: Boolean(rerankEnabled && rerankCredential),
  })
  const visibleCredentials =
    credentials.data?.items.filter((entry) => !shared || entry.scope === 'workspace') ?? []
  const mutation = useMutation({ mutationFn: () => {
    const common = buildKnowledgePayload({
      name,
      description,
      shared,
      rerankEnabled,
      rerankCredentialId: rerankCredential,
      rerankModel,
    })
    if (target) {
      return nativeKnowledge.update(workspaceId, target.id, common)
    }
    const payload: NativeBaseCreate = {
      name: common.name ?? name,
      description: common.description ?? description,
      scope: common.scope ?? 'personal',
      embedding_credential_id: credential,
      embedding_model: model,
      rerank_credential_id: common.rerank_credential_id,
      rerank_model: common.rerank_model,
      chunk_size: size,
      chunk_overlap: overlap,
    }
    return nativeKnowledge.create(workspaceId, payload)
  }, onSuccess: saved })
  const rerankValid = !rerankEnabled || (Boolean(rerankCredential) && Boolean(rerankModel.trim()))
  const embeddingValid = Boolean(target) || (Boolean(models.data?.models.some(({ id }) => id === model)) && overlap < size)
  const valid = Boolean(name.trim()) && embeddingValid && rerankValid
  return <Dialog open onOpenChange={(open) => { if (!open && !mutation.isPending) close() }}>
    <DialogContent className='max-h-[90dvh] overflow-y-auto'>
      <DialogHeader><DialogTitle>{target ? '编辑知识库' : '新建知识库'}</DialogTitle>
        <DialogDescription>通过 Model Gateway 向量化，文档在后台索引。</DialogDescription></DialogHeader>
      <form className='space-y-4' onSubmit={(event) => { event.preventDefault(); if (valid) mutation.mutate() }}>
        <label className='grid gap-1 text-sm'>知识库名称<Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required /></label>
        <label className='grid gap-1 text-sm'>说明<Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} /></label>
        <label className='flex items-start gap-2 text-sm'><input className='mt-1' type='checkbox' checked={shared} onChange={(e) => {
          const nextShared = e.target.checked
          setShared(nextShared)
          if (nextShared && credentials.data?.items.find((entry) => entry.id === credential)?.scope !== 'workspace') { setCredential(''); setModel('') }
          if (nextShared && rerankCredential && credentials.data?.items.find((entry) => entry.id === rerankCredential)?.scope !== 'workspace') { setRerankCredential(''); setRerankModel('') }
        }} /><span>工作区共享<span className='block text-muted-foreground'>仅对当前工作区成员只读可见。其他工作区与租户无法访问。</span></span></label>
        {target ? <p className='text-sm text-muted-foreground'>Embedding 模型 {target.embedding_model} · {target.embedding_dimensions} 维。创建后的 Embedding 模型与切片设置固定。</p> : <>
          <label className='grid gap-1 text-sm'>网关凭据<select className={picker} value={credential} onChange={(e) => { setCredential(e.target.value); setModel('') }} required>
            <option value=''>选择网关凭据</option>{visibleCredentials.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select></label>
          <label className='grid gap-1 text-sm'>Embedding 模型<select className={picker} value={model} disabled={!credential || models.isFetching} required onChange={(e) => setModel(e.target.value)}>
            <option value=''>{models.isFetching ? '正在读取模型…' : '选择模型或路由组'}</option>
            {models.data?.models.map((entry) => <option key={entry.id} value={entry.id}>{entry.name || entry.id}</option>)}
          </select></label>
          <p aria-live='polite' className='text-xs text-muted-foreground'>保存时会测试实际的 Embedding 能力。如无可用模型，请在<Link className='underline' to='/w/$workspaceId/credential' params={{ workspaceId }}>模型凭据页</Link>检查网关配置。</p>
          <Failure error={credentials.error || models.error} />
          <div className='grid grid-cols-2 gap-3'>
            <label className='grid gap-1 text-sm'>切片大小<Input type='number' min={32} max={2048} value={size} required onChange={(e) => setSize(e.target.valueAsNumber || 0)} /></label>
            <label className='grid gap-1 text-sm'>切片重叠<Input type='number' min={0} max={1024} value={overlap} required onChange={(e) => setOverlap(e.target.valueAsNumber || 0)} /></label>
          </div>{overlap >= size && <p role='alert' className='text-sm text-destructive'>重叠必须小于切片大小。</p>}
        </>}
        <div className='space-y-3 rounded-lg border bg-muted/20 p-3'>
          <label className='flex items-start gap-2 text-sm'>
            <input
              className='mt-1'
              type='checkbox'
              checked={rerankEnabled}
              onChange={(e) => {
                const next = e.target.checked
                setRerankEnabled(next)
                if (!next) {
                  setRerankCredential('')
                  setRerankModel('')
                }
              }}
            />
            <span>
              启用重排（Rerank，可选）
              <span className='block text-xs text-muted-foreground'>
                向量召回后通过 Rerank 模型精排候选切片，可随时开启、更换或关闭。
              </span>
            </span>
          </label>
          {rerankEnabled && (
            <>
              <label className='grid gap-1 text-sm'>
                Rerank 网关凭据
                <select
                  className={picker}
                  value={rerankCredential}
                  onChange={(e) => {
                    setRerankCredential(e.target.value)
                    setRerankModel('')
                  }}
                  required
                >
                  <option value=''>选择网关凭据</option>
                  {visibleCredentials.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className='grid gap-1 text-sm'>
                Rerank 模型
                <select
                  className={picker}
                  value={rerankModel}
                  disabled={!rerankCredential || rerankModels.isFetching}
                  required
                  onChange={(e) => setRerankModel(e.target.value)}
                >
                  <option value=''>
                    {rerankModels.isFetching ? '正在读取模型…' : '选择重排模型或路由组'}
                  </option>
                  {rerankModel &&
                    (!rerankModels.isSuccess ||
                      !rerankModels.data.models.some(({ id }) => id === rerankModel)) && (
                      <option value={rerankModel}>{rerankModel}（当前已配置）</option>
                    )}
                  {rerankModels.data?.models.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name || entry.id}
                    </option>
                  ))}
                </select>
              </label>
              <p className='text-xs text-muted-foreground'>
                {shared
                  ? '工作区共享知识库的 Rerank 凭据同样须为工作区共享凭据。'
                  : '检索测试与智能体对话召回均会自动使用此重排模型。'}
              </p>
              <Failure error={(target ? credentials.error : null) || rerankModels.error} />
            </>
          )}
        </div>
        <Failure error={mutation.error} />
        <DialogFooter><Button type='button' variant='outline' disabled={mutation.isPending} onClick={close}>取消</Button>
          <Button type='submit' disabled={!valid || mutation.isPending}>{mutation.isPending ? '正在校验并保存…' : '保存知识库'}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function ConfirmDelete({ kind, name, close, confirm, pending, error }: {
  kind: string; name: string; close: () => void; confirm: () => void; pending: boolean; error: unknown
}) {
  return <Dialog open onOpenChange={(open) => { if (!open && !pending) close() }}><DialogContent>
    <DialogHeader><DialogTitle>删除{kind}</DialogTitle><DialogDescription>{name} 及其 Qdrant 向量索引将被同步清理，无法恢复。</DialogDescription></DialogHeader>
    <Failure error={error} /><DialogFooter><Button variant='outline' onClick={close} disabled={pending}>取消</Button>
      <Button variant='destructive' onClick={confirm} disabled={pending}>确认删除{kind}</Button></DialogFooter>
  </DialogContent></Dialog>
}

function ChunkSheet({ workspaceId, baseId, document, close }: { workspaceId: string; baseId: string; document: NativeDocumentPublic; close: () => void }) {
  const key = useKnowledgeKey(workspaceId)
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState('')
  const [copied, setCopied] = useState('')
  const query = useQuery({ queryKey: [...key, baseId, document.id, 'chunks', page], queryFn: () => nativeKnowledge.chunks(workspaceId, baseId, document.id, page) })
  return <Sheet open onOpenChange={(open) => { if (!open) close() }}><SheetContent side='right' className='w-full overflow-y-auto sm:max-w-xl'>
    <SheetHeader><SheetTitle>切片预览</SheetTitle><SheetDescription>{document.filename}</SheetDescription></SheetHeader>
    <div className='space-y-3 px-4 pb-5'><label className='grid gap-1 text-sm'>高亮关键词<Input value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
      <p aria-live='polite' className='text-sm'>{query.isPending ? '正在读取切片…' : copied}</p><Failure error={query.error} />
      {query.data?.items.map((chunk) => {
        const start = filter ? chunk.text.toLowerCase().indexOf(filter.toLowerCase()) : -1
        return <article key={chunk.chunk_index} className='space-y-2 rounded-md border p-3'>
          <div className='flex flex-wrap items-center justify-between gap-2 text-sm'><span>切片 {chunk.chunk_index + 1} · {chunk.text.length} 字符{typeof chunk.metadata.page === 'number' ? ' · 第 ' + chunk.metadata.page + ' 页' : ''}</span>
            <Button type='button' variant='outline' size='sm' onClick={() => { void navigator.clipboard.writeText(chunk.text).then(() => setCopied('已复制'), () => setCopied('复制失败，请手动选择文本')) }}>复制切片</Button></div>
          <p className='whitespace-pre-wrap break-words text-sm'>{start < 0 ? chunk.text : <>{chunk.text.slice(0, start)}<mark>{chunk.text.slice(start, start + filter.length)}</mark>{chunk.text.slice(start + filter.length)}</>}</p>
          {Object.keys(chunk.metadata).length > 0 && <details className='text-xs'><summary>切片元数据</summary><pre className='whitespace-pre-wrap'>{JSON.stringify(chunk.metadata, null, 2)}</pre></details>}
        </article>
      })}
      {query.data && <Pages page={page} total={query.data.total} size={query.data.page_size} change={setPage} />}
    </div>
  </SheetContent></Sheet>
}

function Retrieval({ workspaceId, base }: { workspaceId: string; base: NativeBasePublic }) {
  const [query, setQuery] = useState('')
  const [topK, setTopK] = useState(5)
  const [threshold, setThreshold] = useState('')
  const hasRerank = hasKnowledgeRerankConfig(base)
  const [rerankOverride, setRerankOverride] = useState<boolean | null>(null)
  const effectiveUseRerank = resolveEffectiveUseRerank(hasRerank, rerankOverride)
  const search = useMutation({
    mutationFn: () =>
      nativeKnowledge.search(workspaceId, base.id, {
        query,
        top_k: topK,
        score_threshold: threshold ? Number(threshold) : null,
        use_rerank: hasRerank ? effectiveUseRerank : false,
      }),
  })
  return <section aria-label='检索测试' className='space-y-4 rounded-xl border bg-card p-4 md:p-5'>
    <form className='grid gap-3' onSubmit={(e) => { e.preventDefault(); search.mutate() }}>
      <label className='grid gap-1.5 text-sm font-medium'>查询内容<Input required maxLength={4000} value={query} onChange={(e) => setQuery(e.target.value)} placeholder='输入问题或关键词以测试向量召回效果…' /></label>
      <div className='flex flex-wrap items-end gap-3'>
        <label className='grid w-28 gap-1.5 text-sm'>Top-K<Input type='number' min={1} max={50} value={topK} required onChange={(e) => setTopK(e.target.valueAsNumber || 0)} /></label>
        <label className='grid w-44 gap-1.5 text-sm'>最低相似度（可选）<Input type='number' min={-1} max={1} step='any' value={threshold} onChange={(e) => setThreshold(e.target.value)} /></label>
        {hasRerank ? (
          <div className='flex min-h-10 items-center gap-2 rounded-md border bg-muted/20 px-3 py-1.5'>
            <Switch
              id='kb-search-rerank'
              checked={effectiveUseRerank}
              onCheckedChange={(checked) => setRerankOverride(checked)}
            />
            <Label htmlFor='kb-search-rerank' className='cursor-pointer text-xs font-medium'>
              启用 Rerank 重排
            </Label>
            <span className='hidden font-mono text-[11px] text-muted-foreground sm:inline'>
              {base.rerank_model}
            </span>
          </div>
        ) : (
          <span className='pb-2 text-xs text-muted-foreground'>
            未配置 Rerank 模型（可在「设置与共享」中开启）
          </span>
        )}
        <Button disabled={search.isPending || !query.trim()} type='submit'>运行检索</Button>
      </div>
    </form>
    <Failure error={search.error} />
    {search.data?.rerank_error && (
      <p
        role='alert'
        className='rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300'
      >
        {search.data.rerank_error}
      </p>
    )}
    <div aria-live='polite' className='flex flex-wrap items-center gap-2 text-sm text-muted-foreground tabular-nums'>
      <span>
        {search.isPending
          ? '正在检索…'
          : search.data
            ? '命中 ' + search.data.items.length + ' 个切片 · ' + search.data.elapsed_ms + ' ms'
            : ''}
      </span>
      {search.data && (
        search.data.reranked ? (
          <Badge variant='secondary' className='font-normal'>
            已重排{search.data.rerank_model ? ' · ' + search.data.rerank_model : ''}
          </Badge>
        ) : (
          <Badge variant='outline' className='font-normal'>
            仅向量召回
          </Badge>
        )
      )}
    </div>
    {search.data?.items.length === 0 && <p className='rounded-lg border border-dashed p-4 text-sm text-muted-foreground'>未命中。请检查文档是否就绪，或调低最低相似度。</p>}
    <div className='space-y-3'>
      {search.data?.items.map((item) => <article key={item.document_id + '/' + item.chunk_index} className='space-y-2 rounded-lg border bg-muted/20 p-3.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <p className='break-words text-sm font-medium'>{item.source} · 切片 {item.chunk_index + 1}</p>
          <div className='flex flex-wrap items-center gap-1.5'>
            {item.rerank_score != null ? (
              <>
                <Badge variant='secondary' className='font-mono text-[11px] tabular-nums'>
                  重排分 {item.rerank_score.toFixed(4)}
                </Badge>
                {item.vector_score != null && (
                  <Badge variant='outline' className='font-mono text-[11px] text-muted-foreground tabular-nums'>
                    向量分 {item.vector_score.toFixed(4)}
                  </Badge>
                )}
              </>
            ) : (
              <Badge variant='secondary' className='font-mono text-[11px] tabular-nums'>
                相似度 {item.score.toFixed(4)}
              </Badge>
            )}
          </div>
        </div>
        <p className='whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90'>{item.text}</p>
      </article>)}
    </div>
  </section>
}

function Documents({ workspaceId, base }: { workspaceId: string; base: NativeBasePublic }) {
  const key = useKnowledgeKey(workspaceId)
  const client = useQueryClient()
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState<NativeDocumentPublic>()
  const [deleting, setDeleting] = useState<NativeDocumentPublic>()
  const [feedback, setFeedback] = useState<string[]>([])
  const refresh = () => { void client.invalidateQueries({ queryKey: key }) }
  const query = useQuery({ queryKey: [...key, base.id, 'documents', page], queryFn: () => nativeKnowledge.documents(workspaceId, base.id, page),
    refetchInterval: (entry) => entry.state.data?.items.some((doc) => indexing(doc.status)) ? 1100 : false })
  const upload = useMutation({ mutationFn: async (files: File[]) => {
    setFeedback([])
    for (const file of files) {
      let note = '已上传，等待索引'
      try { await nativeKnowledge.upload(workspaceId, base.id, file) }
      catch (error) { note = formatApiErrorMessage(error, '上传失败') }
      setFeedback((prev) => [...prev, file.name + ' · ' + note])
    }
  }, onSuccess: () => { setPage(1); refresh() } })
  const retry = useMutation({ mutationFn: (id: string) => nativeKnowledge.retry(workspaceId, base.id, id), onSuccess: refresh })
  const remove = useMutation({ mutationFn: (id: string) => nativeKnowledge.removeDocument(workspaceId, base.id, id),
    onSuccess: () => { setDeleting(undefined); if (query.data?.items.length === 1 && page > 1) setPage(page - 1); refresh() } })
  const states = { pending: [Clock3, '排队中'], indexing: [Loader2, '索引中'], ready: [CheckCircle2, '就绪'], failed: [AlertCircle, '失败'] } as const
  return <section aria-label='文档列表' className='space-y-4'>
    {base.can_edit && <div className='flex flex-col gap-2 rounded-xl border border-dashed bg-muted/20 p-5 transition-colors hover:bg-muted/35' onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!upload.isPending) upload.mutate([...e.dataTransfer.files]) }}>
      <div className='flex items-center gap-2 text-sm font-medium'>
        <Upload className='size-4 text-muted-foreground' aria-hidden='true' />
        <span>上传文档</span>
      </div>
      <Input aria-label='上传文档' type='file' accept='.txt,.md,.markdown,.pdf,.docx,.csv,.json' multiple disabled={upload.isPending} onChange={(e) => { upload.mutate([...e.currentTarget.files ?? []]); e.currentTarget.value = '' }} />
      <p className='text-xs text-muted-foreground'>可拖入或多选 TXT、Markdown、PDF、DOCX、CSV、JSON。单文件上限 20 MB。</p>
      <div aria-live='polite' className='text-sm'>{upload.isPending && <p>正在上传…</p>}{feedback.map((note, index) => <p key={index} className='text-xs text-muted-foreground'>{note}</p>)}</div>
    </div>}
    <div className='flex items-center justify-between gap-2'>
      <h2 className='text-sm font-medium text-muted-foreground'>已上传文档</h2>
      <Button size='sm' variant='outline' onClick={refresh}>刷新索引状态</Button>
    </div>
    <Failure error={query.error || retry.error} />{query.isPending && <p role='status' className='text-sm text-muted-foreground'>正在读取文档…</p>}
    {query.data?.items.length === 0 && <p className='rounded-lg border border-dashed p-6 text-sm text-muted-foreground'>此知识库暂无文档。</p>}
    {Boolean(query.data?.items.length) && <Card className='overflow-hidden py-0'><div className='divide-y divide-border/70'>
    {query.data?.items.map((doc) => {
      const [Icon, label] = states[doc.status]
      return <article key={doc.id} aria-label={doc.filename} className='group/row flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/25'>
        <div className='min-w-0 space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <p className='break-all text-sm font-medium'>{doc.filename}</p>
            <span aria-live='polite'><Badge variant={doc.status === 'failed' ? 'destructive' : 'secondary'} className='font-normal'><Icon aria-hidden='true' className='mr-1 size-3' />{label}</Badge></span>
          </div>
          <p className='text-xs text-muted-foreground tabular-nums'>{formatPlatformFileSize(doc.size ?? 0)} · {doc.chunk_count ?? 0} 个切片</p>
          {doc.error && <p className='break-all text-xs text-destructive'>{doc.error}</p>}
        </div>
        <ListRowActions className='shrink-0'>
          {doc.status === 'ready' && (
            <ListIconAction label='查看切片' onClick={() => setPreview(doc)}>
              <Eye className='size-4' aria-hidden='true' />
            </ListIconAction>
          )}
          {base.can_edit && doc.status === 'failed' && (
            <ListIconAction
              label='重试索引'
              disabled={retry.isPending && retry.variables === doc.id}
              onClick={() => retry.mutate(doc.id)}
            >
              <RefreshCw className='size-4' aria-hidden='true' />
            </ListIconAction>
          )}
          {base.can_edit && (
            <ListRowActionMenu label='文档操作'>
              <DropdownMenuItem
                variant='destructive'
                disabled={indexing(doc.status)}
                title={indexing(doc.status) ? '待索引结束后可删除' : undefined}
                onClick={() => { remove.reset(); setDeleting(doc) }}
              >
                <Trash2 className='size-4' aria-hidden='true' />
                删除文档
              </DropdownMenuItem>
            </ListRowActionMenu>
          )}
        </ListRowActions>
      </article>
    })}</div></Card>}
    {query.data && <Pages page={page} total={query.data.total} size={query.data.page_size} change={setPage} />}
    {preview && <ChunkSheet workspaceId={workspaceId} baseId={base.id} document={preview} close={() => setPreview(undefined)} />}
    {deleting && <ConfirmDelete kind='文档' name={deleting.filename} close={() => setDeleting(undefined)} confirm={() => remove.mutate(deleting.id)} pending={remove.isPending} error={remove.error} />}
  </section>
}

function Detail({ workspaceId, id, back }: { workspaceId: string; id: string; back: () => void }) {
  const key = useKnowledgeKey(workspaceId)
  const client = useQueryClient()
  const [edit, setEdit] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const refresh = () => { void client.invalidateQueries({ queryKey: key }) }
  const query = useQuery({ queryKey: [...key, id, 'detail'], queryFn: () => nativeKnowledge.detail(workspaceId, id) })
  const remove = useMutation({ mutationFn: () => nativeKnowledge.remove(workspaceId, id), onSuccess: () => {
    back(); void client.invalidateQueries({ queryKey: [...key, 'list'] })
  } })
  const base = query.data
  return <><div><Button variant='outline' onClick={back}>返回知识库列表</Button></div><Failure error={query.error} />
    {query.isPending && <p role='status'>正在加载知识库…</p>}
    {base && <><header><div className='flex flex-wrap items-center gap-2'><h1 className='break-words text-2xl font-semibold'>{base.name}</h1>
      <Sharing base={base} /></div><p className='text-sm text-muted-foreground'>{base.description}</p></header>
      <Tabs defaultValue='documents'><TabsList className='h-auto flex-wrap'><TabsTrigger value='documents'>文档列表</TabsTrigger>
        <TabsTrigger value='search'>检索测试</TabsTrigger><TabsTrigger value='settings'>设置与共享</TabsTrigger></TabsList>
        <TabsContent value='documents'><Documents workspaceId={workspaceId} base={base} /></TabsContent>
        <TabsContent value='search'><Retrieval workspaceId={workspaceId} base={base} /></TabsContent>
        <TabsContent value='settings' className='space-y-3 rounded-md border p-4'>
          <p className='break-all text-sm'>Embedding：{base.embedding_model} · {base.embedding_dimensions} 维 · 切片 {base.chunk_size} / 重叠 {base.chunk_overlap}</p>
          <div className='flex flex-wrap items-center gap-2 text-sm'>
            <span className='break-all'>
              重排模型：{hasKnowledgeRerankConfig(base) ? base.rerank_model : '未配置（仅使用向量召回）'}
            </span>
            {hasKnowledgeRerankConfig(base) && <Badge variant='secondary' className='font-normal'>已启用 Rerank</Badge>}
          </div>
          <p className='text-sm text-muted-foreground'>所有者 {base.owner_display_name || '—'}{!base.can_edit && ' · 当前仅可读取和检索'}</p>
          {base.can_edit && <div className='flex justify-end'><ListRowActions><ListRowActionMenu label='知识库操作'><DropdownMenuItem onClick={() => setEdit(true)}><Pencil className='size-4' aria-hidden='true' />编辑知识库</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem variant='destructive' onClick={() => setDeleting(true)}><Trash2 className='size-4' aria-hidden='true' />删除知识库</DropdownMenuItem></ListRowActionMenu></ListRowActions></div>}
        </TabsContent>
      </Tabs>
      {edit && <KnowledgeForm workspaceId={workspaceId} target={base} close={() => setEdit(false)} saved={() => { setEdit(false); refresh() }} />}
      {deleting && <ConfirmDelete kind='知识库' name={base.name} close={() => setDeleting(false)} confirm={() => remove.mutate()} pending={remove.isPending} error={remove.error} />}
    </>}
  </>
}

export function NativeKnowledgePage({ workspaceId }: { workspaceId: string }) {
  const key = useKnowledgeKey(workspaceId)
  const client = useQueryClient()
  const workspace = useActiveWorkspace()
  const isSuperuser = useAuthStore((state) => Boolean(state.user?.is_superuser))
  const permissions = useContextStore((state) => state.permissions)
  const perms = computeAgentScopePermissions({ workspace, isSuperuser, permissions })
  const [scope, setScope] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<string>()
  const [create, setCreate] = useState(false)
  const query = useQuery({ queryKey: [...key, 'list', scope, page], queryFn: () => nativeKnowledge.list(workspaceId, scope || undefined, page), enabled: perms.canRead && !selected,
    refetchInterval: (entry) => entry.state.data?.items.some((item) => item.stats?.pending || item.stats?.indexing) ? 3000 : false })
  return <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
    {!perms.canRead ? <MissingReadPermissionCard workspaceId={workspaceId} /> : selected ? <Detail key={selected} workspaceId={workspaceId} id={selected} back={() => setSelected(undefined)} /> : <>
      <header className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <h1 className='text-2xl font-semibold tracking-tight'>知识库</h1>
          <p className='text-sm text-muted-foreground'>管理文档、测试向量检索，并为智能体提供参考资料。</p>
        </div>
        {perms.canConfigure && (
          <div className='flex shrink-0 flex-wrap items-center gap-2'>
            <Button size='sm' onClick={() => setCreate(true)}>新建知识库</Button>
          </div>
        )}
      </header>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='bg-muted/60 inline-flex items-center gap-1 rounded-lg p-1' role='group' aria-label='归属范围'>
          {([{ value: '', label: '全部' }, { value: 'personal', label: '我的' }, { value: 'workspace', label: '工作区共享' }] as const).map((opt) => (
            <Button
              key={opt.value || 'all'}
              type='button'
              size='sm'
              variant={scope === opt.value ? 'secondary' : 'ghost'}
              onClick={() => { setScope(opt.value); setPage(1) }}
              className={`min-h-8 ${scope === opt.value ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>
      <Failure error={query.error} />{query.isPending && <p role='status' className='text-sm text-muted-foreground'>正在加载知识库…</p>}
      {query.data?.items.length === 0 && (
        <Card>
          <CardContent className='flex flex-col items-center gap-3 p-8 text-center'>
            <img
              src={emptyKnowledge}
              alt=''
              aria-hidden='true'
              className='h-32 w-auto rounded-xl border border-border/50 bg-white object-contain p-2'
            />
            <p className='text-sm text-muted-foreground'>当前范围内暂无知识库。</p>
          </CardContent>
        </Card>
      )}
      <div className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>{query.data?.items.map((entry) => <Card key={entry.id} className='flex h-full flex-col justify-between transition-colors hover:border-foreground/25'>
        <CardHeader className='space-y-2 pb-3'>
          <div className='flex items-start justify-between gap-2'>
            <div className='flex min-w-0 items-center gap-2.5'>
              <div className='bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex size-8 shrink-0 items-center justify-center rounded-lg'>
                <BookOpen className='size-4' aria-hidden='true' />
              </div>
              <button type='button' className='min-w-0 truncate text-left text-base font-semibold hover:underline' onClick={() => setSelected(entry.id)}>{entry.name}</button>
            </div>
            <Sharing base={entry} />
          </div>
          <CardDescription className='line-clamp-2 min-h-[2.25rem] text-xs leading-relaxed'>{entry.description || '暂无说明'}</CardDescription>
        </CardHeader>
        <CardContent className='space-y-2.5 border-t border-border/60 pt-3 text-xs'>
          <p className='truncate font-mono text-[11px] text-muted-foreground'>{entry.embedding_model} · {new Date(entry.updated_at).toLocaleString('zh-CN')}</p>
          <p className='flex flex-wrap items-center gap-2 text-xs tabular-nums' aria-live='polite'>
            {entry.stats ? <>
              <Badge variant='outline' className='font-normal'>文档 {entry.stats.document_count}</Badge>
              <Badge variant='secondary' className='font-normal'>就绪 {entry.stats.ready}</Badge>
              {(entry.stats.failed ?? 0) > 0 && <Badge variant='destructive' className='font-normal'>失败 {entry.stats.failed}</Badge>}
            </> : <span className='text-muted-foreground'>暂无法读取索引统计</span>}
            {hasKnowledgeRerankConfig(entry) && (
              <Badge variant='outline' className='font-normal' title={entry.rerank_model ?? undefined}>
                Rerank
              </Badge>
            )}
          </p>
        </CardContent>
      </Card>)}</div>
      {query.data && <Pages page={page} total={query.data.total} size={query.data.page_size} change={setPage} />}
      {create && <KnowledgeForm workspaceId={workspaceId} close={() => setCreate(false)} saved={(result) => { setCreate(false); setSelected(result.id); void client.invalidateQueries({ queryKey: key }) }} />}
    </>}
  </div>
}
