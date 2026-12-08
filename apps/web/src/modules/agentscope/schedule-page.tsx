import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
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
import { Textarea } from '@/components/ui/textarea'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { AgentPagesNav } from './agent-pages-nav'
import { listCredentials } from './api/credentials'
import type { ScheduleView, ScheduleWrite } from './api/generated'
import {
  deleteSchedule,
  listSchedules,
  runSchedule,
  saveSchedule,
} from './api/resources'
import { listWorkflows } from './api/workbench'
import {
  ListPager,
  ListSkeleton,
  RequestError,
  useAgentPage,
} from './managed-page'
import { newAgentRequestId } from './request-id'
import { ResourceToggle, selectField } from './resources/resource-fields'

const schedulingErrors: Record<string, string> = {
  PREVIOUS_RUN_ACTIVE: '上一次任务尚未完成',
  CONFIGURATION_UNAVAILABLE: '流程或个人凭据不可用',
  EXECUTION_ACCESS_REVOKED: '工作空间执行权限已撤销',
}

export function SchedulesPage({
  workspaceId,
  page,
  onPage,
}: {
  workspaceId: string
  page: number
  onPage: (page: number) => void
}) {
  const access = useAgentPage(workspaceId, 'agent:execute')
  const queryClient = useQueryClient()
  const listPrefix = [...access.queryPrefix, 'schedules']
  const [editor, setEditor] = useState<ScheduleView | 'new'>()
  const [removeItem, setRemoveItem] = useState<ScheduleView>()
  const listing = useQuery({
    queryKey: [...listPrefix, workspaceId, page],
    queryFn: ({ signal }) => listSchedules(workspaceId, page, signal),
    enabled: access.canRead,
    retry: false,
    refetchInterval: 15000,
  })
  const reload = () =>
    void queryClient.invalidateQueries({ queryKey: listPrefix })
  const save = useMutation({
    mutationFn: (data: ScheduleWrite) =>
      saveSchedule(
        workspaceId,
        data,
        typeof editor === 'object' ? editor.id : undefined
      ),
    onSuccess: () => {
      setEditor(undefined)
      reload()
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteSchedule(workspaceId, id),
    onSuccess: () => {
      setRemoveItem(undefined)
      reload()
    },
  })
  const run = useMutation({
    mutationFn: (id: string) =>
      runSchedule(workspaceId, id, newAgentRequestId()),
    onSuccess: reload,
  })
  const openEditor = (value: typeof editor) => {
    save.reset()
    setEditor(value)
  }
  if (!access.canRead)
    return (
      <p className='rounded-lg border p-4 text-sm'>
        当前账号无权访问定时任务。
      </p>
    )
  return (
    <section className='grid gap-4'>
      <AgentPagesNav workspaceId={workspaceId} />
      <header className='flex flex-wrap items-center justify-between gap-3'>
        <h1 className='text-2xl font-semibold'>定时任务</h1>
        {access.canEdit && (
          <Button onClick={() => openEditor('new')}>
            <Plus aria-hidden='true' />
            新建定时任务
          </Button>
        )}
      </header>
      {run.error && <RequestError error={run.error} />}
      {run.isSuccess && (
        <p className='text-sm' role='status'>
          任务已进入运行队列。
        </p>
      )}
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
            创建单次或周期任务，按时运行已保存的智能体或流程。
          </p>
        )}
        {listing.data?.items.map((item) => (
          <div
            key={item.id}
            className='flex flex-wrap items-center justify-between gap-3 border-b p-4 last:border-b-0'
          >
            <div className='min-w-0 space-y-1'>
              <p className='font-medium break-words'>{item.title}</p>
              <p className='text-sm text-muted-foreground'>
                {item.interval_minutes
                  ? `每 ${item.interval_minutes} 分钟`
                  : '单次'}{' '}
                ·{' '}
                {item.next_run_at
                  ? `下次 ${new Date(item.next_run_at).toLocaleString()}`
                  : '暂无待执行计划'}
              </p>
              {item.last_error && (
                <p className='text-sm text-destructive'>
                  {schedulingErrors[item.last_error] ?? '派发失败'}
                </p>
              )}
            </div>
            <div className='flex flex-wrap gap-2'>
              {item.last_run_id && (
                <Button asChild variant='outline' size='sm'>
                  <Link
                    to='/w/$workspaceId/agents'
                    params={{ workspaceId }}
                    search={{ run: item.last_run_id }}
                  >
                    最近运行
                  </Link>
                </Button>
              )}
              {access.canEdit && (
                <>
                  <Button
                    variant='outline'
                    size='sm'
                    disabled={run.isPending}
                    onClick={() => run.mutate(item.id)}
                  >
                    立即运行
                  </Button>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => openEditor(item)}
                  >
                    编辑
                  </Button>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => {
                      remove.reset()
                      setRemoveItem(item)
                    }}
                  >
                    删除
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
        {listing.data && (
          <ListPager page={page} total={listing.data.total} onPage={onPage} />
        )}
      </div>
      <Dialog
        open={Boolean(editor)}
        onOpenChange={(open) => {
          if (!open && !save.isPending) setEditor(undefined)
        }}
      >
        <DialogContent className='max-h-[85vh] overflow-y-auto'>
          <DialogHeader>
            <DialogTitle>
              {editor === 'new' ? '新建定时任务' : '编辑定时任务'}
            </DialogTitle>
            <DialogDescription>
              选择要运行的流程和已保存的个人模型凭据。
            </DialogDescription>
          </DialogHeader>
          {editor && (
            <ScheduleEditor
              key={editor === 'new' ? editor : editor.id}
              workspaceId={workspaceId}
              queryPrefix={access.queryPrefix}
              item={editor === 'new' ? undefined : editor}
              saving={save.isPending}
              error={save.error}
              onSave={(draft) => save.mutate(draft)}
            />
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(removeItem)}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setRemoveItem(undefined)
        }}
        title='删除定时任务'
        desc={`移除「${removeItem?.title ?? ''}」的后续计划。`}
        destructive
        confirmText='确认删除'
        isLoading={remove.isPending}
        handleConfirm={() => {
          if (removeItem) remove.mutate(removeItem.id)
        }}
      >
        {remove.error && <RequestError error={remove.error} />}
      </ConfirmDialog>
    </section>
  )
}

function localDateInput(isoDate?: string) {
  const date = isoDate ? new Date(isoDate) : new Date(Date.now() + 300000)
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)
}

function ScheduleEditor({
  workspaceId,
  queryPrefix,
  item,
  saving,
  error,
  onSave,
}: {
  workspaceId: string
  queryPrefix: readonly unknown[]
  item?: ScheduleView
  saving: boolean
  error: unknown
  onSave: (draft: ScheduleWrite) => void
}) {
  const [title, setTitle] = useState(item?.title ?? '')
  const [definition, setDefinition] = useState(item?.definition_id ?? '')
  const [credential, setCredential] = useState(item?.credential_id ?? '')
  const [message, setMessage] = useState(item?.message ?? '')
  const [startsAt, setStartsAt] = useState(() =>
    localDateInput(item?.starts_at)
  )
  const [interval, setInterval] = useState(String(item?.interval_minutes ?? ''))
  const [enabled, setEnabled] = useState(item?.enabled ?? true)
  const [workflowPage, setWorkflowPage] = useState(1)
  const workflows = useQuery({
    queryKey: [...queryPrefix, 'schedule-workflows', workspaceId, workflowPage],
    queryFn: () => listWorkflows(workspaceId, workflowPage, undefined, 30),
  })
  const credentials = useQuery({
    queryKey: [...queryPrefix, 'credentials', workspaceId],
    queryFn: ({ signal }) => listCredentials(workspaceId, signal),
  })
  const valid = Boolean(
    title.trim() &&
    definition &&
    credential &&
    message.trim() &&
    startsAt &&
    !saving
  )
  return (
    <form
      className='grid gap-4'
      onSubmit={(event) => {
        event.preventDefault()
        if (valid)
          onSave({
            title,
            definition_id: definition,
            credential_id: credential,
            message,
            starts_at: new Date(startsAt).toISOString(),
            interval_minutes: interval ? Number(interval) : null,
            enabled,
          })
      }}
    >
      <label className='grid gap-2 text-sm font-medium'>
        名称
        <Input
          required
          maxLength={80}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <div>
        <label className='grid gap-2 text-sm font-medium'>
          智能体或流程
          <select
            className={selectField}
            required
            value={definition}
            onChange={(event) => setDefinition(event.target.value)}
          >
            <option value=''>选择流程</option>
            {definition &&
              !workflows.data?.items.some(
                (workflow) => workflow.id === definition
              ) && <option value={definition}>已选流程</option>}
            {workflows.data?.items.map((workflow) => (
              <option key={workflow.id} value={workflow.id}>
                {workflow.title}
              </option>
            ))}
          </select>
        </label>
        {workflows.data && (
          <ListPager
            page={workflowPage}
            pageSize={30}
            total={workflows.data.total}
            onPage={setWorkflowPage}
          />
        )}
        {workflows.isError && (
          <RequestError
            error={workflows.error}
            retry={() => void workflows.refetch()}
          />
        )}
      </div>
      <label className='grid gap-2 text-sm font-medium'>
        个人模型凭据
        <select
          className={selectField}
          required
          value={credential}
          onChange={(event) => setCredential(event.target.value)}
        >
          <option value=''>选择凭据</option>
          {credentials.data?.map((key) => (
            <option key={key.id} value={key.id}>
              {key.title}
            </option>
          ))}
        </select>
      </label>
      {credentials.data?.length === 0 && (
        <Button
          variant='outline'
          size='sm'
          className='justify-self-start'
          asChild
        >
          <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
            添加模型凭据
          </Link>
        </Button>
      )}
      {credentials.isError && (
        <RequestError
          error={credentials.error}
          retry={() => void credentials.refetch()}
        />
      )}
      <label className='grid gap-2 text-sm font-medium'>
        运行指令
        <Textarea
          required
          maxLength={16000}
          rows={3}
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />
      </label>
      <div className='grid gap-4 sm:grid-cols-2'>
        <label className='grid gap-2 text-sm font-medium'>
          开始时间（本地）
          <Input
            type='datetime-local'
            required
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
          />
        </label>
        <label className='grid gap-2 text-sm font-medium'>
          重复间隔（分钟）
          <Input
            type='number'
            min={1}
            max={525600}
            step={1}
            value={interval}
            placeholder='留空为单次'
            onChange={(event) => setInterval(event.target.value)}
          />
        </label>
      </div>
      <ResourceToggle
        checked={enabled}
        onChange={setEnabled}
        label='启用计划'
      />
      {Boolean(error) && <RequestError error={error} />}
      <DialogFooter>
        <Button type='submit' disabled={!valid}>
          {saving ? '正在保存…' : '保存'}
        </Button>
      </DialogFooter>
    </form>
  )
}
