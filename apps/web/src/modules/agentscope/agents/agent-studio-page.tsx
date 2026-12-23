import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { createAgent, deleteAgent, getAgent } from '../api/agents'
import { listCredentials, listGatewayModels } from '../api/credentials'
import { nativeKnowledge } from '../api/native-knowledge'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { listManagedResources } from '../api/resources'
import { computeAgentScopePermissions } from '../permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  WorkspaceReadOnlyBanner,
} from '../shared-badges'
import { AdvancedTab } from './components/advanced-tab'
import { CapabilitiesTab } from './components/capabilities-tab'
import {
  DigitalEmployeeAvatar,
  inferEmployeeRole,
} from './components/digital-employee-avatar'
import { ModelRoutingTab } from './components/model-routing-tab'
import { PersonaTab, type StudioTabValue } from './components/persona-tab'
import { PlaygroundPane } from './components/playground-pane'
import { RiskApprovalTab } from './components/risk-approval-tab'
import { useAgentDraft } from './hooks/use-agent-draft'
import { agentDraftSchema, draftToRequestBody } from './schema'

const TAB_TRIGGER_CLASS =
  'relative h-11 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0.5 py-0 text-[13px] font-medium text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none sm:text-sm dark:data-[state=active]:border-foreground dark:data-[state=active]:bg-transparent'

export function AgentStudioPage({
  workspaceId,
  agentId,
}: {
  workspaceId: string
  agentId?: string
}) {
  const mode = agentId ? 'edit' : 'create'
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspace = useActiveWorkspace()

  const [activeTab, setActiveTab] = useState<StudioTabValue>('persona')
  const [identityEditing, setIdentityEditing] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deleteError, setDeleteError] = useState<{
    message: string
    requestId?: string | null
  } | null>(null)

  const perms = computeAgentScopePermissions({
    permissions,
    isSuperuser: Boolean(user?.is_superuser),
    workspace: activeWorkspace,
  })

  const agentQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'agents',
      agentId,
    ),
    queryFn: () => getAgent({ workspaceId, agentId: agentId! }),
    enabled: Boolean(workspaceId && agentId && perms.canRead),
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

  const gatewayModelsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'models',
      { source: 'route_group' },
    ),
    queryFn: ({ signal }) => listGatewayModels({ workspaceId, signal }),
    enabled: Boolean(workspaceId && perms.canRead),
    retry: false,
  })

  const mcpQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'resources',
      'mcp',
      {},
    ),
    queryFn: () => listManagedResources({ workspaceId, kind: 'mcp' }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const skillsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'resources',
      'skill',
      {},
    ),
    queryFn: () => listManagedResources({ workspaceId, kind: 'skill' }),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const knowledgeSummaryQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'native-knowledge',
      'studio-summary',
    ),
    queryFn: () => nativeKnowledge.list(workspaceId, undefined, 1, 50),
    enabled: Boolean(workspaceId && perms.canRead),
  })

  const initialAgent = mode === 'edit' ? agentQuery.data : undefined
  const readOnly =
    mode === 'create'
      ? !perms.canConfigure
      : Boolean(initialAgent && !initialAgent.can_edit)

  const {
    draft,
    isDirty,
    error,
    isSaving,
    updateDraft,
    resetDraft,
    submit,
  } = useAgentDraft({
    workspaceId,
    mode,
    initialAgent,
    onCreated: (created) => {
      void navigate({
        to: '/w/$workspaceId/agent-library/$agentId',
        params: { workspaceId, agentId: created.id },
        replace: true,
      })
    },
  })

  const invalidateAgentsList = async () => {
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

  const duplicateMutation = useMutation({
    mutationFn: async () => {
      const requestId = createClientRequestId()
      const baseBody = draftToRequestBody(draft)
      const nextName = `${(draft.name.trim() || '智能体').slice(0, 114)}（副本）`
      return createAgent({
        workspaceId,
        requestId,
        body: {
          ...baseBody,
          name: nextName,
        },
      })
    },
    onSuccess: async (created) => {
      await invalidateAgentsList()
      toast.success(`已复制生成「${created.name}」`)
      void navigate({
        to: '/w/$workspaceId/agent-library/$agentId',
        params: { workspaceId, agentId: created.id },
      })
    },
    onError: (err: unknown) => {
      toast.error(formatApiErrorMessage(err, '复制智能体失败，请稍后重试。'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!agentId) throw new Error('智能体不存在')
      const requestId = createClientRequestId()
      try {
        await deleteAgent({ workspaceId, agentId, requestId })
      } catch (err) {
        if (err && typeof err === 'object') {
          ;(err as { clientRequestId?: string }).clientRequestId = requestId
        }
        throw err
      }
    },
    onSuccess: async () => {
      toast.success(`已删除智能体「${initialAgent?.name ?? draft.name}」`)
      setDeleteDialogOpen(false)
      setDeleteError(null)
      await invalidateAgentsList()
      void navigate({
        to: '/w/$workspaceId/agent-library',
        params: { workspaceId },
      })
    },
    onError: (err: unknown) => {
      setDeleteError({
        message: formatApiErrorMessage(err, '删除智能体失败，请稍后重试。'),
        requestId: extractErrorRequestId(
          err,
          (err as { clientRequestId?: string })?.clientRequestId,
        ),
      })
    },
  })

  const handleSave = () => {
    const validation = agentDraftSchema.safeParse(draft)
    if (!validation.success) {
      const firstIssue = String(validation.error.issues[0]?.path[0] ?? '')
      if (firstIssue === 'name' || firstIssue === 'description') {
        setActiveTab('persona')
        setIdentityEditing(true)
      } else if (firstIssue === 'summarySchemaText') {
        setActiveTab('advanced')
      }
    } else if (
      draft.behavior.chat_config?.invite_config?.invitable &&
      !(draft.behavior.chat_config.invite_config.invite_description?.trim() ?? '')
    ) {
      setActiveTab('advanced')
    }
    submit()
  }

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-[1360px] flex-col gap-5'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  if (mode === 'edit' && agentQuery.isLoading) {
    return (
      <div className='mx-auto flex w-full max-w-[1360px] flex-col gap-4'>
        <Skeleton className='h-14 w-full rounded-2xl' />
        <div className='grid gap-4 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]'>
          <Skeleton className='h-[36rem] w-full rounded-2xl' />
          <Skeleton className='h-[36rem] w-full rounded-2xl' />
        </div>
      </div>
    )
  }

  if (mode === 'edit' && (agentQuery.isError || !agentQuery.data)) {
    return (
      <div className='mx-auto flex w-full max-w-3xl flex-col gap-4 py-4'>
        <Button
          variant='ghost'
          size='sm'
          asChild
          className='w-fit gap-1.5 rounded-lg'
        >
          <Link to='/w/$workspaceId/agent-library' params={{ workspaceId }}>
            <ArrowLeft className='size-4' aria-hidden='true' />
            <span>返回智能体列表</span>
          </Link>
        </Button>
        <Alert variant='destructive' role='alert' className='rounded-xl'>
          <AlertTitle>无法加载智能体配置</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {formatApiErrorMessage(
                agentQuery.error,
                '智能体不存在或当前账号无访问权限。',
              )}
            </p>
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  const credentials = credentialsQuery.data?.items ?? []
  const gatewayModels = gatewayModelsQuery.data?.models ?? []
  const mcpItems = mcpQuery.data?.items ?? []
  const skillItems = skillsQuery.data?.items ?? []
  const knowledgeItems = (knowledgeSummaryQuery.data?.items ?? []).map((kb) => ({
    id: kb.id,
    name: kb.name,
  }))
  const roleLabel = inferEmployeeRole(draft.name, draft.description).label
  const displayName =
    draft.name.trim() || (mode === 'create' ? '新建智能体' : '未命名智能体')
  const selectedCredentialAvailable =
    initialAgent &&
    draft.defaultCredentialId &&
    draft.defaultCredentialId === initialAgent.default_credential_id
      ? initialAgent.default_credential_available
      : undefined
  const hasBrokenCredential = Boolean(
    selectedCredentialAvailable === false,
  )
  const hasPersonaError = Boolean(error?.fieldErrors?.name)
  const hasAdvancedError = Boolean(
    error?.fieldErrors?.summarySchemaText ||
      error?.fieldErrors?.inviteDescription,
  )
  const showOverflowMenu =
    mode === 'edit' && (perms.canExecute || Boolean(initialAgent?.can_delete))

  return (
    <div className='mx-auto flex w-full max-w-[1360px] flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-2xs'>
      {/* Unified Studio Top Toolbar */}
      <header className='flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-card px-4 py-3 sm:px-5'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <Button
            variant='outline'
            size='icon'
            asChild
            className='size-8 shrink-0 rounded-lg border-border/80 text-muted-foreground hover:text-foreground'
          >
            <Link
              to='/w/$workspaceId/agent-library'
              params={{ workspaceId }}
              aria-label='返回智能体列表'
              title='返回智能体列表'
            >
              <ArrowLeft className='size-4' aria-hidden='true' />
            </Link>
          </Button>
          <nav
            aria-label='智能体路径导航'
            className='flex min-w-0 items-center gap-1.5 text-sm'
          >
            <span className='hidden truncate text-muted-foreground sm:inline'>
              {activeWorkspace?.name || '默认空间'}
            </span>
            <ChevronRight
              className='hidden size-3.5 shrink-0 text-muted-foreground/70 sm:block'
              aria-hidden='true'
            />
            <Link
              to='/w/$workspaceId/agent-library'
              params={{ workspaceId }}
              className='hidden shrink-0 text-muted-foreground transition-colors hover:text-foreground sm:inline'
            >
              智能体
            </Link>
            <ChevronRight
              className='hidden size-3.5 shrink-0 text-muted-foreground/70 sm:block'
              aria-hidden='true'
            />
            <span className='truncate font-medium text-foreground'>
              {displayName}
            </span>
          </nav>
        </div>

        <div className='flex shrink-0 flex-wrap items-center gap-2'>
          {/* Save State Indicator */}
          {mode === 'create' ? (
            <span
              className={`inline-flex items-center gap-1.5 px-1 text-xs ${
                isDirty
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-muted-foreground'
              }`}
            >
              <span
                aria-hidden='true'
                className={`size-1.5 rounded-full ${
                  isDirty ? 'bg-amber-500' : 'bg-muted-foreground/50'
                }`}
              />
              <span>{isDirty ? '未保存修改' : '新建草稿'}</span>
            </span>
          ) : readOnly ? (
            <Badge variant='outline' className='text-[11px] font-normal'>
              只读
            </Badge>
          ) : isDirty ? (
            <div className='flex items-center gap-1.5'>
              <span className='inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300'>
                <span
                  aria-hidden='true'
                  className='size-1.5 rounded-full bg-amber-500'
                />
                <span>未保存修改</span>
              </span>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                disabled={isSaving}
                onClick={resetDraft}
                className='h-8 gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground'
              >
                <RotateCcw className='size-3.5' aria-hidden='true' />
                <span>放弃修改</span>
              </Button>
            </div>
          ) : (
            <span className='inline-flex items-center gap-1 px-1 text-xs text-emerald-700 dark:text-emerald-400'>
              <Check className='size-3.5' aria-hidden='true' />
              <span>已保存</span>
            </span>
          )}

          {mode === 'edit' && perms.canConfigure && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              disabled={duplicateMutation.isPending || isSaving}
              onClick={() => duplicateMutation.mutate()}
              className='h-8 gap-1.5 rounded-lg text-xs'
            >
              {duplicateMutation.isPending ? (
                <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              ) : (
                <Copy className='size-3.5' aria-hidden='true' />
              )}
              <span>复制</span>
            </Button>
          )}

          {showOverflowMenu && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type='button'
                  variant='outline'
                  size='icon'
                  aria-label='更多操作'
                  className='size-8 rounded-lg'
                >
                  <MoreHorizontal className='size-4' aria-hidden='true' />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-40'>
                {perms.canExecute && agentId && (
                  <DropdownMenuItem asChild>
                    <Link
                      to='/w/$workspaceId/chat'
                      params={{ workspaceId }}
                      search={{ agentId }}
                    >
                      <MessageSquare className='size-3.5' aria-hidden='true' />
                      <span>在对话中调试</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                {perms.canExecute && initialAgent?.can_delete && (
                  <DropdownMenuSeparator />
                )}
                {initialAgent?.can_delete && (
                  <DropdownMenuItem
                    variant='destructive'
                    onSelect={() => {
                      setDeleteError(null)
                      setDeleteDialogOpen(true)
                    }}
                  >
                    <Trash2 className='size-3.5' aria-hidden='true' />
                    <span>删除智能体</span>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {!readOnly && (
            <Button
              type='button'
              size='sm'
              disabled={isSaving || (mode === 'edit' && !isDirty)}
              onClick={handleSave}
              className='h-8 gap-1.5 rounded-lg px-3.5 text-xs font-medium'
            >
              {isSaving ? (
                <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
              ) : (
                <Save className='size-3.5' aria-hidden='true' />
              )}
              <span>{mode === 'create' ? '创建并保存' : '保存更改'}</span>
            </Button>
          )}
        </div>
      </header>

      {/* Main Split-Screen Workspace */}
      <div className='grid min-w-0 grid-cols-1 divide-y divide-border/80 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:divide-x lg:divide-y-0'>
        {/* Left: Identity Header + 5 Underline Tabs */}
        <section className='flex min-w-0 flex-col bg-card'>
          {/* Identity Summary Header */}
          <div className='flex items-start gap-4 px-4 pt-5 pb-4 sm:px-6'>
            <DigitalEmployeeAvatar
              name={draft.name}
              description={draft.description}
              size='lg'
              shape='circle'
              showStatusDot={false}
              className='size-14'
            />
            <div className='min-w-0 flex-1 space-y-1.5'>
              <div className='flex flex-wrap items-center gap-2'>
                <h1 className='truncate text-xl font-semibold tracking-tight text-foreground'>
                  {displayName}
                </h1>
                {!readOnly && (
                  <button
                    type='button'
                    aria-label='编辑名称与简介'
                    title='编辑名称与简介'
                    onClick={() => {
                      setActiveTab('persona')
                      setIdentityEditing((prev) => !prev)
                    }}
                    className='inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
                  >
                    <Pencil className='size-3.5' aria-hidden='true' />
                  </button>
                )}
                {mode === 'edit' && initialAgent && (
                  <Badge
                    variant='outline'
                    className='font-mono text-[10px] font-normal text-muted-foreground tabular-nums'
                  >
                    v{initialAgent.version}
                  </Badge>
                )}
              </div>

              <div className='flex flex-wrap items-center gap-1.5'>
                {draft.scope === 'workspace' ? (
                  <span className='inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300'>
                    <span
                      aria-hidden='true'
                      className='size-1.5 rounded-full bg-emerald-500'
                    />
                    <span>空间共享</span>
                  </span>
                ) : (
                  <span className='inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300'>
                    <span
                      aria-hidden='true'
                      className='size-1.5 rounded-full bg-amber-500'
                    />
                    <span>个人私有</span>
                  </span>
                )}
                <span className='inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground'>
                  {roleLabel}
                </span>
                {hasBrokenCredential && (
                  <span className='inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive'>
                    <AlertTriangle className='size-3' aria-hidden='true' />
                    <span>凭据异常</span>
                  </span>
                )}
                {readOnly && (
                  <Badge variant='outline' className='text-[11px] font-normal'>
                    只读
                  </Badge>
                )}
              </div>

              {mode === 'edit' && !identityEditing && draft.description.trim() && (
                <p className='truncate text-xs text-muted-foreground'>
                  {draft.description.trim()}
                </p>
              )}
            </div>
          </div>

          {/* Read-only & Save Error Banners */}
          {(perms.configReadOnlyReason || error) && (
            <div className='space-y-3 px-4 pb-3 sm:px-6'>
              <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />
              {error && (
                <Alert variant='destructive' role='alert' className='rounded-xl'>
                  <AlertTitle>保存失败</AlertTitle>
                  <AlertDescription>
                    <p>{error.message}</p>
                    <RequestIdCopyLine requestId={error.requestId} />
                  </AlertDescription>
                </Alert>
              )}
            </div>
          )}

          {/* 5-Tab Configuration Area */}
          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as StudioTabValue)}
            className='flex min-w-0 flex-1 flex-col gap-0'
          >
            <TabsList className='no-scrollbar flex h-auto w-full justify-start gap-4 overflow-x-auto rounded-none border-b border-border/80 bg-transparent px-4 py-0 sm:gap-6 sm:px-6'>
              <TabsTrigger value='persona' className={TAB_TRIGGER_CLASS}>
                <span>人设与提示词</span>
                {hasPersonaError && (
                  <span
                    aria-hidden='true'
                    className='size-1.5 rounded-full bg-destructive'
                  />
                )}
              </TabsTrigger>
              <TabsTrigger value='model' className={TAB_TRIGGER_CLASS}>
                <span>模型与路由</span>
              </TabsTrigger>
              <TabsTrigger value='capabilities' className={TAB_TRIGGER_CLASS}>
                <span>知识库与能力</span>
              </TabsTrigger>
              <TabsTrigger value='risk' className={TAB_TRIGGER_CLASS}>
                <span>风控审批</span>
              </TabsTrigger>
              <TabsTrigger value='advanced' className={TAB_TRIGGER_CLASS}>
                <span>高级参数</span>
                {hasAdvancedError && (
                  <span
                    aria-hidden='true'
                    className='size-1.5 rounded-full bg-destructive'
                  />
                )}
              </TabsTrigger>
            </TabsList>

            <TabsContent value='persona' className='mt-0 p-4 sm:p-6'>
              <PersonaTab
                mode={mode}
                draft={draft}
                credentials={credentials}
                gatewayModels={gatewayModels}
                gatewayModelsLoading={gatewayModelsQuery.isFetching}
                knowledgeItems={knowledgeItems}
                mcpItems={mcpItems}
                skillItems={skillItems}
                credentialAvailable={selectedCredentialAvailable}
                identityEditing={identityEditing}
                onIdentityEditingChange={setIdentityEditing}
                readOnly={readOnly}
                fieldErrors={error?.fieldErrors}
                onChange={updateDraft}
                onSwitchTab={setActiveTab}
              />
            </TabsContent>

            <TabsContent value='model' className='mt-0 p-4 sm:p-6'>
              <ModelRoutingTab
                workspaceId={workspaceId}
                draft={draft}
                credentials={credentials}
                credentialAvailable={selectedCredentialAvailable}
                canConfigureCredentials={perms.canConfigure}
                readOnly={readOnly}
                onChange={updateDraft}
              />
            </TabsContent>

            <TabsContent value='capabilities' className='mt-0 p-4 sm:p-6'>
              <CapabilitiesTab
                workspaceId={workspaceId}
                agentId={agentId}
                draft={draft}
                readOnly={readOnly}
                onChange={updateDraft}
              />
            </TabsContent>

            <TabsContent value='risk' className='mt-0 p-4 sm:p-6'>
              <RiskApprovalTab
                workspaceId={workspaceId}
                draft={draft}
                readOnly={readOnly}
                onChange={updateDraft}
              />
            </TabsContent>

            <TabsContent value='advanced' className='mt-0 p-4 sm:p-6'>
              <AdvancedTab
                draft={draft}
                readOnly={readOnly}
                fieldErrors={error?.fieldErrors}
                onChange={updateDraft}
              />
            </TabsContent>
          </Tabs>
        </section>

        {/* Right: Real-time Debug Preview Rail */}
        <aside className='min-w-0 bg-muted/15 dark:bg-background/30 lg:sticky lg:top-[4.5rem] lg:h-[calc(100dvh-10rem)] lg:min-h-[30rem]'>
          <PlaygroundPane
            workspaceId={workspaceId}
            agentId={agentId}
            draft={draft}
            isDirty={isDirty}
            canExecute={perms.canExecute}
            readOnly={readOnly}
            isSaving={isSaving}
            onSave={handleSave}
          />
        </aside>
      </div>

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (deleteMutation.isPending) return
          setDeleteDialogOpen(open)
          if (!open) setDeleteError(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除智能体</AlertDialogTitle>
            <AlertDialogDescription>
              删除「{initialAgent?.name ?? displayName}
              」后无法恢复，相关历史会话将保留但无法继续以该智能体发起新回复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <Alert variant='destructive' role='alert'>
              <AlertDescription>
                <p>{deleteError.message}</p>
                <RequestIdCopyLine requestId={deleteError.requestId} />
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMutation.isPending}
              onClick={(e) => {
                e.preventDefault()
                deleteMutation.mutate()
              }}
              className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              {deleteMutation.isPending ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
