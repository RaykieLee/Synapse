import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  Eye,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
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
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { AgentPagesNav } from './agent-pages-nav'
import {
  createAgent,
  deleteAgent,
  listAgents,
  updateAgent,
  type AgentPublic,
} from './api/agents'
import { listCredentials } from './api/credentials'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from './api/request-meta'
import { AgentConfigFields, agentSettings } from './agent-config-fields'
import { ModelSelector } from './model-selector'
import { RagBindingFields, defaultRagBinding } from './rag-binding'
import type { RagBinding } from './api/generated'
import {
  computeAgentScopePermissions,
  type ResourceScope,
} from './permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from './shared-badges'

type ScopeFilter = 'all' | ResourceScope

interface AgentFormState {
  mode: 'create' | 'edit'
  target?: AgentPublic
  name: string
  description: string
  systemPrompt: string
  scope: ResourceScope
  defaultCredentialId: string
  defaultModel: string
  behavior: ReturnType<typeof agentSettings>
  ragBinding: RagBinding
  errorMessage: string | null
  errorRequestId: string | null
}

function emptyAgentForm(): AgentFormState {
  return {
    mode: 'create',
    name: '',
    description: '',
    systemPrompt: '',
    scope: 'personal',
    defaultCredentialId: '',
    defaultModel: '',
    behavior: agentSettings(),
    ragBinding: defaultRagBinding,
    errorMessage: null,
    errorRequestId: null,
  }
}

export function AgentsPage({ workspaceId }: { workspaceId: string }) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspace = useActiveWorkspace()
  const queryClient = useQueryClient()

  const perms = computeAgentScopePermissions({
    permissions,
    isSuperuser: Boolean(user?.is_superuser),
    workspace: activeWorkspace,
  })

  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<AgentFormState>(emptyAgentForm)
  const [inspectTarget, setInspectTarget] = useState<AgentPublic | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AgentPublic | null>(null)
  const [deleteError, setDeleteError] = useState<{
    message: string
    requestId?: string
  } | null>(null)

  const searchInputId = useId()
  const nameInputId = useId()
  const descInputId = useId()
  const promptInputId = useId()

  const agentsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'agents',
    ),
    queryFn: () => listAgents({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const credentialsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'credentials',
    ),
    queryFn: () => listCredentials({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const invalidateAgents = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'agents',
      ),
    })
  }

  const saveMutation = useMutation({
    mutationFn: async (current: AgentFormState) => {
      const requestId = createClientRequestId()
      const credId = current.defaultCredentialId.trim() || null
      const modelId = current.defaultModel.trim() || null
      try {
        if (current.mode === 'create') {
          return await createAgent({
            workspaceId,
            requestId,
            body: {
              name: current.name.trim(),
              description: current.description.trim(),
              system_prompt: current.systemPrompt,
              scope: current.scope,
              default_credential_id: credId,
              default_model: modelId,
              ...current.behavior,
              rag_binding: current.ragBinding,
            },
          })
        }
        return await updateAgent({
          workspaceId,
          agentId: current.target!.id,
          requestId,
          body: {
            name: current.name.trim(),
            description: current.description.trim(),
            system_prompt: current.systemPrompt,
            default_credential_id: credId,
            default_model: modelId,
            ...current.behavior,
            rag_binding: current.ragBinding,
          },
        })
      } catch (err) {
        if (err instanceof ApiError) {
          throw Object.assign(err, { clientRequestId: requestId })
        }
        throw err
      }
    },
    onSuccess: async () => {
      toast.success('智能体配置已保存')
      setFormOpen(false)
      setForm(emptyAgentForm())
      await invalidateAgents()
    },
    onError: async (error: unknown) => {
      const rid =
        extractErrorRequestId(
          error,
          (error as { clientRequestId?: string })?.clientRequestId,
        ) ?? null
      if (error instanceof ApiError && error.status === 404) {
        toast.error('目标智能体或凭据不存在、已被删除或无权访问')
        setFormOpen(false)
        await invalidateAgents()
        return
      }
      setForm((prev) => ({
        ...prev,
        errorMessage: formatApiErrorMessage(error, '保存智能体失败，请核对输入后重试'),
        errorRequestId: rid,
      }))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (target: AgentPublic) => {
      const requestId = createClientRequestId()
      try {
        await deleteAgent({ workspaceId, agentId: target.id, requestId })
      } catch (err) {
        if (err instanceof ApiError) {
          throw Object.assign(err, { clientRequestId: requestId })
        }
        throw err
      }
    },
    onSuccess: async (_data, target) => {
      toast.success(`已删除智能体「${target.name}」`)
      setDeleteTarget(null)
      setDeleteError(null)
      await invalidateAgents()
    },
    onError: async (error: unknown) => {
      const rid = extractErrorRequestId(
        error,
        (error as { clientRequestId?: string })?.clientRequestId,
      )
      if (error instanceof ApiError && error.status === 404) {
        setDeleteTarget(null)
        setDeleteError(null)
        toast.error('该智能体不存在或已被删除')
        await invalidateAgents()
        return
      }
      setDeleteError({
        message: formatApiErrorMessage(error, '删除智能体失败'),
        requestId: rid,
      })
    },
  })

  const allAgents = agentsQuery.data?.items ?? []
  const allCredentials = credentialsQuery.data?.items ?? []
  const selectableFormCredentials =
    form.scope === 'workspace'
      ? allCredentials.filter((c) => c.scope === 'workspace')
      : allCredentials

  const normalizedQuery = searchKeyword.trim().toLowerCase()
  const filteredAgents = allAgents.filter((agent) => {
    if (scopeFilter !== 'all' && agent.scope !== scopeFilter) return false
    if (!normalizedQuery) return true
    return (
      agent.name.toLowerCase().includes(normalizedQuery) ||
      agent.description.toLowerCase().includes(normalizedQuery)
    )
  })

  const openCreate = () => {
    setForm(emptyAgentForm())
    setFormOpen(true)
  }

  const openEdit = (agent: AgentPublic) => {
    setForm({
      mode: 'edit',
      target: agent,
      name: agent.name,
      description: agent.description,
      systemPrompt: agent.system_prompt,
      scope: agent.scope,
      defaultCredentialId: agent.default_credential_id ?? '',
      defaultModel: agent.default_model ?? '',
      behavior: agentSettings(agent),
      ragBinding: agent.rag_binding ?? defaultRagBinding,
      errorMessage: null,
      errorRequestId: null,
    })
    setFormOpen(true)
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (saveMutation.isPending) return
    if (!form.name.trim()) {
      setForm((prev) => ({
        ...prev,
        errorMessage: '请输入智能体名称',
      }))
      return
    }
    if (
      Boolean(form.defaultCredentialId.trim()) !== Boolean(form.defaultModel.trim())
    ) {
      setForm((prev) => ({
        ...prev,
        errorMessage: '预设默认模型时需同时选定凭据与可用模型，或两者均留空。',
      }))
      return
    }
    saveMutation.mutate(form)
  }

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
        <AgentPagesNav workspaceId={workspaceId} />
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  return (
    <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
        <div className='space-y-1 min-w-0'>
          <h1 className='text-2xl font-semibold tracking-tight'>智能体</h1>
          <p className='text-sm text-muted-foreground'>
            创建与复用工作空间共享或个人私有的智能体设定；所有空间活跃成员均可在个人会话中调用空间共享智能体。
          </p>
        </div>
        {perms.canConfigure && (
          <Button
            type='button'
            onClick={openCreate}
            className='min-h-11 shrink-0 gap-1.5'
          >
            <Plus className='size-4' aria-hidden='true' />
            <span>新建智能体</span>
          </Button>
        )}
      </div>

      <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div
          className='flex flex-wrap items-center gap-2'
          role='group'
          aria-label='按作用域筛选智能体'
        >
          {(
            [
              { key: 'all', label: `全部（${allAgents.length}）` },
              {
                key: 'workspace',
                label: `空间共享（${allAgents.filter((a) => a.scope === 'workspace').length}）`,
              },
              {
                key: 'personal',
                label: `个人私有（${allAgents.filter((a) => a.scope === 'personal').length}）`,
              },
            ] as const
          ).map(({ key, label }) => (
            <Button
              key={key}
              type='button'
              size='sm'
              variant={scopeFilter === key ? 'secondary' : 'outline'}
              onClick={() => setScopeFilter(key)}
              aria-pressed={scopeFilter === key}
              className='min-h-11'
            >
              {label}
            </Button>
          ))}
        </div>

        <div className='relative w-full sm:w-64'>
          <Label htmlFor={searchInputId} className='sr-only'>
            搜索智能体名称或简介
          </Label>
          <Search
            className='text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2'
            aria-hidden='true'
          />
          <Input
            id={searchInputId}
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            placeholder='搜索智能体名称或简介…'
            className='min-h-11 pl-9'
          />
        </div>
      </div>

      {agentsQuery.isLoading ? (
        <div className='grid gap-4 md:grid-cols-2'>
          {[0, 1, 2, 3].map((idx) => (
            <Card key={idx}>
              <CardContent className='space-y-3 p-4'>
                <Skeleton className='h-5 w-44' />
                <Skeleton className='h-4 w-full' />
                <Skeleton className='h-10 w-32' />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : agentsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>无法加载智能体列表</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {formatApiErrorMessage(
                agentsQuery.error,
                '读取工作空间智能体列表失败。',
              )}
            </p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(agentsQuery.error)}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void agentsQuery.refetch()}
              className='min-h-11 gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : filteredAgents.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-start gap-3 p-6'>
            <div className='flex items-center gap-2 text-muted-foreground'>
              <Bot className='size-5' aria-hidden='true' />
              <p className='text-sm'>
                {allAgents.length === 0
                  ? perms.canConfigure
                    ? '当前工作空间尚未配置智能体，创建一个即可开始对话。'
                    : '当前工作空间暂无可用智能体，请联系具备配置权限的管理员创建。'
                  : '未找到匹配的智能体。'}
              </p>
            </div>
            {allAgents.length === 0 && perms.canConfigure ? (
              <Button type='button' onClick={openCreate} className='min-h-11'>
                创建第一个智能体
              </Button>
            ) : (
              allAgents.length > 0 && (
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => {
                    setScopeFilter('all')
                    setSearchKeyword('')
                  }}
                  className='min-h-11'
                >
                  清除筛选条件
                </Button>
              )
            )}
          </CardContent>
        </Card>
      ) : (
        <div className='grid gap-4 md:grid-cols-2'>
          {filteredAgents.map((agent) => {
            const ownerLabel =
              agent.scope === 'workspace'
                ? `创建者：${agent.owner_display_name || '空间成员'}${agent.owner_user_id === user?.id ? '（由我创建）' : ''}`
                : '仅自己可见'

            return (
              <Card key={agent.id} className='flex flex-col justify-between'>
                <CardHeader className='space-y-2 pb-3'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <CardTitle className='text-base break-words'>
                      {agent.name}
                    </CardTitle>
                    <ScopeBadge scope={agent.scope} />
                  </div>
                  <CardDescription className='line-clamp-2 text-xs'>
                    {agent.description ||
                      agent.system_prompt ||
                      '暂无简介或系统提示词'}
                  </CardDescription>
                  <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
                    <span>{ownerLabel}</span>
                    {agent.default_model ? (
                      <Badge variant='outline' className='font-mono text-xs'>
                        {agent.default_credential_id
                          ? agent.default_credential_name || '已绑凭据'
                          : '网关路由'}{' '}
                        · {agent.default_model}
                      </Badge>
                    ) : (
                      <span>未预设默认模型（对话时选择）</span>
                    )}
                    {agent.default_credential_id &&
                      !agent.default_credential_available && (
                        <Badge variant='destructive' className='text-xs'>
                          关联凭据不可用，请重新配置
                        </Badge>
                      )}
                  </div>
                </CardHeader>

                <CardContent className='flex flex-wrap items-center gap-2 pt-0'>
                  {perms.canExecute && (
                    <Button size='sm' asChild className='min-h-11 gap-1.5'>
                      <Link
                        to='/w/$workspaceId/chat'
                        params={{ workspaceId }}
                        search={{ agentId: agent.id }}
                      >
                        <MessageSquare className='size-3.5' aria-hidden='true' />
                        <span>使用对话</span>
                      </Link>
                    </Button>
                  )}
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={() => setInspectTarget(agent)}
                    className='min-h-11 gap-1.5'
                  >
                    <Eye className='size-3.5' aria-hidden='true' />
                    <span>查看详情</span>
                  </Button>
                  {agent.can_edit && (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => openEdit(agent)}
                      className='min-h-11 gap-1.5'
                    >
                      <Pencil className='size-3.5' aria-hidden='true' />
                      <span>编辑</span>
                    </Button>
                  )}
                  {agent.can_delete && (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => {
                        setDeleteError(null)
                        setDeleteTarget(agent)
                      }}
                      className='min-h-11 gap-1.5 text-destructive hover:text-destructive'
                    >
                      <Trash2 className='size-3.5' aria-hidden='true' />
                      <span>删除</span>
                    </Button>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog
        open={Boolean(inspectTarget)}
        onOpenChange={(open) => {
          if (!open) setInspectTarget(null)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-xl'>
          {inspectTarget && (
            <>
              <DialogHeader>
                <div className='flex flex-wrap items-center gap-2'>
                  <DialogTitle>{inspectTarget.name}</DialogTitle>
                  <ScopeBadge scope={inspectTarget.scope} />
                </div>
                <DialogDescription>
                  {inspectTarget.description || '无补充说明'}
                </DialogDescription>
              </DialogHeader>
              <div className='space-y-3 text-sm'>
                <div>
                  <p className='mb-1 text-xs font-medium text-muted-foreground'>
                    默认模型配置
                  </p>
                  <p className='font-mono text-xs'>
                    {inspectTarget.default_model
                      ? `${inspectTarget.default_credential_id ? (inspectTarget.default_credential_name || inspectTarget.default_credential_id) : '网关路由直连'} · ${inspectTarget.default_model}`
                      : '未预设默认模型'}
                  </p>
                </div>
                <div>
                  <p className='mb-1 text-xs font-medium text-muted-foreground'>
                    系统提示词（System Prompt）
                  </p>
                  <pre className='max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-3 text-xs'>
                    {inspectTarget.system_prompt || '（未设置系统提示词）'}
                  </pre>
                </div>
              </div>
              <AgentConfigFields settings={agentSettings(inspectTarget)} readOnly />
              <DialogFooter>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => setInspectTarget(null)}
                  className='min-h-11'
                >
                  关闭
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={formOpen}
        onOpenChange={(next) => {
          if (saveMutation.isPending) return
          setFormOpen(next)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-2xl'>
          <form onSubmit={handleSubmit} className='space-y-4'>
            <DialogHeader>
              <DialogTitle>
                {form.mode === 'create' ? '新建智能体' : '编辑智能体'}
              </DialogTitle>
              <DialogDescription>
                配置智能体角色名称、系统提示词与可选默认网关模型绑定。
              </DialogDescription>
            </DialogHeader>

            {form.errorMessage && (
              <Alert variant='destructive' role='alert'>
                <AlertTitle>保存失败</AlertTitle>
                <AlertDescription>
                  <p>{form.errorMessage}</p>
                  <RequestIdCopyLine requestId={form.errorRequestId} />
                </AlertDescription>
              </Alert>
            )}

            <div className='space-y-1.5'>
              <Label htmlFor={nameInputId}>智能体名称</Label>
              <Input
                id={nameInputId}
                value={form.name}
                maxLength={120}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    name: e.target.value,
                    errorMessage: null,
                  }))
                }
                placeholder='例如：代码评审助手'
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={descInputId}>简介（可选）</Label>
              <Input
                id={descInputId}
                value={form.description}
                maxLength={1000}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder='一句话说明智能体适用场景'
              />
            </div>

            <div className='space-y-2'>
              <Label>作用域</Label>
              {form.mode === 'create' ? (
                <div className='grid gap-2 sm:grid-cols-2'>
                  {(
                    [
                      {
                        value: 'personal',
                        title: '个人私有',
                        desc: '仅本人可见、配置并在会话中使用',
                      },
                      {
                        value: 'workspace',
                        title: '空间共享',
                        desc: '同工作空间活跃成员均可用于发起个人会话',
                      },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer flex-col gap-1 rounded-md border p-3 text-sm ${
                        form.scope === option.value
                          ? 'border-primary bg-primary/5'
                          : 'border-border'
                      }`}
                    >
                      <div className='flex items-center gap-2 font-medium'>
                        <input
                          type='radio'
                          name='agent-scope'
                          value={option.value}
                          checked={form.scope === option.value}
                          onChange={() => {
                            const nextScope = option.value
                            const selectedCred = allCredentials.find(
                              (c) => c.id === form.defaultCredentialId,
                            )
                            const clearPersonalCred =
                              nextScope === 'workspace' &&
                              selectedCred?.scope === 'personal'
                            setForm((prev) => ({
                              ...prev,
                              scope: nextScope,
                              defaultCredentialId: clearPersonalCred
                                ? ''
                                : prev.defaultCredentialId,
                              defaultModel: clearPersonalCred
                                ? ''
                                : prev.defaultModel,
                            }))
                          }}
                        />
                        <span>{option.title}</span>
                      </div>
                      <span className='text-xs text-muted-foreground'>
                        {option.desc}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <div className='flex items-center gap-2 rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground'>
                  <ScopeBadge scope={form.scope} />
                  <span>智能体创建后不可更改作用域</span>
                </div>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={promptInputId}>系统提示词（System Prompt）</Label>
              <Textarea
                id={promptInputId}
                rows={5}
                value={form.systemPrompt}
                maxLength={16000}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, systemPrompt: e.target.value }))
                }
                placeholder='设定智能体身份、目标与回答规范…'
              />
            </div>

            <div className='rounded-md border p-3'>
              <p className='mb-3 text-sm font-medium'>默认模型配置（可选）</p>
              <ModelSelector
                workspaceId={workspaceId}
                credentials={selectableFormCredentials}
                credentialId={form.defaultCredentialId}
                model={form.defaultModel}
                canConfigureCredentials={perms.canConfigure}
                allowEmpty
                helperNote={
                  form.scope === 'workspace'
                    ? '可直接选择模型网关中已启用的路由组（无需额外配置密钥）；若切换自定义凭据，空间共享智能体仅可绑定「空间共享」凭据。'
                    : '可直接选择模型网关路由组（免密钥），也可切换绑定自定义凭据或留空在对话时再选。'
                }
                onCredentialChange={(nextId) =>
                  setForm((prev) => ({ ...prev, defaultCredentialId: nextId }))
                }
                onModelChange={(nextModel) =>
                  setForm((prev) => ({ ...prev, defaultModel: nextModel }))
                }
              />
            </div>

            <RagBindingFields workspaceId={workspaceId} binding={form.ragBinding} shared={form.scope === 'workspace'}
              change={(ragBinding) => setForm((previous) => ({ ...previous, ragBinding }))} />

            <AgentConfigFields settings={form.behavior}
              change={(behavior) => setForm((previous) => ({ ...previous, behavior }))} />

            <DialogFooter className='gap-2 sm:gap-0'>
              <Button
                type='button'
                variant='outline'
                disabled={saveMutation.isPending}
                onClick={() => setFormOpen(false)}
                className='min-h-11'
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={saveMutation.isPending}
                className='min-h-11 gap-1.5'
              >
                {saveMutation.isPending && (
                  <Loader2
                    className='size-4 animate-spin'
                    aria-hidden='true'
                  />
                )}
                <span>保存智能体</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (deleteMutation.isPending) return
          if (!open) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除智能体？</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className='space-y-3 text-sm'>
                {deleteTarget && (
                  <div className='flex flex-wrap items-center gap-2 font-medium text-foreground'>
                    <span>{deleteTarget.name}</span>
                    <ScopeBadge scope={deleteTarget.scope} />
                  </div>
                )}
                {deleteTarget?.scope === 'workspace' ? (
                  <p>
                    同工作空间成员将无法再使用该智能体新建对话；已产生的个人历史会话仍可只读查看。
                  </p>
                ) : (
                  <p>删除后无法恢复，历史关联会话将标记原智能体已移除。</p>
                )}
                {deleteError && (
                  <Alert variant='destructive' role='alert'>
                    <AlertDescription>
                      <p>{deleteError.message}</p>
                      <RequestIdCopyLine requestId={deleteError.requestId} />
                    </AlertDescription>
                  </Alert>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={deleteMutation.isPending}
              className='min-h-11'
            >
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (deleteTarget) deleteMutation.mutate(deleteTarget)
              }}
              className='min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              {deleteMutation.isPending ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
