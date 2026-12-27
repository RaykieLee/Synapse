import { NoticeConsole } from './notice-console'
import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { PackageOpen, Upload } from 'lucide-react'
import { apiRequest } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { VersionControl } from './plugin-version-control'

type Catalog = {
  tenant_id: string
  workspace_id: string
  can_import: boolean
  total: number
  items: Array<{
    id: string
    plugin_id: string
    name: string
    type: string
    source: string
    version: string
    state: string
    running: boolean
    permissions: Record<string, unknown>
    missing_bindings: string[]
    digest: string
  }>
}
type Preview = {
  ticket: string
  tenant_id: string
  workspace_id: string
  display_name: string
  plugin_type: string
  version: string
  trust_tier: string
  compatibility: Record<string, string>
  permissions: Record<string, unknown>
  previous_permissions: Record<string, unknown>
  missing_bindings: string[]
  sha256: string
}
type Props = {
  workspaceId: string
  tenantId: string | null
  q: string
  page: number
  search: (q: string, page: number) => void
}

export function PluginCenter({
  workspaceId,
  tenantId,
  q,
  page,
  search,
}: Props) {
  const list = useQuery({
    queryKey: ['plugins', tenantId, workspaceId, q, page],
    queryFn: ({ signal }) =>
      apiRequest<Catalog>('/ai/plugins', {
        workspaceId,
        query: { page, q },
        signal,
      }),
    retry: false,
  })
  const picker = useRef<HTMLInputElement>(null)
  const [selection, setSelection] = useState<{ file: File; preview: Preview }>()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)
  const data = list.data
  async function submit(file: File, confirm?: Preview) {
    if (pending.current || !data?.can_import) return
    pending.current = true
    setError('')
    setNotice('')
    setBusy(true)
    try {
      if (file.size > 16 * 1024 * 1024)
        throw new Error('文件超过 16 MiB，请减小后重试。')
      const body = new FormData()
      body.append('file', file)
      if (confirm) {
        body.append('ticket', confirm.ticket)
        const result = await apiRequest<{ existing: boolean }>(
          '/ai/plugins/upload',
          { workspaceId, method: 'POST', body }
        )
        setSelection(undefined)
        setNotice(
          result.existing
            ? '相同版本已存在，未重复导入。'
            : '已导入，尚未启用。'
        )
        await list.refetch()
      } else {
        const preview = await apiRequest<Preview>('/ai/plugins/preview', {
          workspaceId,
          method: 'POST',
          body,
        })
        if (
          preview.workspace_id !== workspaceId ||
          preview.tenant_id !== data.tenant_id
        )
          throw new Error('目标范围已变化，请重新选择文件。')
        setSelection({ file, preview })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试。')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const preview = selection?.preview
  const failure = error && (
    <p
      tabIndex={-1}
      ref={(node) => {
        node?.focus()
      }}
      role='alert'
      className='rounded-lg border border-destructive p-3 text-destructive'
    >
      {error}
    </p>
  )
  return (
    <div className='mx-auto max-w-6xl space-y-5 p-4 break-words md:p-6'>
      <header className='space-y-2'>
        <h1 className='text-2xl font-semibold'>插件中心</h1>
        <p className='text-sm text-muted-foreground'>
          租户 {data?.tenant_id ?? tenantId} · 空间 {workspaceId}
        </p>
      </header>
      {data?.can_import && <NoticeConsole key={workspaceId} workspaceId={workspaceId} />}
      {data?.can_import ? (
        <section
          className='rounded-xl border border-dashed bg-muted/30 p-5'
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const file = e.dataTransfer.files[0]
            if (file) void submit(file)
          }}
        >
          <Upload className='mb-2 size-5' aria-hidden />
          <h2 className='font-medium'>导入能力包</h2>
          <p className='mb-3 text-sm text-muted-foreground'>
            拖放或选择 ZIP / WHL，最大 16 MiB。未配置沙箱时仅接受零代码 ZIP
            能力包。预检不会保存文件或启用版本。
          </p>
          <input
            type='file'
            className='hidden'
            accept='.zip,.whl'
            ref={picker}
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) void submit(file)
            }}
          />
          <Button
            disabled={busy}
            data-plugin-picker
            onClick={() => picker.current?.click()}
          >
            选择文件
          </Button>
        </section>
      ) : (
        data && <p>当前空间仅管理员可导入插件。</p>
      )}
      <p role='status'>{busy ? '正在校验制品…' : notice}</p>
      {!selection && failure}
      <form
        className='flex gap-2'
        onSubmit={(e) => {
          e.preventDefault()
          search(String(new FormData(e.currentTarget).get('q') ?? ''), 1)
        }}
      >
        <Input
          key={q}
          name='q'
          defaultValue={q}
          maxLength={120}
          aria-label='按插件名或标识搜索'
          placeholder='按插件名或标识搜索'
        />
        <Button variant='outline'>搜索</Button>
        {q && (
          <Button type='button' variant='ghost' onClick={() => search('', 1)}>
            重置
          </Button>
        )}
      </form>
      {list.isPending && <p role='status'>正在读取插件…</p>}
      {list.isError && (
        <div role='alert'>
          {list.error.message}{' '}
          <Button variant='outline' onClick={() => void list.refetch()}>
            重试
          </Button>
        </div>
      )}
      {data && !data.items.length && (
        <div className='grid justify-items-center gap-2 rounded-xl border p-10'>
          <PackageOpen aria-hidden className='size-7 text-muted-foreground' />
          {q ? '没有匹配的插件' : '当前空间还没有导入插件'}
        </div>
      )}
      <div className='grid gap-3 md:grid-cols-2'>
        {data?.items.map((v) => (
          <article
            key={v.id}
            className='min-w-0 space-y-2 rounded-xl border p-4'
          >
            <h2 className='font-semibold'>
              {v.name} · {v.version}
            </h2>
            <p>
              {v.running
                ? '运行中'
                : v.state === 'draft'
                  ? '已导入 · 未启用'
                  : v.state}
            </p>
            <p className='text-sm text-muted-foreground'>
              {v.plugin_id} · {v.type} · {v.source}
            </p>
            {data.can_import && (
              <VersionControl
                workspaceId={workspaceId}
                tenantId={data.tenant_id}
                version={v}
                items={data.items}
                refresh={() => void list.refetch()}
              />
            )}
            <code className='text-xs break-all'>{v.digest}</code>
          </article>
        ))}
      </div>
      {data && (page > 1 || data.total > 20) && (
        <footer className='flex items-center gap-3'>
          <Button
            variant='outline'
            disabled={page === 1}
            onClick={() => search(q, page - 1)}
          >
            上一页
          </Button>
          第 {page} 页 · 共 {data.total} 项
          <Button
            variant='outline'
            disabled={page * 20 >= data.total}
            onClick={() => search(q, page + 1)}
          >
            下一页
          </Button>
        </footer>
      )}
      <Dialog
        open={!!selection}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setSelection(undefined)
            setError('')
          }
        }}
      >
        {selection && preview && (
          <DialogContent
            className='flex h-dvh max-w-full flex-col sm:h-auto sm:max-h-[90dvh] sm:max-w-xl'
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              document
                .querySelector<HTMLButtonElement>('[data-plugin-picker]')
                ?.focus()
            }}
          >
            <DialogTitle>
              确认导入 {preview.display_name} · {preview.version}
            </DialogTitle>
            <DialogDescription>
              仅保存到当前空间，不会启用或替换运行版本。
            </DialogDescription>
            <div className='min-h-0 space-y-3 overflow-auto text-sm break-all'>
              <p>
                租户 {preview.tenant_id}
                <br />
                空间 {preview.workspace_id}
              </p>
              <p>
                {preview.plugin_type} · {preview.trust_tier}
              </p>
              <p>
                兼容范围{' '}
                {Object.entries(preview.compatibility)
                  .map(([k, v]) => k + ' ' + v)
                  .join(' · ')}
              </p>
              <p>缺失绑定 {preview.missing_bindings.join('、') || '无'}</p>
              <p>SHA-256 {preview.sha256}</p>
              <details>
                <summary className='cursor-pointer font-medium'>
                  查看当前与新版权限
                </summary>
                <pre className='break-all whitespace-pre-wrap'>
                  {JSON.stringify(
                    {
                      当前: preview.previous_permissions,
                      新版: preview.permissions,
                    },
                    null,
                    2
                  )}
                </pre>
              </details>
              {failure}
            </div>
            <div className='flex justify-end gap-2'>
              <Button
                variant='outline'
                disabled={busy}
                onClick={() => {
                  setSelection(undefined)
                  setError('')
                }}
              >
                取消
              </Button>
              <Button
                disabled={busy}
                onClick={() => void submit(selection.file, preview)}
              >
                {busy ? '正在导入…' : '确认导入'}
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
