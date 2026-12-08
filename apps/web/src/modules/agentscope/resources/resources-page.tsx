import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { AgentPagesNav } from '../agent-pages-nav'
import type {
  ConnectorView,
  ResourceSummary,
  ResourceView,
  ResourceWrite,
} from '../api/generated'
import {
  deleteResource,
  getResource,
  listMcpCatalog,
  listResources,
  saveResource,
  type ResourceKind,
} from '../api/resources'
import {
  ListPager,
  ListSkeleton,
  RequestError,
  useAgentPage,
} from '../managed-page'
import { ResourceActions } from './resource-actions'
import { ResourceFields } from './resource-fields'

export type ResourceSearch = { page?: number; query?: string; library?: string }
export type ResourcePageKind = Exclude<ResourceKind, 'document'>

const catalogInfo = {
  knowledge: {
    title: '知识库',
    add: '新建知识库',
    empty: '新建知识库后上传 TXT 或 Markdown，供本空间的对话检索。',
  },
  document: {
    title: '文档',
    add: '添加文档',
    empty: '添加 UTF-8 文档，支持标题和正文关键词检索。',
  },
  skill: {
    title: '技能',
    add: '新建技能',
    empty: '保存复用的指令，在自己的智能体对话里选用。',
  },
  mcp: {
    title: 'MCP',
    add: '挂载工具服务',
    empty: '挂载工作空间已授权的工具服务，再从对话中选用。',
  },
  channel: {
    title: '渠道',
    add: '添加渠道',
    empty: '配置飞书、钉钉或 Discord 群机器人，以 Webhook 发送消息。',
  },
  voice: {
    title: '语音配置',
    add: '新建语音配置',
    empty: '保存浏览器音色和语速，用于朗读智能体回复。',
  },
} satisfies Record<ResourceKind, { title: string; add: string; empty: string }>

function newResourceData(kind: ResourceKind): ResourceWrite['data'] {
  switch (kind) {
    case 'document':
      return { kind, content: '' }
    case 'skill':
      return { kind, instructions: '' }
    case 'mcp':
      return { kind, server: '' }
    case 'channel':
      return { kind, platform: 'feishu', destination: '' }
    case 'voice':
      return { kind, voice: 'default', language: 'zh-CN', rate: 1 }
    default:
      return { kind }
  }
}

export function ResourcesPage({
  workspaceId,
  kind,
  search,
  onSearch,
}: {
  workspaceId: string
  kind: ResourcePageKind
  search: ResourceSearch
  onSearch: (next: ResourceSearch) => void
}) {
  const access = useAgentPage(workspaceId, 'agent:configure')
  if (!access.canRead)
    return (
      <p className='rounded-lg border p-4 text-sm'>
        当前账号无权访问智能体资源。
      </p>
    )
  return (
    <ResourceListing
      key={`${kind}/${search.library ?? ''}`}
      workspaceId={workspaceId}
      kind={kind}
      search={search}
      onSearch={onSearch}
      access={access}
    />
  )
}

function ResourceListing({
  workspaceId,
  kind,
  search,
  onSearch,
  access,
}: {
  workspaceId: string
  kind: ResourcePageKind
  search: ResourceSearch
  onSearch: (next: ResourceSearch) => void
  access: ReturnType<typeof useAgentPage>
}) {
  const library = kind === 'knowledge' ? search.library : undefined
  const resourceKind = library ? 'document' : kind
  const info = catalogInfo[resourceKind]
  const queryClient = useQueryClient()
  const listPrefix = [...access.queryPrefix, 'resources']
  const [selection, setSelection] = useState<
    { id: string; edit: boolean } | 'new'
  >()
  const [removeTarget, setRemoveTarget] = useState<ResourceSummary>()
  const listing = useQuery({
    queryKey: [
      ...listPrefix,
      workspaceId,
      resourceKind,
      library,
      search.page,
      search.query,
    ],
    queryFn: ({ signal }) =>
      listResources(
        workspaceId,
        resourceKind,
        { parent_id: library, page: search.page ?? 1, query: search.query },
        signal
      ),
    retry: false,
  })
  const libraryInfo = useQuery({
    queryKey: [...listPrefix, workspaceId, 'knowledge', 'detail', library],
    queryFn: ({ signal }) =>
      getResource(workspaceId, 'knowledge', library!, signal),
    enabled: Boolean(library),
    retry: false,
  })
  const catalog = useQuery({
    queryKey: [...listPrefix, workspaceId, 'mcp-catalog'],
    queryFn: ({ signal }) => listMcpCatalog(workspaceId, signal),
    enabled: kind === 'mcp',
    retry: false,
  })
  const detail = useQuery({
    queryKey: [
      ...listPrefix,
      workspaceId,
      resourceKind,
      'detail',
      selection && selection !== 'new' ? selection.id : undefined,
    ],
    queryFn: ({ signal }) =>
      getResource(
        workspaceId,
        resourceKind,
        typeof selection === 'object' ? selection.id : '',
        signal
      ),
    enabled: typeof selection === 'object',
    retry: false,
  })
  const save = useMutation({
    mutationFn: (draft: ResourceWrite) =>
      saveResource(
        workspaceId,
        draft,
        typeof selection === 'object' ? selection.id : undefined,
        library
      ),
    onSuccess: (item) => {
      setSelection(
        item.data.kind === 'channel' || item.data.kind === 'mcp'
          ? { id: item.id, edit: false }
          : undefined
      )
      void queryClient.invalidateQueries({ queryKey: listPrefix })
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteResource(workspaceId, resourceKind, id),
    onSuccess: () => {
      setRemoveTarget(undefined)
      void queryClient.invalidateQueries({ queryKey: listPrefix })
    },
  })
  const mcpReady = kind !== 'mcp' || Boolean(catalog.data?.length)
  const canAdd =
    access.canEdit && mcpReady && (!library || Boolean(libraryInfo.data))
  const editing =
    selection === 'new' || (typeof selection === 'object' && selection.edit)
  const select = (target: typeof selection) => {
    save.reset()
    setSelection(target)
  }

  return (
    <section className='grid gap-4'>
      <AgentPagesNav workspaceId={workspaceId} />
      <header className='flex flex-wrap items-center justify-between gap-3'>
        <div className='min-w-0'>
          {library && (
            <Button variant='ghost' size='sm' onClick={() => onSearch({})}>
              返回知识库
            </Button>
          )}
          <h1 className='text-2xl font-semibold break-words'>
            {libraryInfo.data?.title ?? info.title}
          </h1>
        </div>
        {canAdd && (
          <Button onClick={() => select('new')}>
            <Plus aria-hidden='true' />
            {info.add}
          </Button>
        )}
      </header>
      {kind === 'mcp' && catalog.isError && (
        <RequestError
          error={catalog.error}
          retry={() => void catalog.refetch()}
        />
      )}
      {kind === 'mcp' && catalog.data?.length === 0 && (
        <p className='rounded-lg border p-4 text-sm text-muted-foreground'>
          管理员需先在服务端为这个工作空间添加 MCP 服务。
        </p>
      )}
      <ResourceSearchForm
        key={`${search.query ?? ''}/${resourceKind}`}
        query={search.query ?? ''}
        onQuery={(query) => onSearch({ library, query: query || undefined })}
      />
      <div className='rounded-lg border bg-card'>
        {listing.isPending && <ListSkeleton />}
        {listing.isError && (
          <div className='p-4'>
            <RequestError
              error={listing.error}
              retry={() => void listing.refetch()}
            />
          </div>
        )}
        {listing.data?.items.length === 0 && (
          <p className='p-4 text-sm text-muted-foreground'>
            {search.query ? '没有匹配的结果。' : info.empty}
          </p>
        )}
        {listing.data?.items.map((item) => {
          const mayEdit =
            access.canEdit &&
            (access.canManage || item.owner_id === access.userId)
          return (
            <div
              key={item.id}
              className='flex flex-wrap items-center justify-between gap-3 border-b p-4 last:border-b-0'
            >
              <div className='min-w-0 space-y-1'>
                <p className='font-medium break-words'>{item.title}</p>
                {item.note && (
                  <p className='max-w-xl text-sm break-words text-muted-foreground'>
                    {item.note}
                  </p>
                )}
                <time
                  className='text-xs text-muted-foreground'
                  dateTime={item.updated_at}
                >
                  {new Date(item.updated_at).toLocaleString()}
                </time>
              </div>
              <div className='flex flex-wrap gap-2'>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() =>
                    resourceKind === 'knowledge'
                      ? onSearch({ library: item.id })
                      : select({ id: item.id, edit: false })
                  }
                >
                  {resourceKind === 'knowledge' ? '查看文档' : '详情'}
                </Button>
                {mayEdit && (
                  <Button
                    variant='ghost'
                    size='sm'
                    disabled={!mcpReady}
                    onClick={() => select({ id: item.id, edit: true })}
                  >
                    编辑
                  </Button>
                )}
                {mayEdit && (
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => {
                      remove.reset()
                      setRemoveTarget(item)
                    }}
                  >
                    删除
                  </Button>
                )}
              </div>
            </div>
          )
        })}
        {listing.data && (
          <ListPager
            page={search.page ?? 1}
            total={listing.data.total}
            onPage={(page) => onSearch({ ...search, page })}
          />
        )}
      </div>
      <Dialog
        open={Boolean(selection)}
        onOpenChange={(open) => {
          if (!open && !save.isPending) setSelection(undefined)
        }}
      >
        <DialogContent className='max-h-[85vh] overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>
              {selection === 'new'
                ? info.add
                : editing
                  ? `编辑${info.title}`
                  : (detail.data?.title ?? info.title)}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? '填写名称和配置。'
                : detail.data?.note || `查看${info.title}内容与状态。`}
            </DialogDescription>
          </DialogHeader>
          {selection === 'new' ? (
            <ResourceEditor
              key={`new/${resourceKind}`}
              kind={resourceKind}
              catalog={catalog.data ?? []}
              saving={save.isPending}
              error={save.error}
              onSave={(body) => save.mutate(body)}
            />
          ) : detail.isError ? (
            <RequestError
              error={detail.error}
              retry={() => void detail.refetch()}
            />
          ) : detail.data ? (
            editing ? (
              <ResourceEditor
                key={detail.data.id}
                kind={resourceKind}
                item={detail.data}
                catalog={catalog.data ?? []}
                saving={save.isPending}
                error={save.error}
                onSave={(body) => save.mutate(body)}
              />
            ) : (
              <ResourceActions
                key={detail.data.id}
                workspaceId={workspaceId}
                item={detail.data}
                canEdit={access.canEdit}
              />
            )
          ) : (
            <ListSkeleton />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setRemoveTarget(undefined)
        }}
        title={`删除${info.title}`}
        desc={
          resourceKind === 'knowledge'
            ? `同时删除「${removeTarget?.title ?? ''}」中的全部文档。`
            : `删除「${removeTarget?.title ?? ''}」。`
        }
        destructive
        confirmText='确认删除'
        isLoading={remove.isPending}
        handleConfirm={() => {
          if (removeTarget) remove.mutate(removeTarget.id)
        }}
      >
        {remove.error && <RequestError error={remove.error} />}
      </ConfirmDialog>
    </section>
  )
}

function ResourceSearchForm({
  query,
  onQuery,
}: {
  query: string
  onQuery: (query: string) => void
}) {
  const [draft, setDraft] = useState(query)
  return (
    <form
      className='flex flex-wrap items-center gap-2'
      onSubmit={(event) => {
        event.preventDefault()
        onQuery(draft.trim())
      }}
    >
      <Input
        aria-label='搜索资源'
        placeholder='输入关键词'
        className='w-full sm:max-w-xs'
        value={draft}
        maxLength={160}
        onChange={(event) => setDraft(event.target.value)}
      />
      <Button type='submit' size='sm' variant='outline'>
        搜索
      </Button>
      {query && (
        <Button
          type='button'
          size='sm'
          variant='ghost'
          onClick={() => {
            setDraft('')
            onQuery('')
          }}
        >
          清除
        </Button>
      )}
    </form>
  )
}

function ResourceEditor({
  kind,
  item,
  catalog,
  saving,
  error,
  onSave,
}: {
  kind: ResourceKind
  item?: ResourceView
  catalog: ConnectorView[]
  saving: boolean
  error: unknown
  onSave: (draft: ResourceWrite) => void
}) {
  const [draft, setDraft] = useState<ResourceWrite>(
    item
      ? { title: item.title, note: item.note, data: item.data }
      : { title: '', note: '', data: newResourceData(kind) }
  )
  return (
    <form
      className='grid gap-4'
      onSubmit={(event) => {
        event.preventDefault()
        if (draft.title.trim() && !saving) onSave(draft)
      }}
    >
      <label className='grid gap-2 text-sm font-medium'>
        名称
        <Input
          required
          maxLength={80}
          value={draft.title}
          onChange={(event) =>
            setDraft({ ...draft, title: event.target.value })
          }
        />
      </label>
      <label className='grid gap-2 text-sm font-medium'>
        说明（选填）
        <Input
          maxLength={1000}
          value={draft.note ?? ''}
          onChange={(event) => setDraft({ ...draft, note: event.target.value })}
        />
      </label>
      <ResourceFields draft={draft} onDraft={setDraft} catalog={catalog} />
      {Boolean(error) && <RequestError error={error} />}
      <DialogFooter>
        <Button type='submit' disabled={!draft.title.trim() || saving}>
          {saving ? '正在保存…' : '保存'}
        </Button>
      </DialogFooter>
    </form>
  )
}
