import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { PermissionGuard } from '@/modules/platform/rbac/rbac-shared'
import { useHasPermission } from '@/modules/platform/rbac/use-has-permission'
import type {
  InboxBatchUpdate,
  InboxDetail,
  InboxMailbox,
  InboxPage,
  InboxSyncPage,
} from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { apiRequest } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

const route = '/_authenticated/system/$'
const api = '/mail/inbox'
const folders = { inbox: '收件箱', archive: '归档', trash: '回收站' } as const
const actions = {
  read: '标为已读',
  unread: '标为未读',
  star: '加星标',
  unstar: '取消星标',
  archive: '归档',
  unarchive: '取消归档',
  delete: '移到回收站',
  restore: '恢复',
} as const

export function readInboxSearch(input: Record<string, unknown>) {
  const date = (value: unknown) =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value))
      ? value
      : undefined
  return {
    keyword:
      typeof input.keyword === 'string'
        ? input.keyword.slice(0, 200)
        : undefined,
    folder:
      input.folder === 'archive' || input.folder === 'trash'
        ? input.folder
        : undefined,
    unread: input.unread === true || undefined,
    starred: input.starred === true || undefined,
    account:
      typeof input.account === 'string' &&
      /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(input.account)
        ? input.account
        : undefined,
    from: date(input.from),
    before: date(input.before),
    page:
      typeof input.page === 'number' &&
      Number.isSafeInteger(input.page) &&
      input.page > 1
        ? input.page
        : undefined,
  }
}

export function MailInboxPage() {
  return (
    <PermissionGuard permission='system:mail-inbox:list'>
      <Inbox />
    </PermissionGuard>
  )
}

function Inbox() {
  const search = useSearch({ from: route })
  const navigate = useNavigate()
  const user = useAuthStore((state) => state.user?.id)
  const tenant = useAuthStore((state) => state.tenantId)
  const canUpdate = useHasPermission('system:mail-inbox:update')
  const client = useQueryClient()
  const root = synapseQueryKey(user, tenant, null, 'mail-inbox')
  const [selection, setSelection] = useState<string[]>([])
  const [detailId, setDetailId] = useState<string>()
  const [showSync, setShowSync] = useState(false)
  const [syncPage, setSyncPage] = useState(1)
  const [announcement, setAnnouncement] = useState('')
  const [downloadError, setDownloadError] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string[]>([])
  const folder = search.folder ?? 'inbox'
  const page = search.page ?? 1

  const list = useQuery({
    queryKey: [...root, 'list', search],
    queryFn: () =>
      apiRequest<InboxPage>(api, {
        query: {
          page: search.page,
          keyword: search.keyword,
          folder: search.folder,
          unread: search.unread,
          starred: search.starred,
          account_id: search.account,
          received_from: search.from && search.from + 'T00:00:00Z',
          received_before: search.before && search.before + 'T00:00:00Z',
        },
      }),
  })
  const mailboxes = useQuery({
    queryKey: [...root, 'mailboxes'],
    queryFn: () => apiRequest<InboxMailbox[]>(`${api}/mailboxes`),
  })
  const detail = useQuery({
    queryKey: [...root, 'detail', detailId],
    queryFn: () => apiRequest<InboxDetail>(`${api}/${detailId}`),
    enabled: Boolean(detailId),
  })
  const sync = useQuery({
    queryKey: [...root, 'sync', search.account, syncPage],
    queryFn: () =>
      apiRequest<InboxSyncPage>(`${api}/synchronization`, {
        query: { page: syncPage, account_id: search.account },
      }),
    enabled: showSync,
  })
  const flags = useMutation({
    mutationFn: (payload: InboxBatchUpdate) =>
      apiRequest<{ updated: string[]; unavailable: string[] }>(`${api}/flags`, {
        method: 'PATCH',
        body: payload,
      }),
    onSuccess: async (result) => {
      setSelection((current) =>
        current.filter((id) => !result.updated.includes(id))
      )
      setAnnouncement(
        `已更新 ${result.updated.length} 封，${result.unavailable.length} 封无法更新。`
      )
      await client.invalidateQueries({ queryKey: root })
    },
    onError: () => setAnnouncement('更新失败，请重试。'),
  })
  const rows = list.data?.items ?? []
  const visibleSelected = selection.filter((id) =>
    rows.some((row) => row.id === id)
  )
  const commands: InboxBatchUpdate['action'][] =
    folder === 'trash'
      ? ['restore']
      : [
          'read',
          'unread',
          'star',
          'unstar',
          folder === 'archive' ? 'unarchive' : 'archive',
          'delete',
        ]

  function updateSearch(patch: Partial<typeof search>) {
    setSelection([])
    void navigate({
      to: '/system/$',
      params: { _splat: 'message-center/mail/inbox' },
      search: { ...search, page: undefined, ...patch },
    })
  }

  function dispatch(action: InboxBatchUpdate['action'], ids: string[]) {
    if (action === 'delete') {
      setConfirmDelete(ids)
      return
    }
    setAnnouncement('')
    flags.mutate({ ids, action })
  }

  async function download(
    mailId: string,
    attachmentId: string,
    filename: string
  ) {
    setDownloadError(false)
    try {
      const blob = await apiRequest<Blob>(
        `${api}/${mailId}/attachments/${attachmentId}`,
        { responseType: 'blob' }
      )
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setDownloadError(true)
    }
  }

  return (
    <main className='space-y-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h1 className='text-2xl font-semibold'>收件箱</h1>
        <Button variant='outline' onClick={() => setShowSync(true)}>
          同步记录
        </Button>
      </div>
      <div className='flex flex-wrap items-center gap-3'>
        <Input
          className='w-full sm:w-80'
          aria-label='搜索邮件'
          placeholder='搜索主题、地址或正文'
          maxLength={200}
          value={search.keyword ?? ''}
          onChange={(event) =>
            updateSearch({ keyword: event.target.value || undefined })
          }
        />
        <label className='flex items-center gap-2'>
          邮箱
          <select
            aria-label='邮箱'
            className='rounded border bg-background p-2'
            value={search.account ?? ''}
            onChange={(event) => {
              setSyncPage(1)
              updateSearch({ account: event.target.value || undefined })
            }}
          >
            <option value=''>所有邮箱</option>
            {mailboxes.data?.map((mailbox) => (
              <option key={mailbox.id} value={mailbox.id}>
                {mailbox.name}
              </option>
            ))}
          </select>
        </label>
        <label className='flex items-center gap-2'>
          开始时间（UTC）
          <Input
            type='date'
            value={search.from ?? ''}
            onChange={(event) =>
              updateSearch({ from: event.target.value || undefined })
            }
          />
        </label>
        <label className='flex items-center gap-2'>
          截止时间（UTC，不含当天）
          <Input
            type='date'
            value={search.before ?? ''}
            onChange={(event) =>
              updateSearch({ before: event.target.value || undefined })
            }
          />
        </label>
        <label className='flex items-center gap-2'>
          文件夹
          <select
            aria-label='文件夹'
            value={folder}
            className='rounded border bg-background p-2'
            onChange={(event) => {
              const next = event.target.value
              updateSearch({
                folder:
                  next === 'archive' || next === 'trash' ? next : undefined,
              })
            }}
          >
            {Object.entries(folders).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className='flex items-center gap-2'>
          <input
            type='checkbox'
            checked={search.unread ?? false}
            onChange={(event) =>
              updateSearch({ unread: event.target.checked || undefined })
            }
          />
          仅未读
        </label>
        <label className='flex items-center gap-2'>
          <input
            type='checkbox'
            checked={search.starred ?? false}
            onChange={(event) =>
              updateSearch({ starred: event.target.checked || undefined })
            }
          />
          仅星标
        </label>
      </div>
      <p role='status'>{announcement}</p>
      {list.isPending && <p>正在加载邮件…</p>}
      {list.isError && (
        <Button onClick={() => void list.refetch()}>加载失败，重试</Button>
      )}
      {list.isSuccess && !rows.length && <p>没有符合条件的邮件。</p>}
      {canUpdate && rows.length > 0 && (
        <div className='flex flex-wrap items-center gap-2'>
          <label className='flex items-center gap-2'>
            <input
              type='checkbox'
              checked={visibleSelected.length === rows.length}
              onChange={(event) =>
                setSelection(
                  event.target.checked ? rows.map((row) => row.id) : []
                )
              }
            />
            选择本页
          </label>
          {commands.map((action) => (
            <Button
              key={action}
              size='sm'
              variant='outline'
              disabled={!visibleSelected.length || flags.isPending}
              onClick={() => dispatch(action, visibleSelected)}
            >
              {actions[action]}
            </Button>
          ))}
        </div>
      )}
      <ul className='divide-y rounded-md border'>
        {rows.map((row) => (
          <li key={row.id} className='flex items-center gap-3 p-3'>
            {canUpdate && (
              <input
                type='checkbox'
                aria-label={`选择 ${row.subject}`}
                checked={visibleSelected.includes(row.id)}
                onChange={(event) =>
                  setSelection(
                    event.target.checked
                      ? [...visibleSelected, row.id]
                      : visibleSelected.filter((id) => id !== row.id)
                  )
                }
              />
            )}
            <button
              type='button'
              className='min-w-0 flex-1 text-start'
              onClick={() => {
                setDownloadError(false)
                setDetailId(row.id)
              }}
            >
              <span
                className={`block truncate ${row.read ? '' : 'font-semibold'}`}
              >
                {row.starred && '★ '}
                {row.subject || '无主题'}
              </span>
              <span className='block truncate text-sm text-muted-foreground'>
                {row.sender} · {new Date(row.received_at).toLocaleString()}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {(list.data?.total ?? 0) > 0 && (
        <div className='flex items-center gap-3'>
          <Button
            variant='outline'
            disabled={page === 1}
            onClick={() =>
              updateSearch({ page: page > 2 ? page - 1 : undefined })
            }
          >
            上一页
          </Button>
          <span>
            第 {page} 页，共 {list.data?.total} 封
          </span>
          <Button
            variant='outline'
            disabled={
              page * (list.data?.page_size ?? 20) >= (list.data?.total ?? 0)
            }
            onClick={() => updateSearch({ page: page + 1 })}
          >
            下一页
          </Button>
        </div>
      )}
      <Dialog
        open={Boolean(detailId)}
        onOpenChange={(open) => {
          if (!open) setDetailId(undefined)
        }}
      >
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-2xl'>
          <DialogTitle>{detail.data?.subject || '邮件详情'}</DialogTitle>
          {detail.isPending && <p>正在加载邮件…</p>}
          {detail.isError && (
            <Button onClick={() => void detail.refetch()}>
              加载失败，重试
            </Button>
          )}
          {detail.data && (
            <>
              <p>发件人 {detail.data.sender}</p>
              <p>收件人 {detail.data.recipients}</p>
              <pre className='font-sans break-words whitespace-pre-wrap'>
                {detail.data.body || '无纯文本正文'}
              </pre>
              {detail.data.attachments.map((attachment) => (
                <Button
                  key={attachment.id}
                  variant='outline'
                  className='justify-start'
                  onClick={() =>
                    void download(
                      detail.data!.id,
                      attachment.id,
                      attachment.filename
                    )
                  }
                >
                  下载 {attachment.filename}
                </Button>
              ))}
              {downloadError && <p role='alert'>附件下载失败，请重试。</p>}
              {canUpdate && (
                <div className='flex flex-wrap gap-2'>
                  {commands.map((action) => (
                    <Button
                      key={action}
                      variant='outline'
                      size='sm'
                      disabled={flags.isPending}
                      onClick={() => dispatch(action, [detail.data!.id])}
                    >
                      {actions[action]}
                    </Button>
                  ))}
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={confirmDelete.length > 0}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete([])
        }}
      >
        <DialogContent>
          <DialogTitle>移到回收站</DialogTitle>
          <p>将 {confirmDelete.length} 封邮件移到回收站？</p>
          <Button
            variant='destructive'
            onClick={() => {
              flags.mutate({ ids: confirmDelete, action: 'delete' })
              setConfirmDelete([])
              setDetailId(undefined)
            }}
          >
            确认移动
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={showSync} onOpenChange={setShowSync}>
        <DialogContent className='max-h-[90vh] overflow-y-auto'>
          <DialogTitle>同步记录</DialogTitle>
          {sync.isPending && <p>正在加载记录…</p>}
          {sync.isError && (
            <Button onClick={() => void sync.refetch()}>加载失败，重试</Button>
          )}
          {sync.isSuccess && !sync.data.items.length && <p>暂无同步记录。</p>}
          <ul className='space-y-2'>
            {sync.data?.items.map((record) => (
              <li key={record.id}>
                {new Date(record.recorded_at).toLocaleString()} ·{' '}
                {record.status === 'error' ? '失败' : '已同步'} · 接收{' '}
                {record.imported} 封 · 跳过 {record.skipped} 封
              </li>
            ))}
          </ul>
          <div className='flex gap-2'>
            <Button
              variant='outline'
              disabled={syncPage <= 1}
              onClick={() => setSyncPage(syncPage - 1)}
            >
              上一页
            </Button>
            <Button
              variant='outline'
              disabled={
                syncPage * (sync.data?.page_size ?? 20) >=
                (sync.data?.total ?? 0)
              }
              onClick={() => setSyncPage(syncPage + 1)}
            >
              下一页
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  )
}
