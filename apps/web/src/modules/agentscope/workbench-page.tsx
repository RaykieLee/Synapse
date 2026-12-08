import { useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  History,
  ListTree,
  Play,
  Plus,
  Settings2,
} from 'lucide-react'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { AgentPagesNav } from './agent-pages-nav'
import {
  hasGatewayAuthorization,
  type GatewayAuthorization,
} from './api/credentials'
import type { WorkflowView, WorkflowWrite } from './api/generated'
import {
  deleteWorkflow,
  listRuns,
  listWorkflows,
  saveWorkflow,
  startRun,
} from './api/workbench'
import { CredentialField } from './credential-field'
import { newAgentRequestId } from './request-id'
import { RunPanel, runStatusLabels } from './run-panel'
import {
  kindHelp,
  kindLabels,
  WorkflowEditor,
  type WorkflowKind,
} from './workflow-editor'

export interface WorkbenchSearch {
  workflows?: number
  history?: number
  run?: string
}

function agentErrorMessage(error: Error, fallback: string) {
  if (error instanceof ApiError) {
    if (error.status === 403) return '当前角色没有这项操作的权限。'
    if (error.status === 422) return '请检查必填项、名称是否重复以及尝试次数。'
    if (error.status === 503) return '智能体模块暂不可用。'
  }
  return fallback
}

function Pager({
  page,
  total,
  onChange,
}: {
  page: number
  total: number
  onChange: (page: number) => void
}) {
  if (total <= 10 && page === 1) return null
  return (
    <div className='flex items-center justify-between border-t p-2'>
      <Button
        variant='ghost'
        size='icon'
        aria-label='上一页'
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
      >
        <ChevronLeft />
      </Button>
      <span className='text-sm text-muted-foreground'>
        {page} / {Math.max(1, Math.ceil(total / 10))}
      </span>
      <Button
        variant='ghost'
        size='icon'
        aria-label='下一页'
        disabled={page * 10 >= total}
        onClick={() => onChange(page + 1)}
      >
        <ChevronRight />
      </Button>
    </div>
  )
}

export function AgentWorkbench({
  workspaceId,
  search,
  onSearch,
  kind,
}: {
  workspaceId: string
  search: WorkbenchSearch
  onSearch: (search: WorkbenchSearch) => void
  kind?: WorkflowKind
}) {
  const queryClient = useQueryClient()
  const user = useAuthStore((state) => state.user)
  const tenantId = useAuthStore((state) => state.tenantId)
  const workspace = useActiveWorkspace()
  const permissions = useContextStore((state) => state.permissions)
  const authorized = (permission: string) =>
    hasPermission(permissions, permission, Boolean(user?.is_superuser))
  const canRead = authorized('agent:read')
  const workspaceWritable =
    workspace?.status === 'active' && workspace.my_role !== 'viewer'
  const canConfigure = workspaceWritable && authorized('agent:configure')
  const canExecute = workspaceWritable && authorized('agent:execute')
  const workflowPage = search.workflows ?? 1
  const historyPage = search.history ?? 1
  const [tab, setTab] = useState<'workflows' | 'runs'>(
    search.run ? 'runs' : 'workflows'
  )
  const [definitionId, setDefinitionId] = useState<string>()
  const [editor, setEditor] = useState<WorkflowView | 'new'>()
  const [message, setMessage] = useState('')
  const [authorization, setAuthorization] = useState<GatewayAuthorization>({
    gateway_key: '',
  })
  const [deletePending, setDeletePending] = useState(false)
  const idempotency = useRef<{
    key: string
    message: string
    definition: string
  } | null>(null)
  const queryPrefix = synapseQueryKey(
    user?.id,
    tenantId,
    workspaceId,
    'agentscope'
  )

  const workflows = useQuery({
    queryKey: [...queryPrefix, 'workflows', workspaceId, workflowPage, kind],
    queryFn: () => listWorkflows(workspaceId, workflowPage, kind),
    enabled: canRead,
  })
  const runs = useQuery({
    queryKey: [...queryPrefix, 'runs', workspaceId, historyPage, kind],
    queryFn: () => listRuns(workspaceId, historyPage, kind),
    enabled: canRead && tab === 'runs',
    refetchInterval: tab === 'runs' ? 5000 : false,
  })
  const currentDefinition = workflows.data?.items.find(
    (item) => item.id === definitionId
  )
  const canEdit = Boolean(
    canConfigure &&
    currentDefinition &&
    (currentDefinition.owner_id === user?.id ||
      workspace?.my_role === 'owner' ||
      workspace?.my_role === 'admin')
  )

  const edit = useMutation({
    mutationFn: (body: WorkflowWrite) =>
      saveWorkflow(
        workspaceId,
        body,
        editor === 'new' ? undefined : editor?.id
      ),
    onSuccess: (saved) => {
      setEditor(undefined)
      setDefinitionId(saved.id)
      onSearch({ ...search, workflows: 1, run: undefined })
      setTab('workflows')
      void queryClient.invalidateQueries({
        queryKey: [...queryPrefix, 'workflows'],
      })
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => deleteWorkflow(workspaceId, id),
    onSuccess: () => {
      setDeletePending(false)
      setDefinitionId(undefined)
      void queryClient.invalidateQueries({
        queryKey: [...queryPrefix, 'workflows'],
      })
    },
  })
  const launch = useMutation({
    mutationFn: (definition: WorkflowView) => {
      const task = message.trim()
      if (
        idempotency.current?.message !== task ||
        idempotency.current.definition !== definition.id
      ) {
        idempotency.current = {
          key: newAgentRequestId(),
          message: task,
          definition: definition.id,
        }
      }
      return startRun(workspaceId, {
        definition_id: definition.id,
        request_id: idempotency.current.key,
        message: task,
        ...authorization,
      })
    },
    onSuccess: (snapshot) => {
      idempotency.current = null
      setMessage('')
      setTab('runs')
      onSearch({ ...search, run: snapshot.id, history: 1 })
      queryClient.setQueryData(
        [...queryPrefix, 'run', workspaceId, snapshot.id],
        snapshot
      )
      void queryClient.invalidateQueries({ queryKey: [...queryPrefix, 'runs'] })
    },
  })

  function openEditor(definition: WorkflowView | 'new') {
    edit.reset()
    setEditor(definition)
  }

  function launchCurrent(event: FormEvent) {
    event.preventDefault()
    if (
      canExecute &&
      currentDefinition &&
      message.trim() &&
      hasGatewayAuthorization(authorization)
    )
      launch.mutate(currentDefinition)
  }

  if (!canRead)
    return (
      <p className='rounded-lg border p-5 text-sm text-muted-foreground'>
        当前账号无权访问智能体工作台。
      </p>
    )
  if (
    workflows.isError &&
    workflows.error instanceof ApiError &&
    [403, 404, 503].includes(workflows.error.status)
  ) {
    return (
      <div className='grid gap-3 rounded-lg border p-5' role='alert'>
        <p className='text-sm'>
          {agentErrorMessage(workflows.error, '智能体模块未在此租户启用。')}
        </p>
        <Button
          variant='outline'
          className='justify-self-start'
          onClick={() => void workflows.refetch()}
        >
          刷新
        </Button>
      </div>
    )
  }

  const activeList = tab === 'workflows' ? workflows : runs
  const title =
    kind === 'chat'
      ? '智能体'
      : kind === 'sop'
        ? '标准作业流程'
        : '智能体工作台'
  return (
    <section className='grid gap-5' aria-label={title}>
      <AgentPagesNav workspaceId={workspaceId} />
      <header className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex items-center gap-3'>
          <div className='grid size-9 place-items-center rounded-lg bg-primary/10 text-primary'>
            <Bot className='size-5' aria-hidden='true' />
          </div>
          <h1 className='text-2xl font-semibold tracking-tight'>{title}</h1>
        </div>
        {canConfigure && (
          <Button onClick={() => openEditor('new')}>
            <Plus aria-hidden='true' />
            {kind === 'chat'
              ? '新建智能体'
              : kind === 'sop'
                ? '新建 SOP'
                : '新建流程'}
          </Button>
        )}
      </header>
      <div className='grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]'>
        <aside
          className='self-start rounded-lg border bg-card'
          aria-label='流程与运行'
        >
          <div className='grid grid-cols-2 gap-1 border-b p-2'>
            <Button
              variant={tab === 'workflows' ? 'secondary' : 'ghost'}
              aria-pressed={tab === 'workflows'}
              onClick={() => {
                setTab('workflows')
                onSearch({ ...search, run: undefined })
              }}
            >
              <ListTree aria-hidden='true' />
              流程
            </Button>
            <Button
              variant={tab === 'runs' ? 'secondary' : 'ghost'}
              aria-pressed={tab === 'runs'}
              onClick={() => setTab('runs')}
            >
              <History aria-hidden='true' />
              我的运行
            </Button>
          </div>
          {activeList.isPending && (
            <p className='p-4 text-sm text-muted-foreground'>正在加载…</p>
          )}
          {activeList.isError && (
            <div className='grid gap-2 p-4' role='alert'>
              <p className='text-sm'>列表加载失败。</p>
              <Button
                variant='outline'
                onClick={() => void activeList.refetch()}
              >
                重试
              </Button>
            </div>
          )}
          {tab === 'workflows' && !workflows.isError && workflows.data && (
            <>
              {workflows.data.items.length === 0 && (
                <p className='p-4 text-sm text-muted-foreground'>
                  此空间暂无流程。
                </p>
              )}
              {workflows.data.items.map((workflow) => (
                <button
                  key={workflow.id}
                  type='button'
                  className={cn(
                    'grid w-full gap-1 border-b px-4 py-3 text-left hover:bg-muted',
                    definitionId === workflow.id && 'bg-muted'
                  )}
                  aria-pressed={definitionId === workflow.id}
                  onClick={() => {
                    setDefinitionId(workflow.id)
                    setDeletePending(false)
                    launch.reset()
                    remove.reset()
                    onSearch({ ...search, run: undefined })
                  }}
                >
                  <span className='text-sm font-medium break-words'>
                    {workflow.title}
                  </span>
                  <span className='text-sm text-muted-foreground'>
                    {kindLabels[workflow.workflow.kind]}
                  </span>
                </button>
              ))}
              <Pager
                page={workflowPage}
                total={workflows.data.total}
                onChange={(workflows) => onSearch({ ...search, workflows })}
              />
            </>
          )}
          {tab === 'runs' && !runs.isError && runs.data && (
            <>
              {runs.data.items.length === 0 && (
                <p className='p-4 text-sm text-muted-foreground'>
                  你还没有发起运行。
                </p>
              )}
              {runs.data.items.map((run) => (
                <button
                  key={run.id}
                  type='button'
                  className={cn(
                    'grid w-full gap-1 border-b px-4 py-3 text-left hover:bg-muted',
                    search.run === run.id && 'bg-muted'
                  )}
                  aria-pressed={search.run === run.id}
                  onClick={() => onSearch({ ...search, run: run.id })}
                >
                  <span className='text-sm font-medium break-words'>
                    {run.title}
                  </span>
                  <span className='text-sm text-muted-foreground'>
                    {runStatusLabels[run.status]} ·{' '}
                    {new Date(run.created_at).toLocaleString('zh-CN')}
                  </span>
                </button>
              ))}
              <Pager
                page={historyPage}
                total={runs.data.total}
                onChange={(history) => onSearch({ ...search, history })}
              />
            </>
          )}
        </aside>
        <div className='grid min-w-0 content-start gap-4 rounded-lg border bg-card p-4 sm:p-5'>
          {((tab === 'runs' && search.run) ||
            (tab === 'workflows' && currentDefinition)) &&
            canExecute && (
              <CredentialField
                workspaceId={workspaceId}
                queryPrefix={queryPrefix}
                value={authorization}
                onChange={setAuthorization}
              />
            )}
          {tab === 'runs' && search.run ? (
            <RunPanel
              key={search.run}
              workspaceId={workspaceId}
              runId={search.run}
              queryPrefix={queryPrefix}
              authorization={authorization}
              canExecute={Boolean(canExecute)}
            />
          ) : tab === 'workflows' && currentDefinition && !workflows.isError ? (
            <article className='grid gap-4'>
              <header className='flex flex-wrap items-start justify-between gap-3'>
                <div className='grid gap-2'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <h2 className='text-lg font-semibold'>
                      {currentDefinition.title}
                    </h2>
                    <Badge variant='outline'>
                      {kindLabels[currentDefinition.workflow.kind]}
                    </Badge>
                  </div>
                  <p className='text-sm text-muted-foreground'>
                    {kindHelp[currentDefinition.workflow.kind]}
                  </p>
                  <p className='text-sm break-words'>
                    模型路由{' '}
                    <span className='font-mono text-muted-foreground'>
                      {currentDefinition.model_route}
                    </span>
                  </p>
                </div>
                {canEdit && (
                  <Button
                    variant='outline'
                    onClick={() => openEditor(currentDefinition)}
                  >
                    <Settings2 aria-hidden='true' />
                    编辑
                  </Button>
                )}
              </header>
              {currentDefinition.workflow.kind === 'sop' && (
                <ol className='grid gap-2 text-sm'>
                  {currentDefinition.workflow.steps.map((step) => (
                    <li className='border-l-2 pl-3' key={step.title}>
                      {step.title}
                    </li>
                  ))}
                </ol>
              )}
              {canExecute ? (
                <form className='grid gap-3' onSubmit={launchCurrent}>
                  <label className='grid gap-2 text-sm'>
                    任务输入
                    <Textarea
                      required
                      value={message}
                      maxLength={16000}
                      rows={5}
                      onChange={(event) => setMessage(event.target.value)}
                      placeholder='描述任务、输入材料和期望输出'
                    />
                  </label>
                  {launch.error && (
                    <p role='alert' className='text-sm text-destructive'>
                      {agentErrorMessage(launch.error, '提交失败，可以重试。')}
                    </p>
                  )}
                  <Button
                    className='justify-self-start'
                    disabled={
                      launch.isPending ||
                      !message.trim() ||
                      !hasGatewayAuthorization(authorization)
                    }
                  >
                    <Play aria-hidden='true' />
                    {launch.isPending ? '提交中…' : '运行流程'}
                  </Button>
                </form>
              ) : (
                <p className='text-sm text-muted-foreground'>
                  当前账号或空间状态仅允许查看。
                </p>
              )}
              {canEdit && (
                <div className='flex flex-wrap items-center gap-2 border-t pt-3'>
                  {deletePending ? (
                    <>
                      <span className='text-sm text-muted-foreground'>
                        删除流程后，已产生的运行记录仍可查看。
                      </span>
                      <Button
                        variant='destructive'
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(currentDefinition.id)}
                      >
                        确认删除
                      </Button>
                      <Button
                        variant='outline'
                        disabled={remove.isPending}
                        onClick={() => setDeletePending(false)}
                      >
                        返回
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant='ghost'
                      onClick={() => setDeletePending(true)}
                    >
                      删除流程
                    </Button>
                  )}
                  {remove.error && (
                    <p role='alert' className='text-sm text-destructive'>
                      {agentErrorMessage(remove.error, '删除失败，请重试。')}
                    </p>
                  )}
                </div>
              )}
            </article>
          ) : (
            <div className='grid min-h-48 place-items-center text-center text-sm text-muted-foreground'>
              {tab === 'runs'
                ? '选择一条运行查看进度和结果。'
                : '选择一个流程查看配置并发起运行。'}
            </div>
          )}
        </div>
      </div>
      {editor && (
        <WorkflowEditor
          initial={editor === 'new' ? undefined : editor}
          fixedKind={kind}
          busy={edit.isPending}
          error={
            edit.error
              ? agentErrorMessage(edit.error, '保存失败，请重试。')
              : undefined
          }
          onClose={() => setEditor(undefined)}
          onSave={(value) => edit.mutate(value)}
        />
      )}
    </section>
  )
}
