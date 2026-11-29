import * as React from 'react'
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Bot,
  Loader2,
  Mic,
  MicOff,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  Settings2,
  Square,
  Trash2,
} from 'lucide-react'
import { downloadAttachment, listAttachments } from '@/api/attachments'
import { useAuthStore } from '@/stores/auth-store'
import { useLocaleText } from '@/lib/i18n'
import { queryKeys, workspaceQueryScope } from '@/lib/query-keys'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DetailDialog } from '@/components/detail-dialog'
import { LocalizedNativeSelect } from '@/components/localized-native-select'
import { LocalizedText } from '@/components/localized-text'
import { useWorkspace } from '@/features/workspaces/context'
import type { Workspace } from '@/features/workspaces/types'
import {
  agentScopePath,
  agentScopeRequest,
  agentScopeStreamUrl,
  ApiProblem,
  workspaceHeaders,
} from './api'
import { MessageBubble, type ChatMessage } from './components/message-bubble'
import { SessionConfigPanel } from './components/session-config-panel'
import { useRealtimeVoice } from './use-realtime-voice'
import type { SessionConfigPatch, SessionConfigView } from './types'
import {
  MAX_CHAT_ATTACHMENT_BYTES,
  MAX_EXTERNAL_RESULT_CHARS,
  createSessionMachineState,
  redactToolText,
  scopeSessionMachineAction,
  sessionMachineReducer,
  sessionStreamEventKey,
  summarizeToolArguments,
  summarizeToolResult,
  type ChatSessionStatus as SessionStatus,
  type PendingConfirmation,
  type PendingExternalResult,
  type ScopedSessionMachineAction,
  type SessionMachineScope,
  type SessionStreamEvent as StreamEvent,
  type ToolExecution,
} from './session-state'

type AgentView = { id: string; data: { name: string }; editable: boolean }
type AgentList = { agents: AgentView[]; total: number }
type SessionView = {
  session: {
    id: string
    agent_id: string
    user_id: string
    origin: { type: string }
    team_id: string | null
    created_at?: string
    updated_at?: string
    config: SessionConfigView
    state: { permission_context?: { mode?: string } }
  }
  is_running: boolean
  status: SessionStatus
  team?: TeamDetail | null
}
type TeamDetail = {
  team: {
    id: string
    session_id: string
    data: {
      name: string
      description?: string
      members?: Array<{ agent_id: string; session_id: string; role?: string }>
    }
  }
  leader_agent: { id: string; data: { name: string } } | null
  members: Array<{
    agent: { id: string; data: { name: string } }
    session_id: string | null
  }>
}
type AgentTask = {
  id: string
  subject: string
  description?: string
  state: 'pending' | 'in_progress' | 'completed'
  owner?: string | null
}
type SessionList = { sessions: SessionView[]; total: number }
type SessionMutation = { name: string; permissionMode: string }

const headers = workspaceHeaders
const aiPath = agentScopePath
const permissionModes = [
  'default',
  'accept_edits',
  'explore',
  'bypass',
  'dont_ask',
] as const

function formatError(error: unknown): string {
  if (error instanceof ApiProblem) {
    if (error.status === 403) return '当前 Workspace 成员没有此操作权限。'
    if (error.status === 404)
      return '会话或智能体不存在，或不属于当前 Workspace。'
    if (error.status === 409)
      return '会话正在运行或 Workspace 权限已变化，请稍后重试。'
  }
  return error instanceof Error ? error.message : '操作失败，请重试。'
}

const statusLabel: Record<SessionStatus, string> = {
  running: '运行中',
  idle: '空闲',
  awaiting_permission: '等待授权',
  awaiting_external_result: '等待外部结果',
}
const emptyAgents: AgentView[] = []
const emptySessions: SessionView[] = []

export function AgentScopeChatPage() {
  const { workspace, actorId } = useWorkspace()
  return (
    <WorkspaceSessionsContent
      key={`${actorId}:${workspace.tenant_id}:${workspace.workspace_id}`}
      workspace={workspace}
      actorId={actorId}
    />
  )
}

function WorkspaceSessionsContent({
  workspace,
  actorId,
}: {
  workspace: Workspace
  actorId: string
}) {
  const client = useQueryClient()
  const [agentId, setAgentId] = React.useState('')
  const [sessionId, setSessionId] = React.useState<string | null>(null)
  const [editor, setEditor] = React.useState<'create' | 'edit' | null>(null)
  const [deleteTarget, setDeleteTarget] = React.useState<{
    id: string
    name: string
  } | null>(null)
  const [draftName, setDraftName] = React.useState('')
  const [draftPermission, setDraftPermission] = React.useState('default')
  const [formError, setFormError] = React.useState('')
  const canWrite = workspace.status === 'active'
  const queryScope = React.useMemo(
    () => workspaceQueryScope(actorId, workspace),
    [actorId, workspace.tenant_id, workspace.workspace_id, workspace.membership_version]
  )
  const agentsKey = queryKeys.agentscope.query(queryScope, ['chat', 'agents'])
  const sessionListKey = React.useMemo(
    () =>
      queryKeys.agentscope.query(queryScope, ['chat', 'sessions'], {
        agentId,
        workspaceId: workspace.workspace_id,
      }),
    [queryScope, agentId, workspace.workspace_id]
  )

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- queryScope already encodes tenant/workspace/membershipVersion
  const agents = useQuery({
    queryKey: agentsKey,
    queryFn: () =>
      agentScopeRequest<AgentList>(`${aiPath}/agent/`, {
        headers: headers(workspace),
      }),
  })
  const availableAgents = agents.data?.agents ?? emptyAgents
  const selectedAgent =
    availableAgents.find((agent) => agent.id === agentId) ?? null

  if (
    agents.data &&
    (!agentId || !availableAgents.some((agent) => agent.id === agentId))
  ) {
    const nextAgentId = availableAgents[0]?.id ?? ''
    if (nextAgentId !== agentId) {
      setAgentId(nextAgentId)
      setSessionId(null)
    }
  }

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- queryScope already encodes tenant/workspace/membershipVersion
  const sessions = useQuery({
    queryKey: sessionListKey,
    queryFn: () =>
      agentScopeRequest<SessionList>(
        `${aiPath}/sessions/?agent_id=${encodeURIComponent(agentId)}`,
        { headers: headers(workspace) }
      ),
    enabled: Boolean(agentId),
    refetchInterval: (query) =>
      query.state.data?.sessions.some((entry) => entry.status === 'running')
        ? 3000
        : sessionId
          ? 3000
          : false,
  })
  const entries = sessions.data?.sessions ?? emptySessions
  const selected =
    entries.find((entry) => entry.session.id === sessionId) ?? null

  if (
    sessions.data &&
    sessionId &&
    !entries.some((entry) => entry.session.id === sessionId)
  ) {
    setSessionId(null)
  }

  const refresh = async () => {
    await client.invalidateQueries({ queryKey: sessionListKey })
  }
  const createSession = useMutation({
    mutationFn: (name: string) =>
      agentScopeRequest<{ session_id: string }>(`${aiPath}/sessions/`, {
        method: 'POST',
        headers: headers(workspace),
        body: JSON.stringify({
          agent_id: agentId,
          ...(name.trim() ? { name: name.trim() } : {}),
        }),
      }),
    onSuccess: async ({ session_id }) => {
      await refresh()
      setSessionId(session_id)
      setEditor(null)
      setFormError('')
    },
  })
  const updateSession = useMutation({
    mutationFn: ({ id, value }: { id: string; value: SessionMutation }) =>
      agentScopeRequest(
        `${aiPath}/sessions/${encodeURIComponent(id)}?agent_id=${encodeURIComponent(agentId)}`,
        {
          method: 'PATCH',
          headers: headers(workspace),
          body: JSON.stringify({
            name: value.name.trim(),
            permission_mode: value.permissionMode,
          }),
        }
      ),
    onSuccess: async () => {
      await refresh()
      setEditor(null)
      setFormError('')
    },
  })
  const deleteSession = useMutation({
    mutationFn: (id: string) =>
      agentScopeRequest<void>(
        `${aiPath}/sessions/${encodeURIComponent(id)}?agent_id=${encodeURIComponent(agentId)}`,
        { method: 'DELETE', headers: headers(workspace) }
      ),
    onSuccess: async (_, id) => {
      setSessionId((current) => (current === id ? null : current))
      await refresh()
    },
  })

  const updateSessionConfig = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: SessionConfigPatch }) =>
      agentScopeRequest(
        `${aiPath}/sessions/${encodeURIComponent(id)}?agent_id=${encodeURIComponent(agentId)}`,
        {
          method: 'PATCH',
          headers: headers(workspace),
          body: JSON.stringify(patch),
        }
      ),
    onSuccess: async () => {
      await refresh()
    },
  })

  const openCreate = () => {
    createSession.reset()
    updateSession.reset()
    setDraftName('')
    setDraftPermission('default')
    setFormError('')
    setEditor('create')
  }
  const openEdit = () => {
    if (!selected) return
    createSession.reset()
    updateSession.reset()
    setDraftName(selected.session.config.name ?? '')
    const mode = selected.session.state.permission_context?.mode ?? 'default'
    setDraftPermission(
      permissionModes.includes(mode as (typeof permissionModes)[number])
        ? mode
        : 'default'
    )
    setFormError('')
    setEditor('edit')
  }
  const submit = () => {
    setFormError('')
    if (!draftName.trim() && editor === 'edit') {
      setFormError('会话名称不能为空。')
      return
    }
    if (editor === 'create') createSession.mutate(draftName)
    else if (selected)
      updateSession.mutate({
        id: selected.session.id,
        value: { name: draftName, permissionMode: draftPermission },
      })
  }
  const mutationError = createSession.error ?? updateSession.error
  const selectedIsUserSession =
    selected?.session.origin.type === 'user' && !selected.session.team_id

  return (
    <main className='space-y-6 p-6'>
      <header className='flex flex-wrap items-start justify-between gap-4'>
        <div>
          <p className='mt-3 text-sm text-muted-foreground'>
            <LocalizedText text={'Workspace · '} />
            {workspace.name}
          </p>
          <h1 className='mt-1 text-2xl font-semibold'>
            <LocalizedText text={'会话管理'} />
          </h1>
          <p className='mt-1 text-sm text-muted-foreground'>
            <LocalizedText
              text={
                '按智能体查看、创建和管理当前 Workspace 中的会话，并在此收发消息。'
              }
            />
          </p>
        </div>
        <Link
          to='/w/$workspaceId/agents'
          params={{ workspaceId: workspace.workspace_id }}
        >
          <Button variant='outline'>
            <Bot className='mr-2 size-4' />
            <LocalizedText text={'智能体管理'} />
          </Button>
        </Link>
      </header>

      {workspace.status !== 'active' && (
        <Alert>
          <AlertDescription>
            <LocalizedText
              text={'此 Workspace 已归档，当前不能读取或修改会话。'}
            />
          </AlertDescription>
        </Alert>
      )}
      {agents.isError && (
        <Alert variant='destructive'>
          <AlertDescription>{formatError(agents.error)}</AlertDescription>
        </Alert>
      )}
      {sessions.isError && (
        <Alert variant='destructive'>
          <AlertDescription>{formatError(sessions.error)}</AlertDescription>
        </Alert>
      )}
      {deleteSession.isError && (
        <Alert variant='destructive'>
          <AlertDescription>
            {formatError(deleteSession.error)}
          </AlertDescription>
        </Alert>
      )}

      <section className='flex flex-wrap items-end justify-between gap-4 rounded-xl border bg-card p-5'>
        <div className='min-w-64 space-y-2'>
          <Label htmlFor='sessions-agent-select'>
            <LocalizedText text={'智能体'} />
          </Label>
          <LocalizedNativeSelect
            id='sessions-agent-select'
            className='h-10 w-full rounded-md border bg-background px-3 text-sm'
            value={agentId}
            onChange={(event) => {
              setAgentId(event.target.value)
              setSessionId(null)
            }}
            disabled={agents.isLoading || !availableAgents.length}
          >
            <option value=''>
              <LocalizedText text={'请选择智能体'} />
            </option>
            {availableAgents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.data.name}
              </option>
            ))}
          </LocalizedNativeSelect>
        </div>
        {canWrite && (
          <Button onClick={openCreate} disabled={!selectedAgent}>
            <Plus className='mr-2 size-4' />
            <LocalizedText text={'新建会话'} />
          </Button>
        )}
      </section>

      {!agents.isLoading && !agents.isError && !availableAgents.length && (
        <Card>
          <CardContent className='py-10 text-center'>
            <Bot className='mx-auto size-8 text-muted-foreground' />
            <h2 className='mt-3 font-semibold'>
              <LocalizedText text={'请先创建智能体'} />
            </h2>
            <p className='mt-1 text-sm text-muted-foreground'>
              <LocalizedText
                text={'会话必须关联当前 Workspace 中可访问的智能体。'}
              />
            </p>
            <Link
              className='mt-4 inline-block'
              to='/w/$workspaceId/agents'
              params={{ workspaceId: workspace.workspace_id }}
            >
              <Button variant='outline'>
                <LocalizedText text={'打开智能体管理'} />
              </Button>
            </Link>
          </CardContent>
        </Card>
      )}

      {selectedAgent && (
        <div className='grid gap-5'>
          <Card>
            <CardHeader>
              <CardTitle>
                <LocalizedText text={'会话列表'} />
              </CardTitle>
              <CardDescription>
                {selectedAgent.data.name} <LocalizedText text={' · '} />
                {sessions.data?.total ?? 0} <LocalizedText text={' 个会话'} />
              </CardDescription>
            </CardHeader>
            <CardContent className='space-y-2'>
              {sessions.isLoading ? (
                <p className='py-5 text-sm text-muted-foreground'>
                  <LocalizedText text={'正在加载…'} />
                </p>
              ) : entries.length ? (
                entries.map((entry) => (
                  <button
                    key={entry.session.id}
                    type='button'
                    onClick={() => setSessionId(entry.session.id)}
                    className={`w-full rounded-lg border p-3 text-left transition-colors hover:bg-accent ${sessionId === entry.session.id ? 'border-primary bg-accent' : ''}`}
                  >
                    <span className='flex items-center justify-between gap-2'>
                      <span className='flex min-w-0 items-center gap-2 font-medium'>
                        <MessageSquare className='size-4 shrink-0 text-muted-foreground' />
                        <span className='truncate'>
                          {entry.session.config.name || '未命名会话'}
                        </span>
                      </span>
                      <span className='shrink-0 text-xs text-muted-foreground'>
                        {statusLabel[entry.status] ?? entry.status}
                      </span>
                    </span>
                    <span className='mt-1 block truncate text-xs text-muted-foreground'>
                      {entry.session.origin.type === 'user' ? (
                        <LocalizedText text={'手动创建'} />
                      ) : (
                        `来源：${entry.session.origin.type}`
                      )}{' '}
                      <LocalizedText text={' · '} />
                      {entry.session.id}
                    </span>
                  </button>
                ))
              ) : (
                !sessions.isError && (
                  <div className='rounded-lg border border-dashed p-6 text-center'>
                    <p className='text-sm font-medium'>
                      <LocalizedText text={'还没有会话'} />
                    </p>
                    <p className='mt-1 text-xs text-muted-foreground'>
                      <LocalizedText text={'为此智能体创建一个会话。'} />
                    </p>
                    {canWrite && (
                      <Button
                        className='mt-4'
                        size='sm'
                        variant='outline'
                        onClick={openCreate}
                      >
                        <Plus className='mr-2 size-4' />
                        <LocalizedText text={'创建会话'} />
                      </Button>
                    )}
                  </div>
                )
              )}
            </CardContent>
          </Card>

          <Dialog
            open={Boolean(sessionId)}
            onOpenChange={(open) => {
              if (!open) setSessionId(null)
            }}
          >
            <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-3xl'>
              <DialogHeader>
                <DialogTitle>
                  <LocalizedText text={'会话信息'} />
                </DialogTitle>
                <DialogDescription>
                  <LocalizedText
                    text={
                      '查看状态和配置；有权限时可直接重命名、调整权限模式或删除。'
                    }
                  />
                </DialogDescription>
              </DialogHeader>
              <Card>
                <CardContent>
                  {!sessionId ? (
                    <p className='py-8 text-center text-sm text-muted-foreground'>
                      <LocalizedText text={'尚未选择会话'} />
                    </p>
                  ) : !selected ? (
                    <p className='py-8 text-sm text-muted-foreground'>
                      <LocalizedText text={'正在同步会话列表…'} />
                    </p>
                  ) : (
                    <div className='space-y-5'>
                      <div className='flex flex-wrap items-start justify-between gap-3'>
                        <div>
                          <h2 className='text-xl font-semibold'>
                            {selected.session.config.name || '未命名会话'}
                          </h2>
                          <p className='mt-1 text-xs break-all text-muted-foreground'>
                            <LocalizedText text={'ID：'} />
                            {selected.session.id}
                          </p>
                        </div>
                        {selectedIsUserSession && canWrite && (
                          <div className='flex gap-2'>
                            <Button
                              size='sm'
                              variant='outline'
                              disabled={selected.is_running}
                              onClick={openEdit}
                            >
                              <Settings2 className='mr-2 size-3.5' />
                              <LocalizedText text={'重命名 / 配置'} />
                            </Button>
                            <Button
                              size='sm'
                              variant='destructive'
                              disabled={
                                selected.is_running || deleteSession.isPending
                              }
                              onClick={() =>
                                setDeleteTarget({
                                  id: selected.session.id,
                                  name:
                                    selected.session.config.name ||
                                    '未命名会话',
                                })
                              }
                            >
                              <Trash2 className='mr-2 size-3.5' />
                              <LocalizedText text={'删除'} />
                            </Button>
                          </div>
                        )}
                      </div>
                      <dl className='grid gap-3 text-sm sm:grid-cols-2'>
                        <div>
                          <dt className='text-muted-foreground'>
                            <LocalizedText text={'智能体'} />
                          </dt>
                          <dd className='mt-1'>{selectedAgent.data.name}</dd>
                        </div>
                        <div>
                          <dt className='text-muted-foreground'>
                            <LocalizedText text={'来源'} />
                          </dt>
                          <dd className='mt-1'>
                            {selected.session.origin.type === 'user' ? (
                              <LocalizedText text={'手动创建'} />
                            ) : (
                              selected.session.origin.type
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className='text-muted-foreground'>
                            <LocalizedText text={'状态'} />
                          </dt>
                          <dd className='mt-1'>
                            {statusLabel[selected.status] ?? selected.status}
                          </dd>
                        </div>
                        <div>
                          <dt className='text-muted-foreground'>
                            <LocalizedText text={'权限模式'} />
                          </dt>
                          <dd className='mt-1'>
                            {selected.session.state.permission_context?.mode ??
                              'default'}
                          </dd>
                        </div>
                        <div className='sm:col-span-2'>
                          <dt className='text-muted-foreground'>
                            <LocalizedText text={'Workspace 绑定'} />
                          </dt>
                          <dd className='mt-1 break-all'>
                            {selected.session.config.workspace_id}
                          </dd>
                        </div>
                        {selected.session.config.cwd && (
                          <div className='sm:col-span-2'>
                            <dt className='text-muted-foreground'>
                              <LocalizedText text={'当前工作目录'} />
                            </dt>
                            <dd className='mt-1 break-all'>
                              {selected.session.config.cwd}
                            </dd>
                          </div>
                        )}
                      </dl>
                      {!selectedIsUserSession && (
                        <p className='text-sm text-muted-foreground'>
                          <LocalizedText
                            text={
                              '此会话由系统流程或团队创建，仅可查看；手动会话可在此重命名、调整权限模式或删除。'
                            }
                          />
                        </p>
                      )}
                      {selected.is_running && (
                        <p className='text-sm text-muted-foreground'>
                          <LocalizedText
                            text={'会话运行期间暂不能修改或删除。'}
                          />
                        </p>
                      )}
                      {selected.team && (
                        <TeamOverview
                          team={selected.team}
                          isLeaderSession={
                            selected.session.id ===
                            selected.team.team.session_id
                          }
                          leaderTasks={
                            selected.session.id ===
                            selected.team.team.session_id
                              ? ((
                                  selected.session
                                    .state as typeof selected.session.state & {
                                    tasks_context?: { tasks?: AgentTask[] }
                                  }
                                ).tasks_context?.tasks ?? [])
                              : []
                          }
                          onOpenSession={(memberAgentId, memberSessionId) => {
                            setAgentId(memberAgentId)
                            setSessionId(memberSessionId)
                          }}
                        />
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </DialogContent>
          </Dialog>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteSession.isPending) setDeleteTarget(null)
        }}
        title='删除会话'
        desc='删除后会话配置和消息将不再出现在当前 Workspace。'
        confirmText='确认删除'
        destructive
        isLoading={deleteSession.isPending}
        handleConfirm={() => {
          if (deleteTarget) {
            deleteSession.mutate(deleteTarget.id, {
              onSuccess: () => setDeleteTarget(null),
            })
          }
        }}
      >
        {deleteTarget && (
          <p className='text-sm font-medium'>{deleteTarget.name}</p>
        )}
      </ConfirmDialog>

      {selected && selectedAgent && workspace.status === 'active' && (
        <SessionMessagesPanel
          key={`${actorId}:${workspace.tenant_id}:${workspace.workspace_id}:${workspace.membership_version ?? 0}:${agentId}:${selected.session.id}`}
          actorId={actorId}
          workspace={workspace}
          agentId={agentId}
          sessionId={selected.session.id}
          sessionName={selected.session.config.name}
          initiallyRunning={selected.is_running}
          initialStatus={selected.status}
          sessionListKey={sessionListKey}
          config={selected.session.config}
          configPending={updateSessionConfig.isPending}
          configError={updateSessionConfig.error}
          onConfigChange={async (patch) => {
            try {
              await updateSessionConfig.mutateAsync({
                id: selected.session.id,
                patch,
              })
            } catch {
              // The panel renders the mutation error and keeps its prior value.
            }
          }}
        />
      )}

      <Dialog
        open={editor !== null}
        onOpenChange={(open) => {
          if (!open && !createSession.isPending && !updateSession.isPending)
            setEditor(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editor === 'create' ? (
                <LocalizedText text={'新建会话'} />
              ) : (
                <LocalizedText text={'重命名 / 配置会话'} />
              )}
            </DialogTitle>
            <DialogDescription>
              {editor === 'create' ? (
                `为“${selectedAgent?.data.name ?? ''}”创建会话。留空时由服务端生成名称。`
              ) : (
                <LocalizedText text={'正在运行的会话不能修改配置。'} />
              )}
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='session-name'>
                <LocalizedText text={'会话名称'} />
              </Label>
              <Input
                id='session-name'
                maxLength={200}
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                placeholder='例如：产品方案讨论'
              />
            </div>
            {editor === 'edit' && (
              <div className='space-y-2'>
                <Label htmlFor='session-permission'>
                  <LocalizedText text={'工具权限模式'} />
                </Label>
                <LocalizedNativeSelect
                  id='session-permission'
                  className='h-10 w-full rounded-md border bg-background px-3 text-sm'
                  value={draftPermission}
                  onChange={(event) => setDraftPermission(event.target.value)}
                >
                  {permissionModes.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </LocalizedNativeSelect>
                <p className='text-xs text-muted-foreground'>
                  <LocalizedText
                    text={
                      '权限模式会影响智能体工具的批准方式；BYPASS 会跳过多数确认，请谨慎使用。'
                    }
                  />
                </p>
              </div>
            )}
          </div>
          {(formError || mutationError) && (
            <Alert variant='destructive'>
              <AlertDescription>
                {formError || formatError(mutationError)}
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button
              variant='outline'
              disabled={createSession.isPending || updateSession.isPending}
              onClick={() => setEditor(null)}
            >
              <LocalizedText text={'取消'} />
            </Button>
            <Button
              disabled={
                createSession.isPending ||
                updateSession.isPending ||
                (editor === 'edit' && !draftName.trim())
              }
              onClick={submit}
            >
              {createSession.isPending || updateSession.isPending ? (
                <LocalizedText text={'保存中…'} />
              ) : editor === 'create' ? (
                <LocalizedText text={'创建会话'} />
              ) : (
                <LocalizedText text={'保存修改'} />
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )
}

function TeamOverview({
  team,
  isLeaderSession,
  leaderTasks,
  onOpenSession,
}: {
  team: TeamDetail
  isLeaderSession: boolean
  leaderTasks: AgentTask[]
  onOpenSession: (agentId: string, sessionId: string) => void
}) {
  const t = useLocaleText()
  const completed = leaderTasks.filter(
    (task) => task.state === 'completed'
  ).length
  const progress = leaderTasks.length
    ? Math.round((completed / leaderTasks.length) * 100)
    : 0
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <LocalizedText text={'子智能体团队'} />
        </CardTitle>
        <CardDescription>
          {team.team.data.name}
          {team.team.data.description ? (
            ` · ${team.team.data.description}`
          ) : (
            <LocalizedText text={''} />
          )}{' '}
          <LocalizedText text={' · '} />
          {team.members.length + (team.leader_agent ? 1 : 0)}{' '}
          <LocalizedText text={' 位成员'} />
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-5'>
        <section aria-label={t('团队成员')} className='space-y-2'>
          <h3 className='text-sm font-medium'>
            <LocalizedText text={'成员与关联会话'} />
          </h3>
          {team.leader_agent && (
            <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm'>
              <span>
                {team.leader_agent.data.name}{' '}
                <span className='text-muted-foreground'>
                  <LocalizedText text={'· 负责人'} />
                </span>
              </span>
              <span className='text-xs text-muted-foreground'>
                <LocalizedText text={'当前会话'} />
              </span>
            </div>
          )}
          {team.members.length ? (
            team.members.map(({ agent, session_id }) => (
              <div
                key={`${agent.id}:${session_id ?? ''}`}
                className='flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm'
              >
                <span>
                  {agent.data.name}{' '}
                  <span className='text-muted-foreground'>
                    <LocalizedText text={'· 子智能体'} />
                  </span>
                </span>
                {session_id ? (
                  <button
                    type='button'
                    className='text-left text-xs break-all text-primary underline underline-offset-4'
                    onClick={() => onOpenSession(agent.id, session_id)}
                  >
                    <LocalizedText text={'打开关联会话 · '} />
                    {session_id}
                  </button>
                ) : (
                  <span className='text-xs text-muted-foreground'>
                    <LocalizedText text={'暂无关联会话'} />
                  </span>
                )}
              </div>
            ))
          ) : (
            <p className='text-sm text-muted-foreground'>
              <LocalizedText text={'团队当前没有子智能体成员。'} />
            </p>
          )}
        </section>
        <section aria-label={t('任务进度')} className='space-y-2'>
          <div className='flex items-center justify-between gap-3'>
            <h3 className='text-sm font-medium'>
              <LocalizedText text={'负责人任务'} />
            </h3>
            <span className='text-xs text-muted-foreground'>
              {completed}
              <LocalizedText text={'/'} />
              {leaderTasks.length} <LocalizedText text={' 已完成 · '} />
              {progress}
              <LocalizedText text={'%'} />
            </span>
          </div>
          <div
            className='h-2 overflow-hidden rounded-full bg-muted'
            role='progressbar'
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <div
              className='h-full bg-primary transition-all'
              style={{ width: `${progress}%` }}
            />
          </div>
          {!isLeaderSession ? (
            <p className='text-sm text-muted-foreground'>
              <LocalizedText
                text={
                  '当前查看的是子智能体会话；打开负责人会话可查看团队任务进度。'
                }
              />
            </p>
          ) : leaderTasks.length ? (
            <ul className='space-y-2'>
              {leaderTasks.map((task) => (
                <li
                  key={task.id}
                  className='flex flex-wrap items-start justify-between gap-2 rounded-md border p-3 text-sm'
                >
                  <span>
                    {task.subject}
                    {task.owner && (
                      <span className='ml-2 text-xs text-muted-foreground'>
                        <LocalizedText text={'· '} />
                        {task.owner}
                      </span>
                    )}
                  </span>
                  <span className='shrink-0 text-xs text-muted-foreground'>
                    {task.state === 'completed' ? (
                      <LocalizedText text={'已完成'} />
                    ) : task.state === 'in_progress' ? (
                      <LocalizedText text={'进行中'} />
                    ) : (
                      <LocalizedText text={'待处理'} />
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className='text-sm text-muted-foreground'>
              <LocalizedText text={'AgentScope 尚未为此负责人会话创建任务。'} />
            </p>
          )}
        </section>
      </CardContent>
    </Card>
  )
}

type MessagePage = {
  messages: ChatMessage[]
  is_running: boolean
  has_more: boolean
}
type ChatStatus = { session_id: string; status: SessionStatus }
type DataBlock = {
  type: 'data'
  name: string
  source: { type: 'base64'; data: string; media_type: string }
}
function collectHistoricalTools(messages: ChatMessage[]): ToolExecution[] {
  const items = new Map<string, ToolExecution>()
  for (const message of messages) {
    for (const block of message.content) {
      if (block.type !== 'tool_call' && block.type !== 'tool_result') continue
      const id = block.id
      if (!id) continue
      const current = items.get(id) ?? {
        id,
        replyId: message.id,
        name: block.name || '工具',
        state: 'requesting' as const,
      }
      if (block.type === 'tool_call') {
        const callState = block.state
        items.set(id, {
          ...current,
          name: block.name || current.name,
          state:
            callState === 'finished'
              ? 'finished'
              : callState === 'asking'
                ? 'awaiting_confirmation'
                : callState === 'submitted'
                  ? 'awaiting_external_result'
                  : 'requesting',
          startedAt: block.created_at ?? current.startedAt,
          ...(block.input
            ? { argumentsSummary: summarizeToolArguments(block.input) }
            : {}),
        })
      } else {
        const result = summarizeToolResult(block.output)
        const state = [
          'success',
          'error',
          'interrupted',
          'denied',
          'running',
        ].includes(block.state ?? '')
          ? (block.state as ToolExecution['state'])
          : 'finished'
        items.set(id, {
          ...current,
          name: block.name || current.name,
          state,
          finishedAt: block.finished_at ?? current.finishedAt,
          resultText: result.text,
          resultTruncated: result.truncated,
        })
      }
    }
  }
  return [...items.values()]
}

function collectHistoricalConfirmations(
  messages: ChatMessage[]
): PendingConfirmation[] {
  const pending = new Map<string, PendingConfirmation>()
  for (const message of messages) {
    for (const block of message.content) {
      if (
        block.type !== 'tool_call' ||
        block.state !== 'asking' ||
        !block.id ||
        typeof block.input !== 'string'
      )
        continue
      const key = `${message.id}:${block.id}`
      pending.set(key, {
        key,
        replyId: message.id,
        status: 'pending',
        toolCall: {
          type: 'tool_call',
          id: block.id,
          name: block.name || '工具',
          input: block.input,
          state: block.state,
          suggested_rules: block.suggested_rules,
          created_at: block.created_at,
          finished_at: block.finished_at,
        },
      })
    }
  }
  return [...pending.values()]
}

function collectHistoricalExternalRequests(
  messages: ChatMessage[]
): PendingExternalResult[] {
  const pending = new Map<string, PendingExternalResult>()
  for (const message of messages) {
    for (const block of message.content) {
      if (
        block.type !== 'tool_call' ||
        block.state !== 'submitted' ||
        !block.id ||
        typeof block.input !== 'string'
      )
        continue
      const key = `${message.id}:${block.id}`
      pending.set(key, {
        key,
        replyId: message.id,
        status: 'pending',
        output: '',
        toolCall: {
          type: 'tool_call',
          id: block.id,
          name: block.name || '外部任务',
          input: block.input,
          state: block.state,
        },
      })
    }
  }
  return [...pending.values()]
}

function toolStateLabel(state: ToolExecution['state']): string {
  return {
    requesting: '等待执行',
    awaiting_confirmation: '等待确认',
    awaiting_external_result: '等待外部结果',
    running: '执行中',
    success: '成功',
    error: '失败',
    interrupted: '已中断',
    denied: '已拒绝',
    finished: '已结束',
  }[state]
}

function formatTimelineTime(value?: string): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString()
}

function blobToBase64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer)
    let binary = ''
    const chunkSize = 0x8000
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(
        ...bytes.subarray(offset, offset + chunkSize)
      )
    }
    return btoa(binary)
  })
}

function SessionMessagesPanel({
  actorId,
  workspace,
  agentId,
  sessionId,
  sessionName,
  initiallyRunning,
  initialStatus,
  sessionListKey,
  config,
  configPending,
  configError,
  onConfigChange,
}: {
  actorId: string
  workspace: Workspace
  agentId: string
  sessionId: string
  sessionName: string
  initiallyRunning: boolean
  initialStatus: SessionStatus
  sessionListKey: readonly unknown[]
  config: SessionConfigView
  configPending: boolean
  configError: unknown
  onConfigChange: (patch: SessionConfigPatch) => Promise<void>
}) {
  const t = useLocaleText()
  const client = useQueryClient()
  const realtimeVoice = useRealtimeVoice(workspace, agentId, sessionId)
  const queryScope = React.useMemo(
    () => workspaceQueryScope(actorId, workspace),
    [actorId, workspace.tenant_id, workspace.workspace_id, workspace.membership_version]
  )
  const voiceBusy = realtimeVoice.isBusy
  const headers = React.useMemo(
    () => ({ 'X-Workspace-ID': workspace.workspace_id }),
    [workspace.workspace_id]
  )
  const machineScope = React.useMemo<SessionMachineScope>(
    () => ({
      actorId,
      tenantId: workspace.tenant_id,
      workspaceId: workspace.workspace_id,
      membershipVersion: workspace.membership_version ?? 0,
      agentId,
      sessionId,
      workspaceStatus: workspace.status,
    }),
    [
      actorId,
      agentId,
      sessionId,
      workspace.membership_version,
      workspace.status,
      workspace.tenant_id,
      workspace.workspace_id,
    ]
  )
  const [machine, dispatchMachine] = React.useReducer(
    sessionMachineReducer,
    { scope: machineScope, initialStatus, initiallyRunning },
    createSessionMachineState
  )
  const dispatch = React.useCallback(
    (action: ScopedSessionMachineAction) =>
      dispatchMachine(scopeSessionMachineAction(machineScope, action)),
    [machineScope]
  )
  const {
    text,
    selectedAttachments,
    sending,
    submitting,
    sendError,
    accessDenied,
    streamError,
    streamConnected,
    streamRetry,
    liveReplies,
    toolEvents,
    confirmationRequests,
    externalRequests,
    interruptPending,
    stopRequested,
  } = machine
  const sendController = React.useRef<AbortController | null>(null)
  const interruptInFlight = React.useRef(false)
  const streamController = React.useRef<AbortController | null>(null)
  const streamGeneration = React.useRef(0)
  const seenEventIds = React.useRef(new Set<string>())
  const confirmationInFlight = React.useRef(new Set<string>())
  const confirmationControllers = React.useRef(
    new Map<string, AbortController>()
  )
  const externalInFlight = React.useRef(new Set<string>())
  const externalControllers = React.useRef(new Map<string, AbortController>())
  const historyConfirmationsRef = React.useRef<PendingConfirmation[]>([])
  const historyExternalRequestsRef = React.useRef<PendingExternalResult[]>([])
  const messagesKey = React.useMemo(
    () => queryKeys.agentscope.query(queryScope, ['chat', 'messages'], {
      agentId,
      sessionId,
      workspaceId: workspace.workspace_id,
      headers,
    }),
    [queryScope, agentId, sessionId, workspace.workspace_id, headers]
  )
  const attachmentKey = React.useMemo(
    () => queryKeys.agentscope.query(queryScope, ['chat', 'attachments'], { headers }),
    [queryScope, headers]
  )

  const history = useInfiniteQuery<
    MessagePage,
    Error,
    InfiniteData<MessagePage, string | undefined>,
    typeof messagesKey,
    string | undefined
  >({
    queryKey: messagesKey,
    queryFn: ({ pageParam }) => {
      const before = pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''
      return agentScopeRequest<MessagePage>(
        `${aiPath}/sessions/${encodeURIComponent(sessionId)}/messages?agent_id=${encodeURIComponent(agentId)}&limit=50${before}`,
        { headers }
      )
    },
    initialPageParam: undefined,
    getPreviousPageParam: (oldestPage) =>
      oldestPage.has_more ? oldestPage.messages[0]?.id : undefined,
    getNextPageParam: () => undefined,
    enabled: workspace.status === 'active',
  })
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- queryScope already encodes tenant/workspace/membershipVersion
  const attachments = useQuery({
    queryKey: attachmentKey,
    queryFn: () =>
      listAttachments({
        workspaceId: workspace.workspace_id,
        scopeKind: 'workspace',
        page: 1,
        pageSize: 100,
        headers,
      }),
    enabled: workspace.status === 'active',
  })
  const historyPages = history.data?.pages
  const allMessages = React.useMemo(
    () => historyPages?.flatMap((page) => page.messages) ?? [],
    [historyPages]
  )
  const visibleLiveReplies = liveReplies.filter(
    (reply) => !allMessages.some((message) => message.id === reply.id)
  )
  const toolTimeline = React.useMemo(() => {
    const merged = new Map<string, ToolExecution>()
    for (const item of collectHistoricalTools(allMessages))
      merged.set(item.id, item)
    for (const live of toolEvents) {
      const previous = merged.get(live.id)
      merged.set(live.id, {
        ...previous,
        ...live,
        argumentsSummary: live.argumentsSummary ?? previous?.argumentsSummary,
        resultText: live.resultText ?? previous?.resultText,
        resultTruncated:
          live.resultText !== undefined
            ? live.resultTruncated
            : previous?.resultTruncated,
      })
    }
    return [...merged.values()]
  }, [allMessages, toolEvents])
  const pickedAttachments = (attachments.data?.items ?? []).filter((item) =>
    selectedAttachments.includes(item.attachment_id)
  )
  const pickedBytes = pickedAttachments.reduce(
    (sum, item) => sum + item.size_bytes,
    0
  )
  const runStatusKey = React.useMemo(
    () =>
      queryKeys.extend(messagesKey, 'status', {
        agentId,
        sessionId,
        workspaceId: workspace.workspace_id,
      }),
    [messagesKey, agentId, sessionId, workspace.workspace_id]
  )
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- messagesKey already encodes workspace scope
  const runStatus = useQuery({
    queryKey: runStatusKey,
    queryFn: () =>
      agentScopeRequest<ChatStatus>(
        `${aiPath}/sessions/${encodeURIComponent(sessionId)}/status?agent_id=${encodeURIComponent(agentId)}`,
        { headers }
      ),
    enabled:
      workspace.status === 'active' &&
      (sending || interruptPending || stopRequested),
    refetchInterval: (query) =>
      query.state.data?.status === 'running' ? 1000 : false,
    retry: false,
  })
  const activeConfirmations = React.useMemo(() => {
    const merged = new Map<string, PendingConfirmation>()
    if (
      initialStatus === 'awaiting_permission' ||
      runStatus.data?.status === 'awaiting_permission'
    ) {
      for (const item of collectHistoricalConfirmations(allMessages))
        merged.set(item.key, item)
    }
    for (const item of confirmationRequests) merged.set(item.key, item)
    return [...merged.values()].filter(
      (item) => !machine.resolvedConfirmationKeys.includes(item.key)
    )
  }, [
    allMessages,
    confirmationRequests,
    initialStatus,
    machine.resolvedConfirmationKeys,
    runStatus.data?.status,
  ])
  const activeExternalRequests = React.useMemo(() => {
    const merged = new Map<string, PendingExternalResult>()
    if (
      initialStatus === 'awaiting_external_result' ||
      runStatus.data?.status === 'awaiting_external_result'
    ) {
      for (const item of collectHistoricalExternalRequests(allMessages))
        merged.set(item.key, item)
    }
    for (const item of externalRequests) merged.set(item.key, item)
    return [...merged.values()].filter(
      (item) => !machine.resolvedExternalKeys.includes(item.key)
    )
  }, [
    allMessages,
    externalRequests,
    initialStatus,
    machine.resolvedExternalKeys,
    runStatus.data?.status,
  ])
  React.useEffect(() => {
    historyConfirmationsRef.current = collectHistoricalConfirmations(allMessages)
    historyExternalRequestsRef.current =
      collectHistoricalExternalRequests(allMessages)
  }, [allMessages])

  React.useEffect(() => {
    if (!history.isError) return
    const error = history.error
    if (
      error instanceof ApiProblem &&
      [401, 403, 404, 409].includes(error.status)
    ) {
      dispatch({
        type: 'access/denied',
        confirmationKeys: historyConfirmationsRef.current.map(
          (item) => item.key
        ),
        externalKeys: historyExternalRequestsRef.current.map(
          (item) => item.key
        ),
      })
      confirmationInFlight.current.clear()
      externalInFlight.current.clear()
      void client.removeQueries({ queryKey: messagesKey, exact: true })
      void client.removeQueries({ queryKey: attachmentKey, exact: true })
    }
  }, [
    attachmentKey,
    client,
    dispatch,
    history.error,
    history.isError,
    messagesKey,
  ])

  React.useEffect(() => {
    const controller = new AbortController()
    streamController.current?.abort()
    streamController.current = controller
    const generation = ++streamGeneration.current
    let buffer = ''

    const consumeEvent = (payload: string) => {
      if (controller.signal.aborted || generation !== streamGeneration.current) return
      let event: StreamEvent
      try {
        const parsed = JSON.parse(payload) as StreamEvent
        if (parsed && typeof parsed === 'object' && 'payload' in parsed && parsed.payload) {
          event = typeof parsed.payload === 'string'
            ? (JSON.parse(parsed.payload) as StreamEvent)
            : parsed.payload
        } else {
          event = parsed
        }
      } catch {
        return
      }
      if (!event || typeof event.type !== 'string') return

      const eventKey = sessionStreamEventKey(event)
      if (eventKey && seenEventIds.current.has(eventKey)) return
      if (eventKey) {
        seenEventIds.current.add(eventKey)
        // AgentScope can replay recent events after a reconnect.
        if (seenEventIds.current.size > 5000) {
          const oldest = seenEventIds.current.values().next().value
          if (oldest) seenEventIds.current.delete(oldest)
        }
      }

      const replyId = event.reply_id ?? event.value?.event?.reply_id ?? event.value?.reply_id
      const historyConfirmationKeys = replyId
        ? historyConfirmationsRef.current
            .filter((item) => item.replyId === replyId)
            .map((item) => item.key)
        : []
      const historyExternalKeys = replyId
        ? historyExternalRequestsRef.current
            .filter((item) => item.replyId === replyId)
            .map((item) => item.key)
        : []
      dispatch({
        type: 'stream/event',
        event,
        historyConfirmationKeys,
        historyExternalKeys,
      })

      if (event.type === 'REPLY_START') {
        void client.refetchQueries({ queryKey: sessionListKey, type: 'active' })
      }
      if (
        (event.type === 'CUSTOM' &&
          event.name === 'subagent_user_confirm_result' &&
          event.value?.reply_id) ||
        (event.type === 'EXTERNAL_EXECUTION_RESULT' && event.reply_id) ||
        (event.type === 'USER_CONFIRM_RESULT' && event.reply_id)
      ) {
        void client.invalidateQueries({ queryKey: runStatusKey })
        void client.invalidateQueries({ queryKey: messagesKey })
        void client.invalidateQueries({ queryKey: sessionListKey })
      } else if (event.type === 'REPLY_END' && event.reply_id) {
        void client.invalidateQueries({ queryKey: messagesKey })
        void client.invalidateQueries({ queryKey: sessionListKey })
      }
    }

    const parseFrames = () => {
      let boundary: number
      while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary).replace(/^\r?\n\r?\n/, '')
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).replace(/^ /, ''))
          .join('\n')
        if (data) consumeEvent(data)
      }
    }

    const connect = async () => {
      dispatch({ type: 'stream/connecting' })
      let response: Response
      try {
        response = await fetch(agentScopeStreamUrl(sessionId, agentId), {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            'X-Workspace-ID': workspace.workspace_id,
          },
          credentials: 'include',
          signal: controller.signal,
        })
      } catch (error) {
        if (!controller.signal.aborted)
          dispatch({
            type: 'stream/failed',
            error: error instanceof Error ? error.message : '消息流连接失败。',
          })
        return
      }
      if (controller.signal.aborted || generation !== streamGeneration.current)
        return
      if (!response.ok || !response.body) {
        if (response.status === 401) useAuthStore.getState().auth.reset()
        if ([401, 403, 404, 409].includes(response.status)) {
          dispatch({
            type: 'access/denied',
            confirmationKeys: historyConfirmationsRef.current.map(
              (item) => item.key
            ),
            externalKeys: historyExternalRequestsRef.current.map(
              (item) => item.key
            ),
          })
          confirmationInFlight.current.clear()
          externalInFlight.current.clear()
          void client.removeQueries({ queryKey: messagesKey, exact: true })
          void client.removeQueries({ queryKey: attachmentKey, exact: true })
        }
        dispatch({
          type: 'stream/failed',
          error: `消息流连接失败（HTTP ${response.status}），可重试。`,
        })
        return
      }

      dispatch({ type: 'stream/connected' })
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      try {
        while (
          !controller.signal.aborted &&
          generation === streamGeneration.current
        ) {
          const { value, done } = await reader.read()
          if (done) {
            buffer += decoder.decode()
            parseFrames()
            break
          }
          buffer += decoder.decode(value, { stream: true })
          parseFrames()
        }
        if (
          !controller.signal.aborted &&
          generation === streamGeneration.current
        ) {
          dispatch({
            type: 'stream/failed',
            error: '消息流已断开，已收到的文本保留。可重试以接收后续内容。',
          })
        }
      } catch (error) {
        if (
          !controller.signal.aborted &&
          generation === streamGeneration.current
        ) {
          dispatch({
            type: 'stream/failed',
            error: error instanceof Error
              ? error.message
              : '消息流中断，已收到的文本保留。可重试。',
          })
        }
      } finally {
        try {
          await reader.cancel()
        } catch {
          /* reader may already be closed */
        }
      }
    }

    void connect()
    return () => {
      controller.abort()
      if (streamController.current === controller)
        streamController.current = null
    }
  }, [
    agentId,
    attachmentKey,
    client,
    dispatch,
    messagesKey,
    sessionId,
    sessionListKey,
    streamRetry,
    workspace.workspace_id,
  ])

  React.useEffect(() => {
    if (
      interruptPending ||
      !(sending || stopRequested) ||
      runStatus.isLoading ||
      runStatus.isFetching
    )
      return
    if (runStatus.isError) {
      const accessDenied =
        runStatus.error instanceof ApiProblem &&
        [401, 403, 404, 409].includes(runStatus.error.status)
      dispatch({
        type: 'run/status-failed',
        error: formatError(runStatus.error),
        accessDenied,
        confirmationKeys: historyConfirmationsRef.current.map(
          (item) => item.key
        ),
        externalKeys: historyExternalRequestsRef.current.map(
          (item) => item.key
        ),
      })
      if (accessDenied) {
        confirmationInFlight.current.clear()
        externalInFlight.current.clear()
        void client.removeQueries({ queryKey: messagesKey, exact: true })
        void client.removeQueries({ queryKey: attachmentKey, exact: true })
      }
      return
    }
    if (runStatus.data) {
      dispatch({ type: 'run/status-updated', status: runStatus.data.status })
      if (runStatus.data.status !== 'running') {
        void client.invalidateQueries({ queryKey: messagesKey })
        void client.invalidateQueries({ queryKey: sessionListKey })
      }
    }
  }, [
    attachmentKey,
    client,
    dispatch,
    interruptPending,
    messagesKey,
    runStatus.data,
    runStatus.error,
    runStatus.isError,
    runStatus.isFetching,
    runStatus.isLoading,
    sending,
    sessionListKey,
    stopRequested,
  ])

  React.useEffect(
    () => () => {
      sendController.current?.abort()
      streamController.current?.abort()
      for (const controller of confirmationControllers.current.values())
        controller.abort()
      confirmationControllers.current.clear()
      for (const controller of externalControllers.current.values())
        controller.abort()
      externalControllers.current.clear()
      // Messages and attachment metadata are scoped to this exact actor and
      // Workspace. Drop their cached copies when the session panel leaves view.
      void client.removeQueries({ queryKey: messagesKey, exact: true })
      void client.removeQueries({ queryKey: attachmentKey, exact: true })
    },
    [client, messagesKey, attachmentKey]
  )

  const send = async () => {
    const contentText = text.trim()
    if (
      (!contentText && pickedAttachments.length === 0) ||
      !config.chat_model_config ||
      sending ||
      submitting ||
      pickedBytes > MAX_CHAT_ATTACHMENT_BYTES ||
      sendController.current
    )
      return
    dispatch({ type: 'send/start' })
    const controller = new AbortController()
    sendController.current = controller
    try {
      const blocks: Array<{ type: 'text'; text: string } | DataBlock> = []
      if (contentText) blocks.push({ type: 'text', text: contentText })
      for (const attachment of pickedAttachments) {
        const blob = await downloadAttachment(
          workspace.workspace_id,
          attachment.attachment_id,
          'workspace',
          { headers, signal: controller.signal }
        )
        blocks.push({
          type: 'data',
          name: attachment.filename,
          source: {
            type: 'base64',
            data: await blobToBase64(blob),
            media_type:
              attachment.media_type || blob.type || 'application/octet-stream',
          },
        })
      }
      await agentScopeRequest<{ status: string; session_id: string }>(
        `${aiPath}/chat/`,
        {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            agent_id: agentId,
            session_id: sessionId,
            input: { role: 'user', name: 'user', content: blocks },
          }),
        }
      )
      // Keep the composer contents until the server confirms the run.
      dispatch({ type: 'send/accepted' })
      void client.invalidateQueries({ queryKey: runStatusKey })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        const accessDenied =
          error instanceof ApiProblem && [401, 403, 404].includes(error.status)
        dispatch({
          type: 'send/failed',
          error: formatError(error),
          accessDenied,
          confirmationKeys: historyConfirmationsRef.current.map((item) => item.key),
          externalKeys: historyExternalRequestsRef.current.map((item) => item.key),
        })
        if (accessDenied) {
          confirmationInFlight.current.clear()
          externalInFlight.current.clear()
          void client.removeQueries({ queryKey: messagesKey, exact: true })
          void client.removeQueries({ queryKey: attachmentKey, exact: true })
        }
      }
    } finally {
      if (sendController.current === controller) sendController.current = null
      dispatch({ type: 'send/settled' })
    }
  }

  const submitConfirmation = async (
    request: PendingConfirmation,
    confirmed: boolean
  ) => {
    if (
      request.status !== 'pending' ||
      confirmationInFlight.current.has(request.key) ||
      accessDenied
    )
      return
    confirmationInFlight.current.add(request.key)
    const controller = new AbortController()
    confirmationControllers.current.set(request.key, controller)
    dispatch({ type: 'confirmation/begin', request })
    try {
      const confirmationEvent = {
        type: 'USER_CONFIRM_RESULT' as const,
        reply_id: request.replyId,
        confirm_results: [
          {
            confirmed,
            tool_call: { ...request.toolCall } as Record<string, unknown>,
          },
        ],
      }
      if (voiceBusy) {
        await realtimeVoice.userConfirm(confirmationEvent)
      } else {
        await agentScopeRequest<{ status: string; session_id: string }>(
          `${aiPath}/chat/`,
          {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              agent_id: agentId,
              session_id: sessionId,
              input: confirmationEvent,
            }),
          }
        )
      }
      if (controller.signal.aborted) return
      dispatch({ type: 'confirmation/accepted', key: request.key })
      void client.invalidateQueries({ queryKey: runStatusKey })
      void client.invalidateQueries({ queryKey: messagesKey })
      void client.invalidateQueries({ queryKey: sessionListKey })
    } catch (error) {
      if (controller.signal.aborted) return
      const expired = error instanceof ApiProblem && [404, 409].includes(error.status)
      const accessDenied = error instanceof ApiProblem && [401, 403].includes(error.status)
      dispatch({
        type: 'confirmation/failed',
        request,
        error: expired
          ? '确认请求已过期或已被处理，正在刷新当前状态。'
          : formatError(error),
        sendError: accessDenied
          ? undefined
          : expired
            ? '确认请求已失效，消息与运行状态已刷新。'
            : `提交确认失败：${formatError(error)}`,
        stale: expired,
        accessDenied,
        confirmationKeys: historyConfirmationsRef.current.map((item) => item.key),
        externalKeys: historyExternalRequestsRef.current.map((item) => item.key),
      })
      if (accessDenied) {
        if (error.status === 401) useAuthStore.getState().auth.reset()
        confirmationInFlight.current.clear()
        externalInFlight.current.clear()
        void client.removeQueries({ queryKey: messagesKey, exact: true })
        void client.removeQueries({ queryKey: attachmentKey, exact: true })
      }
      void client.invalidateQueries({ queryKey: runStatusKey })
      void client.invalidateQueries({ queryKey: messagesKey })
      void client.invalidateQueries({ queryKey: sessionListKey })
    } finally {
      confirmationInFlight.current.delete(request.key)
      if (confirmationControllers.current.get(request.key) === controller)
        confirmationControllers.current.delete(request.key)
    }
  }

  const submitExternalResult = async (
    request: PendingExternalResult,
    cancel = false
  ) => {
    if (
      request.status !== 'pending' ||
      externalInFlight.current.has(request.key) ||
      accessDenied
    )
      return
    const output = cancel
      ? '外部任务已由用户取消。'
      : redactToolText(request.output.trim()).slice(0, MAX_EXTERNAL_RESULT_CHARS)
    if (!cancel && !output) {
      dispatch({
        type: 'external/invalid',
        request,
        error: '请填写外部任务结果。',
      })
      return
    }
    externalInFlight.current.add(request.key)
    const controller = new AbortController()
    externalControllers.current.set(request.key, controller)
    dispatch({ type: 'external/begin', request })
    try {
      await agentScopeRequest<{ status: string; session_id: string }>(
        `${aiPath}/chat/`,
        {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            agent_id: agentId,
            session_id: sessionId,
            input: {
              type: 'EXTERNAL_EXECUTION_RESULT',
              reply_id: request.replyId,
              execution_results: [
                {
                  type: 'tool_result',
                  id: request.toolCall.id,
                  name: request.toolCall.name,
                  output,
                  state: cancel ? 'interrupted' : 'success',
                },
              ],
            },
          }),
        }
      )
      if (controller.signal.aborted) return
      dispatch({ type: 'external/accepted', key: request.key })
      void client.invalidateQueries({ queryKey: runStatusKey })
      void client.invalidateQueries({ queryKey: messagesKey })
      void client.invalidateQueries({ queryKey: sessionListKey })
    } catch (error) {
      if (controller.signal.aborted) return
      const expired = error instanceof ApiProblem && [404, 409].includes(error.status)
      const accessDenied = error instanceof ApiProblem && [401, 403].includes(error.status)
      dispatch({
        type: 'external/failed',
        request,
        error: expired
          ? '外部任务请求已过期或已被处理，正在刷新当前状态。'
          : formatError(error),
        sendError: accessDenied
          ? undefined
          : expired
            ? '外部任务请求已失效，消息与运行状态已刷新。'
            : `提交外部结果失败：${formatError(error)}`,
        stale: expired,
        accessDenied,
        confirmationKeys: historyConfirmationsRef.current.map((item) => item.key),
        externalKeys: historyExternalRequestsRef.current.map((item) => item.key),
      })
      if (accessDenied) {
        if (error.status === 401) useAuthStore.getState().auth.reset()
        confirmationInFlight.current.clear()
        externalInFlight.current.clear()
        void client.removeQueries({ queryKey: messagesKey, exact: true })
        void client.removeQueries({ queryKey: attachmentKey, exact: true })
      }
      void client.invalidateQueries({ queryKey: runStatusKey })
      void client.invalidateQueries({ queryKey: messagesKey })
      void client.invalidateQueries({ queryKey: sessionListKey })
    } finally {
      externalInFlight.current.delete(request.key)
      if (externalControllers.current.get(request.key) === controller)
        externalControllers.current.delete(request.key)
    }
  }

  const interrupt = async () => {
    const interruptible =
      sending ||
      initiallyRunning ||
      initialStatus === 'awaiting_permission' ||
      initialStatus === 'awaiting_external_result' ||
      runStatus.data?.status === 'running' ||
      runStatus.data?.status === 'awaiting_permission' ||
      runStatus.data?.status === 'awaiting_external_result'
    if (interruptInFlight.current || !interruptible) return
    const currentStatus = runStatus.data?.status ?? initialStatus
    if (runStatus.data) dispatch({ type: 'run/status-updated', status: currentStatus })
    interruptInFlight.current = true
    dispatch({ type: 'interrupt/requested' })
    try {
      await agentScopeRequest<{ session_id: string }>(
        `${aiPath}/sessions/${encodeURIComponent(sessionId)}/interrupt?agent_id=${encodeURIComponent(agentId)}`,
        {
          method: 'POST',
          headers,
        }
      )
      dispatch({ type: 'interrupt/accepted' })
      void client.invalidateQueries({ queryKey: runStatusKey })
      void client.invalidateQueries({ queryKey: messagesKey })
      void client.invalidateQueries({ queryKey: sessionListKey })
    } catch (error) {
      const accessDenied = error instanceof ApiProblem && [401, 403, 404, 409].includes(error.status)
      dispatch({
        type: 'interrupt/failed',
        error: `中断失败：${formatError(error)}`,
        accessDenied,
        confirmationKeys: historyConfirmationsRef.current.map((item) => item.key),
        externalKeys: historyExternalRequestsRef.current.map((item) => item.key),
      })
      if (accessDenied) {
        confirmationInFlight.current.clear()
        externalInFlight.current.clear()
        void client.removeQueries({ queryKey: messagesKey, exact: true })
        void client.removeQueries({ queryKey: attachmentKey, exact: true })
      } else {
        void client.invalidateQueries({ queryKey: runStatusKey })
        void client.invalidateQueries({ queryKey: sessionListKey })
      }
    } finally {
      interruptInFlight.current = false
      dispatch({ type: 'interrupt/settled' })
    }
  }

  const toggleAttachment = (id: string) =>
    dispatch({ type: 'composer/attachment-toggled', attachmentId: id })
  const historyError = history.isError ? formatError(history.error) : ''
  const historyAccessDenied =
    history.isError &&
    history.error instanceof ApiProblem &&
    [401, 403, 404, 409].includes(history.error.status)

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <LocalizedText text={'消息'} />
        </CardTitle>
        <CardDescription>
          {sessionName} <LocalizedText text={' · 文本与 Workspace 附件'} />
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        {(sendError ||
          historyError ||
          attachments.isError ||
          realtimeVoice.error) && (
          <Alert variant='destructive'>
            <AlertDescription>
              {sendError ||
                historyError ||
                realtimeVoice.error?.message ||
                formatError(attachments.error)}
            </AlertDescription>
          </Alert>
        )}
        <SessionConfigPanel
          actorId={actorId}
          workspace={workspace}
          agentId={agentId}
          sessionId={sessionId}
          config={config}
          pending={configPending}
          error={configError}
          disabled={
            workspace.status !== 'active' ||
            voiceBusy ||
            initiallyRunning ||
            initialStatus === 'awaiting_permission' ||
            initialStatus === 'awaiting_external_result' ||
            runStatus.data?.status === 'running' ||
            runStatus.data?.status === 'awaiting_permission' ||
            runStatus.data?.status === 'awaiting_external_result'
          }
          onPatch={onConfigChange}
        />
        {accessDenied || historyAccessDenied ? (
          <p
            role='alert'
            className='py-10 text-center text-sm text-destructive'
          >
            <LocalizedText text={'当前会话已不可访问，消息内容已清除。'} />
          </p>
        ) : (
          <>
            {history.data?.pages[0]?.has_more && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={history.isFetchingPreviousPage}
                onClick={() => void history.fetchPreviousPage()}
              >
                {history.isFetchingPreviousPage ? (
                  <LocalizedText text={'正在加载…'} />
                ) : (
                  <LocalizedText text={'加载更早消息'} />
                )}
              </Button>
            )}
            <div className='max-h-[55vh] min-h-64 space-y-3 overflow-y-auto rounded-lg border bg-muted/20 p-4'>
              {history.isLoading ? (
                <p className='py-10 text-center text-sm text-muted-foreground'>
                  <LocalizedText text={'正在加载消息…'} />
                </p>
              ) : allMessages.length ? (
                allMessages.map((message) => (
                  <MessageBubble key={message.id} message={message} />
                ))
              ) : (
                !history.isError && (
                  <p className='py-10 text-center text-sm text-muted-foreground'>
                    <LocalizedText
                      text={'还没有消息。发送第一条消息开始对话。'}
                    />
                  </p>
                )
              )}
              {visibleLiveReplies.map((reply) => (
                <article
                  key={reply.id}
                  className='mr-auto max-w-[90%] rounded-xl border bg-card p-3'
                >
                  <header className='mb-2 flex items-center justify-between gap-3 text-xs text-muted-foreground'>
                    <span>{reply.name}</span>
                    <span className='flex items-center gap-1'>
                      <Loader2 className='size-3 animate-spin' />
                      <LocalizedText text={'实时回复'} />
                    </span>
                  </header>
                  <div className='space-y-2 text-sm'>
                    {reply.blocks.map((block) => (
                      <p
                        key={block.id}
                        className='break-words whitespace-pre-wrap'
                      >
                        {block.text}
                      </p>
                    ))}
                  </div>
                </article>
              ))}
              {sending && (
                <div className='flex items-center gap-2 text-sm text-muted-foreground'>
                  <Loader2 className='size-4 animate-spin' />
                  <LocalizedText text={'正在生成回复…'} />
                </div>
              )}
            </div>
            {activeConfirmations.length > 0 && (
              <section
                aria-label={t('工具权限确认')}
                className='space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4'
              >
                <div>
                  <h3 className='font-medium'>
                    <LocalizedText text={'需要确认工具操作'} />
                  </h3>
                  <p className='mt-1 text-sm text-muted-foreground'>
                    <LocalizedText
                      text={
                        '请检查工具名称和参数摘要。允许后该工具会继续执行；工具可能读取、修改数据或访问外部系统。'
                      }
                    />
                  </p>
                </div>
                {activeConfirmations.map((request) => {
                  const busy = request.status === 'submitting'
                  const disabled =
                    busy || request.status === 'stale' || accessDenied
                  return (
                    <article
                      key={request.key}
                      className='space-y-3 rounded-md border bg-background p-3'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <span className='font-medium'>
                          {request.toolCall.name}
                        </span>
                        <span className='text-xs text-muted-foreground'>
                          {request.status === 'stale' ? (
                            <LocalizedText text={'请求已失效'} />
                          ) : busy ? (
                            <LocalizedText text={'正在提交…'} />
                          ) : (
                            <LocalizedText text={'等待你的决定'} />
                          )}
                        </span>
                      </div>
                      <DetailDialog
                        trigger={<LocalizedText text={'查看脱敏参数摘要'} />}
                        title={<LocalizedText text={'脱敏参数摘要'} />}
                        description={request.toolCall.name}
                        triggerClassName='h-auto px-0 py-0 text-xs text-muted-foreground underline'
                        contentClassName='sm:max-w-2xl'
                      >
                        <pre className='max-h-[60vh] overflow-auto rounded bg-muted/40 p-3 text-xs break-words whitespace-pre-wrap'>
                          {summarizeToolArguments(request.toolCall.input)}
                        </pre>
                      </DetailDialog>
                      {request.error && (
                        <p
                          role='alert'
                          className={`text-sm ${request.status === 'stale' ? 'text-muted-foreground' : 'text-destructive'}`}
                        >
                          {request.error}
                        </p>
                      )}
                      <div className='flex justify-end gap-2'>
                        {request.status === 'stale' ? (
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            onClick={() => {
                              dispatch({
                                type: 'confirmation/dismiss',
                                key: request.key,
                              })
                            }}
                          >
                            <LocalizedText text={'关闭'} />
                          </Button>
                        ) : (
                          <>
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              disabled={disabled}
                              onClick={() =>
                                void submitConfirmation(request, false)
                              }
                            >
                              <LocalizedText text={'拒绝'} />
                            </Button>
                            <Button
                              type='button'
                              size='sm'
                              variant='destructive'
                              disabled={disabled}
                              onClick={() =>
                                void submitConfirmation(request, true)
                              }
                            >
                              {busy ? (
                                <Loader2 className='mr-2 size-3.5 animate-spin' />
                              ) : null}
                              <LocalizedText text={'允许并继续'} />
                            </Button>
                          </>
                        )}
                      </div>
                    </article>
                  )
                })}
              </section>
            )}
            {activeExternalRequests.length > 0 && (
              <section
                aria-label={t('外部任务结果')}
                className='space-y-3 rounded-lg border border-sky-500/40 bg-sky-500/5 p-4'
              >
                <div>
                  <h3 className='font-medium'>
                    <LocalizedText text={'等待提交外部任务结果'} />
                  </h3>
                  <p className='mt-1 text-sm text-muted-foreground'>
                    <LocalizedText
                      text={
                        '这些任务需要由外部执行器处理。请只提交任务结果；不要输入密码、访问令牌、密钥或其他凭据。提交内容会保存到当前会话。'
                      }
                    />
                  </p>
                </div>
                {activeExternalRequests.map((request) => {
                  const busy = request.status === 'submitting'
                  const disabled =
                    busy || request.status === 'stale' || accessDenied
                  return (
                    <article
                      key={request.key}
                      className='space-y-3 rounded-md border bg-background p-3'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <span className='font-medium'>
                          {request.toolCall.name}
                        </span>
                        <span className='text-xs text-muted-foreground'>
                          {request.status === 'stale' ? (
                            <LocalizedText text={'请求已失效'} />
                          ) : busy ? (
                            <LocalizedText text={'正在提交…'} />
                          ) : (
                            <LocalizedText text={'等待外部结果'} />
                          )}
                        </span>
                      </div>
                      <DetailDialog
                        trigger={
                          <LocalizedText text={'查看脱敏任务参数摘要'} />
                        }
                        title={<LocalizedText text={'脱敏任务参数摘要'} />}
                        description={request.toolCall.name}
                        triggerClassName='h-auto px-0 py-0 text-xs text-muted-foreground underline'
                        contentClassName='sm:max-w-2xl'
                      >
                        <pre className='max-h-[60vh] overflow-auto rounded bg-muted/40 p-3 text-xs break-words whitespace-pre-wrap'>
                          {summarizeToolArguments(request.toolCall.input)}
                        </pre>
                      </DetailDialog>
                      {request.status !== 'stale' && (
                        <div className='space-y-2'>
                          <Label htmlFor={`external-result-${request.key}`}>
                            <LocalizedText text={'外部任务说明 / 结果'} />
                          </Label>
                          <Textarea
                            id={`external-result-${request.key}`}
                            maxLength={MAX_EXTERNAL_RESULT_CHARS}
                            className='min-h-24 resize-y'
                            value={request.output}
                            disabled={disabled}
                            placeholder='填写外部执行器返回的文本结果…'
                            onChange={(event) =>
                              dispatch({
                                type: 'external/edit',
                                request,
                                output: event.target.value,
                              })
                            }
                          />
                          <p className='text-xs text-muted-foreground'>
                            <LocalizedText text={'最多 '} />
                            {MAX_EXTERNAL_RESULT_CHARS}{' '}
                            <LocalizedText
                              text={' 个字符。常见凭据格式会在发送前脱敏。'}
                            />
                          </p>
                        </div>
                      )}
                      {request.error && (
                        <p
                          role='alert'
                          className={`text-sm ${request.status === 'stale' ? 'text-muted-foreground' : 'text-destructive'}`}
                        >
                          {request.error}
                        </p>
                      )}
                      <div className='flex justify-end gap-2'>
                        {request.status === 'stale' ? (
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            onClick={() => {
                              dispatch({
                                type: 'external/dismiss',
                                key: request.key,
                              })
                            }}
                          >
                            <LocalizedText text={'关闭'} />
                          </Button>
                        ) : (
                          <>
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              disabled={disabled}
                              onClick={() =>
                                void submitExternalResult(request, true)
                              }
                            >
                              <LocalizedText text={'取消外部任务'} />
                            </Button>
                            <Button
                              type='button'
                              size='sm'
                              disabled={disabled || !request.output.trim()}
                              onClick={() => void submitExternalResult(request)}
                            >
                              {busy ? (
                                <Loader2 className='mr-2 size-3.5 animate-spin' />
                              ) : null}
                              <LocalizedText text={'提交结果'} />
                            </Button>
                          </>
                        )}
                      </div>
                    </article>
                  )
                })}
              </section>
            )}
            {toolTimeline.length > 0 && (
              <section
                aria-label={t('工具执行时间线')}
                className='space-y-2 rounded-lg border p-3'
              >
                <h3 className='text-sm font-medium'>
                  <LocalizedText text={'工具执行'} />
                </h3>
                {toolTimeline.map((tool) => {
                  const result = tool.resultText
                    ? redactToolText(tool.resultText)
                    : ''
                  return (
                    <article
                      key={tool.id}
                      className='space-y-2 rounded-md border bg-card p-3'
                    >
                      <header className='flex flex-wrap items-center justify-between gap-2 text-sm'>
                        <span className='font-medium'>{tool.name}</span>
                        <div className='flex items-center gap-2'>
                          <span className='text-xs text-muted-foreground'>
                            {tool.startedAt &&
                              `开始 ${formatTimelineTime(tool.startedAt)}`}
                            {tool.finishedAt &&
                              ` · 结束 ${formatTimelineTime(tool.finishedAt)}`}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs ${tool.state === 'error' ? 'bg-destructive/10 text-destructive' : tool.state === 'success' ? 'bg-primary/10 text-primary' : tool.state === 'awaiting_confirmation' || tool.state === 'awaiting_external_result' ? 'bg-amber-500/10 text-amber-700' : 'bg-muted text-muted-foreground'}`}
                          >
                            {toolStateLabel(tool.state)}
                          </span>
                        </div>
                      </header>
                      {tool.state === 'error' && (
                        <p className='text-sm text-destructive'>
                          {result ? (
                            `${result.slice(0, 240)}${result.length > 240 ? '…' : ''}`
                          ) : (
                            <LocalizedText
                              text={
                                '工具执行失败，服务端未返回可显示的错误详情。'
                              }
                            />
                          )}
                        </p>
                      )}
                      {tool.argumentsSummary && (
                        <DetailDialog
                          trigger={<LocalizedText text={'查看脱敏参数摘要'} />}
                          title={<LocalizedText text={'脱敏参数摘要'} />}
                          description={tool.name}
                          triggerClassName='h-auto px-0 py-0 text-xs text-muted-foreground underline'
                          contentClassName='sm:max-w-2xl'
                        >
                          <pre className='max-h-[60vh] overflow-auto rounded bg-muted/40 p-3 text-xs break-words whitespace-pre-wrap'>
                            {tool.argumentsSummary}
                          </pre>
                        </DetailDialog>
                      )}
                      {result &&
                        [
                          'success',
                          'error',
                          'interrupted',
                          'denied',
                          'finished',
                        ].includes(tool.state) && (
                          <DetailDialog
                            trigger={
                              <LocalizedText
                                text={
                                  tool.resultTruncated
                                    ? '查看脱敏工具结果（已截断）'
                                    : '查看脱敏工具结果'
                                }
                              />
                            }
                            title={<LocalizedText text={'脱敏工具结果'} />}
                            description={tool.name}
                            triggerClassName='h-auto px-0 py-0 text-xs text-muted-foreground underline'
                            contentClassName='sm:max-w-2xl'
                          >
                            <pre className='max-h-[60vh] overflow-auto rounded bg-muted/40 p-3 text-xs break-words whitespace-pre-wrap'>
                              {result}
                              {tool.resultTruncated ? (
                                <LocalizedText text={'\n…结果过长，已截断'} />
                              ) : (
                                <LocalizedText text={''} />
                              )}
                            </pre>
                          </DetailDialog>
                        )}
                    </article>
                  )
                })}
              </section>
            )}
            {streamError && (
              <div className='flex flex-wrap items-center justify-between gap-2 text-sm text-destructive'>
                <span>{streamError}</span>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => dispatch({ type: 'stream/retry' })}
                >
                  <LocalizedText text={'重试消息流'} />
                </Button>
              </div>
            )}
            <div className='space-y-3 rounded-lg border p-3'>
              <Textarea
                aria-label={t('输入消息')}
                placeholder='输入消息…'
                className='min-h-24 resize-y border-0 shadow-none focus-visible:ring-0'
                value={text}
                disabled={sending || submitting || accessDenied || voiceBusy}
                onChange={(event) =>
                  dispatch({
                    type: 'composer/text-changed',
                    value: event.target.value,
                  })
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    void send()
                  }
                }}
              />
              <div className='flex flex-wrap items-center justify-between gap-3 border-t pt-3'>
                <div className='min-w-0 flex-1'>
                  <DetailDialog
                    trigger={
                      <>
                        <Paperclip className='size-4' />
                        <LocalizedText text={'引用 Workspace 附件'} />
                        {selectedAttachments.length ? (
                          `（${selectedAttachments.length}）`
                        ) : (
                          <LocalizedText text={''} />
                        )}
                      </>
                    }
                    title={<LocalizedText text={'引用 Workspace 附件'} />}
                    description='选中的文件内容会作为消息附件发送，合计上限 5 MiB。'
                    triggerClassName='h-auto justify-start px-0 text-sm text-muted-foreground'
                    contentClassName='sm:max-w-xl'
                  >
                    <div className='max-h-64 space-y-1 overflow-y-auto rounded border p-2'>
                      {attachments.isLoading ? (
                        <p className='text-xs text-muted-foreground'>
                          <LocalizedText text={'正在加载附件…'} />
                        </p>
                      ) : attachments.data?.items.length ? (
                        attachments.data.items.map((attachment) => (
                          <label
                            key={attachment.attachment_id}
                            className='flex items-center gap-2 rounded px-1 py-1 text-xs hover:bg-accent'
                          >
                            <Checkbox
                              checked={selectedAttachments.includes(
                                attachment.attachment_id
                              )}
                              disabled={
                                sending ||
                                submitting ||
                                (!selectedAttachments.includes(
                                  attachment.attachment_id
                                ) &&
                                  pickedBytes + attachment.size_bytes >
                                    MAX_CHAT_ATTACHMENT_BYTES)
                              }
                              onCheckedChange={() =>
                                toggleAttachment(attachment.attachment_id)
                              }
                            />
                            <span className='min-w-0 flex-1 truncate'>
                              {attachment.filename}
                            </span>
                            <span className='shrink-0 text-muted-foreground'>
                              {formatBytes(attachment.size_bytes)}
                            </span>
                          </label>
                        ))
                      ) : (
                        !attachments.isError && (
                          <p className='text-xs text-muted-foreground'>
                            <LocalizedText
                              text={'当前 Workspace 没有可引用的附件。'}
                            />
                          </p>
                        )
                      )}
                    </div>
                  </DetailDialog>
                  {pickedBytes > MAX_CHAT_ATTACHMENT_BYTES && (
                    <p role='alert' className='mt-1 text-xs text-destructive'>
                      <LocalizedText text={'附件总大小超过 5 MiB。'} />
                    </p>
                  )}
                </div>
                <div className='flex gap-2'>
                  <Button
                    type='button'
                    size='sm'
                    variant={voiceBusy ? 'destructive' : 'outline'}
                    disabled={
                      accessDenied ||
                      !config.realtime_model_config ||
                      realtimeVoice.state === 'error'
                    }
                    title={
                      config.realtime_model_config
                        ? voiceBusy
                          ? '停止实时语音'
                          : '开始实时语音'
                        : '请先配置实时语音模型'
                    }
                    aria-label={
                      config.realtime_model_config
                        ? voiceBusy
                          ? '停止实时语音'
                          : '开始实时语音'
                        : '请先配置实时语音模型'
                    }
                    onClick={() => void realtimeVoice.toggle()}
                  >
                    {realtimeVoice.state === 'connecting' ? (
                      <Loader2 className='mr-2 size-4 animate-spin' />
                    ) : voiceBusy ? (
                      <MicOff className='mr-2 size-4' />
                    ) : (
                      <Mic className='mr-2 size-4' />
                    )}
                    {realtimeVoice.state === 'connecting'
                      ? '连接中…'
                      : voiceBusy
                        ? '停止语音'
                        : '开始语音'}
                  </Button>
                  {(sending ||
                    initiallyRunning ||
                    initialStatus === 'awaiting_permission' ||
                    initialStatus === 'awaiting_external_result' ||
                    runStatus.data?.status === 'running' ||
                    runStatus.data?.status === 'awaiting_permission' ||
                    runStatus.data?.status === 'awaiting_external_result') && (
                    <Button
                      type='button'
                      size='sm'
                      variant='destructive'
                      disabled={interruptPending || accessDenied}
                      onClick={() => void interrupt()}
                    >
                      {interruptPending ? (
                        <Loader2 className='mr-2 size-4 animate-spin' />
                      ) : (
                        <Square className='mr-2 size-3.5 fill-current' />
                      )}
                      {interruptPending ? (
                        <LocalizedText text={'正在请求中断…'} />
                      ) : stopRequested ? (
                        <LocalizedText text={'等待停止…'} />
                      ) : (
                        <LocalizedText text={'中断生成'} />
                      )}
                    </Button>
                  )}
                  <Button
                    type='button'
                    disabled={
                      sending ||
                      submitting ||
                      accessDenied ||
                      voiceBusy ||
                      !config.chat_model_config ||
                      (!text.trim() && !pickedAttachments.length) ||
                      pickedBytes > MAX_CHAT_ATTACHMENT_BYTES
                    }
                    onClick={() => void send()}
                  >
                    {sending || submitting ? (
                      <Loader2 className='mr-2 size-4 animate-spin' />
                    ) : (
                      <Send className='mr-2 size-4' />
                    )}
                    {submitting ? (
                      <LocalizedText text={'提交中…'} />
                    ) : sending ? (
                      <LocalizedText text={'生成中…'} />
                    ) : (
                      <LocalizedText text={'发送'} />
                    )}
                  </Button>
                </div>
              </div>
            </div>
            <p className='text-xs text-muted-foreground'>
              {streamConnected ? (
                <LocalizedText
                  text={
                    '实时消息流已连接。待确认工具请求仅作用于当前 Workspace 和会话。'
                  }
                />
              ) : (
                <LocalizedText
                  text={
                    '正在连接实时消息流；已收到的助手文本和工具状态会保留，连接失败时可重试。'
                  }
                />
              )}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KiB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}
