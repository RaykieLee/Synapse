import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import { Download, FileText, Folder, FolderOpen, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { API_BASE_URL, ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { workspaceFiles } from '../api/workspace'

type Scope = { workspaceId: string; sessionId: string }
type Editor = { path: string; original: string; draft: string; revision?: string; readOnly?: string }

function Directory({ path, scope, queryKey, onSelect, selected, onFolder }: {
  path: string; scope: Scope; queryKey: readonly unknown[]; onSelect: (path: string) => void;
  selected?: string; onFolder: (path: string) => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const list = useQuery({ queryKey: [...queryKey, path], queryFn: () => workspaceFiles.list(scope.workspaceId, scope.sessionId, path), retry: false })
  if (list.isPending) return <p className='p-2 text-sm' role='status'>正在读取目录…</p>
  if (list.isError) return <p className='p-2 text-sm text-destructive' role='alert'>{list.error.message}</p>
  if (!list.data.entries.length) return <p className='p-2 text-sm text-muted-foreground'>目录为空</p>
  return <ul className={path ? 'ml-3 border-l pl-2' : ''}>
    {list.data.entries.map(file => {
      const fullPath = path ? path + '/' + file.name : file.name
      const open = Boolean(expanded[file.name])
      const Icon = file.is_dir ? open ? FolderOpen : Folder : FileText
      return <li key={fullPath}>
        <Button variant={selected === fullPath ? 'secondary' : 'ghost'} className='w-full min-w-0 justify-start' type='button'
          aria-expanded={file.is_dir ? open : undefined} aria-current={selected === fullPath ? 'true' : undefined}
          onClick={() => {
            if (file.is_dir) {
              onFolder(open ? path : fullPath)
              setExpanded(current => ({ ...current, [file.name]: !open }))
            } else onSelect(fullPath)
          }}><Icon className='size-4 shrink-0' aria-hidden='true' /><span className='truncate' title={file.name}>{file.name}</span></Button>
        {file.is_dir && open && <Directory {...{ path: fullPath, scope, queryKey, onSelect, selected, onFolder }} />}
      </li>
    })}
  </ul>
}

export function WorkspaceFileExplorer({ workspaceId, sessionId, canConfigure }: Scope & { canConfigure: boolean }) {
  const userId = useAuthStore(state => state.user?.id)
  const tenantId = useAuthStore(state => state.tenantId)
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [tree, setTree] = useState(false)
  const [folder, setFolder] = useState('')
  const [editor, setEditor] = useState<Editor | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [newName, setNewName] = useState<string | null>(null)
  const fileInput = useId()
  const codeInput = useId()
  const newId = useId()
  const key = synapseQueryKey(userId, tenantId, workspaceId, 'agentscope', 'files', sessionId)
  const root = useQuery({ queryKey: [...key, ''], queryFn: () => workspaceFiles.list(workspaceId, sessionId, ''), enabled: open, retry: false })
  const canWrite = root.data?.can_write === true
  const dirty = editor !== null && editor.draft !== editor.original
  const [busy, setBusy] = useState(false)
  const sync = useMutation({ mutationFn: () => workspaceFiles.sync(workspaceId, sessionId),
    onSuccess: result => {
      setNotice(result.failed?.length ? '部分资源同步失败，请到资源列表核对配置和同步状态。' : '当前会话的 MCP 和技能已同步。')
      void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey.includes(workspaceId) && queryKey.includes('resources') })
    }, onError: e => setError(e.message) })

  const canDiscard = () => !dirty || window.confirm('文件有未保存的修改。放弃修改并继续？')
  useBlocker({ shouldBlockFn: () => dirty && !canDiscard(), enableBeforeUnload: dirty })

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() } catch (e) {
      setError(e instanceof Error ? e.message : '文件操作失败')
    } finally { setBusy(false) }
  }

  async function load(path: string) {
    try {
      const snapshot = await workspaceFiles.text(workspaceId, sessionId, path)
      setEditor({ path, original: snapshot.text, draft: snapshot.text, revision: snapshot.revision })
    } catch (e) {
      if (e instanceof ApiError && [413, 415].includes(e.status)) {
        setEditor({ path, original: '', draft: '', readOnly: e.status === 415 ? '二进制文件仅支持下载。' : '此文件超过在线编辑上限，可尝试签名下载。' })
      } else throw e
    }
  }

  async function refresh() {
    await client.invalidateQueries({ queryKey: key })
  }

  function select(path: string) {
    if (busy || !canDiscard()) return
    setTree(false)
    void run(() => load(path))
  }

  async function save() {
    if (!editor) return
    await workspaceFiles.write(workspaceId, sessionId, editor.path, { text: editor.draft, revision: editor.revision })
    await load(editor.path)
    await refresh()
    setNotice('文件已保存。')
  }

  async function download() {
    if (!editor) return
    const link = await workspaceFiles.download(workspaceId, sessionId, editor.path)
    const a = document.createElement('a')
    a.href = new URL(link.url, new URL(API_BASE_URL, window.location.href).origin).href
    a.rel = 'noreferrer'
    a.click()
    setNotice('签名下载已请求，链接 60 秒内有效。')
  }

  return <>
    <Button variant='outline' size='sm' onClick={() => setOpen(true)}><Folder className='size-4' aria-hidden='true' />工作区文件</Button>
    <Dialog open={open} onOpenChange={next => {
      if (!next && (busy || !canDiscard())) return
      setOpen(next)
      if (!next) { setEditor(null); setNewName(null); setNotice(''); setError('') }
    }}>
      <DialogContent className='max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto sm:max-w-5xl'>
        <DialogHeader><DialogTitle>工作区文件</DialogTitle><DialogDescription>此会话的文件仅对当前账号开放。系统目录不会出现在列表中。</DialogDescription></DialogHeader>
        <div className='flex flex-wrap items-center gap-2'>
          <Button variant='outline' size='sm' aria-expanded={tree} aria-controls='workspace-file-tree' className='md:hidden' onClick={() => setTree(!tree)}>目录</Button>
          <Button variant='outline' size='sm' disabled={busy} onClick={() => void run(refresh)}><RefreshCw className='size-3.5' aria-hidden='true' />刷新目录</Button>
          <Button variant='outline' size='sm' disabled={busy || !canWrite} title={!canWrite ? '需要会话写权限' : undefined} onClick={() => setNewName('')}>新建文本文件</Button>
          {canWrite && <><input type='file' id={fileInput} className='sr-only' tabIndex={-1} aria-label='选择文本文件上传' disabled={busy} onChange={e => {
            const uploaded = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (!uploaded || !canDiscard()) return
            const path = folder ? folder + '/' + uploaded.name : uploaded.name
            void run(async () => {
              if (uploaded.size > 1024 * 1024) throw new Error('文本文件不得超过 1 MB。')
              const content = new TextDecoder('utf-8', { fatal: true }).decode(await uploaded.arrayBuffer())
              await workspaceFiles.write(workspaceId, sessionId, path, { text: content })
              await load(path)
              await refresh()
              setNotice('文本文件已上传。')
            })
          }} /><Button variant='outline' size='sm' disabled={busy} onClick={() => document.getElementById(fileInput)?.click()}>上传文本</Button></>}
          {canConfigure && <Button variant='outline' size='sm' disabled={sync.isPending} onClick={() => sync.mutate()}>同步会话资源</Button>}
        </div>
        {newName !== null && <form className='flex flex-wrap items-end gap-2' onSubmit={e => {
          e.preventDefault()
          if (!canWrite || !canDiscard()) return
          const path = folder ? folder + '/' + newName : newName
          setEditor({ path, original: '', draft: '' })
          setNewName(null)
        }}>
          <div className='flex-1 space-y-1'><Label htmlFor={newId}>文件名</Label><Input id={newId} autoFocus required maxLength={120} pattern='[^/]+' value={newName} onChange={e => setNewName(e.target.value)} /></div>
          <Button type='submit'>打开新文件</Button><Button type='button' variant='ghost' onClick={() => setNewName(null)}>取消</Button>
        </form>}
        <div className='grid min-w-0 gap-3 md:grid-cols-[14rem_minmax(0,1fr)]'>
          <nav id='workspace-file-tree' aria-label='工作区目录' className={(tree ? 'block ' : 'hidden ') + 'max-h-[42vh] overflow-auto rounded-md border p-2 md:block'}>
            <Button variant='link' size='sm' onClick={() => setFolder('')}>工作区根目录</Button>
            <Directory path='' scope={{ workspaceId, sessionId }} queryKey={key} onSelect={select} selected={editor?.path} onFolder={setFolder} />
          </nav>
          <section className='min-w-0 space-y-2' aria-label='文件编辑器'>
            <p className='break-all text-xs text-muted-foreground'>{editor?.path ? '/ ' + editor.path.split('/').join(' / ') : '/' + folder}</p>
            {!editor && <p className='rounded-md border p-4 text-sm text-muted-foreground'>从目录选择文件，或创建文件。</p>}
            {editor && <>
              <div className='flex items-center justify-between'><Label htmlFor={codeInput}>文件内容</Label>
                {dirty && <span className='text-sm text-muted-foreground'>未保存</span>}</div>
              {editor.readOnly ? <p className='rounded-md border p-4 text-sm'>{editor.readOnly}</p> :
                <Textarea id={codeInput} spellCheck={false} className='min-h-48 resize-y font-mono sm:min-h-64' value={editor.draft} readOnly={!canWrite || busy}
                  onChange={e => { const draft = e.target.value; setEditor(current => current && { ...current, draft }) }} />}
              <div className='flex flex-wrap gap-2'>
                <Button disabled={!canWrite || busy || Boolean(editor.readOnly) || (!dirty && Boolean(editor.revision))} onClick={() => void run(save)}>保存</Button>
                <Button variant='outline' disabled={busy} onClick={() => { if (canDiscard()) void run(() => load(editor.path)) }}>重新读取</Button>
                <Button variant='outline' disabled={busy || (!editor.revision && !editor.readOnly)} onClick={() => void run(download)}><Download className='size-4' aria-hidden='true' />签名下载</Button>
                <Button variant='destructive' disabled={!canWrite || busy || (!editor.revision && !editor.readOnly)} onClick={() => {
                  if (window.confirm('删除此文件将从当前会话的工作区移除文件，且无法恢复。确认删除？')) void run(async () => {
                    await workspaceFiles.delete(workspaceId, sessionId, editor.path)
                    setEditor(null)
                    await refresh()
                    setNotice('文件已删除。')
                  })
                }}>删除文件</Button>
              </div>
            </>}
          </section>
        </div>
        {!canWrite && root.isSuccess && <p className='text-xs text-muted-foreground'>当前为只读视图。保存、上传和删除需要会话写权限。</p>}
        <p aria-live='polite' className='min-h-4 text-sm'>{busy ? '正在处理文件…' : notice}</p>
        {error && <p role='alert' className='text-sm text-destructive'>{error}</p>}
      </DialogContent>
    </Dialog>
  </>
}
