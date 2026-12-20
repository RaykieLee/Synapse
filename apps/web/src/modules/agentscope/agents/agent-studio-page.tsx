import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  Loader2,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from 'lucide-react'
import { synapseQueryKey } from '@/lib/query-keys'
import { useActiveWorkspace } from '@/modules/platform/workspaces/workspace-guard'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getAgent } from '../api/agents'
import { listCredentials } from '../api/credentials'
import { formatApiErrorMessage } from '../api/request-meta'
import { computeAgentScopePermissions } from '../permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from '../shared-badges'
import { AdvancedTab } from './components/advanced-tab'
import { CapabilitiesTab } from './components/capabilities-tab'
import { DigitalEmployeeAvatar } from './components/digital-employee-avatar'
import { PersonaTab } from './components/persona-tab'
import { PlaygroundPane } from './components/playground-pane'
import { useAgentDraft } from './hooks/use-agent-draft'

export function AgentStudioPage({
  workspaceId,
  agentId,
}: {
  workspaceId: string
  agentId?: string
}) {
  const mode = agentId ? 'edit' : 'create'
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const permissions = useContextStore((s) => s.permissions)
  const activeWorkspace = useActiveWorkspace()
  const [mobilePane, setMobilePane] = useState<'config' | 'preview'>('config')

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

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  if (mode === 'edit' && agentQuery.isLoading) {
    return (
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 md:p-6'>
        <Skeleton className='h-12 w-full' />
        <div className='grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]'>
          <Skeleton className='h-[32rem] w-full' />
          <Skeleton className='h-[32rem] w-full' />
        </div>
      </div>
    )
  }

  if (mode === 'edit' && (agentQuery.isError || !agentQuery.data)) {
    return (
      <div className='mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6'>
        <Button variant='ghost' size='sm' asChild className='w-fit gap-1.5'>
          <Link to='/w/$workspaceId/agent-library' params={{ workspaceId }}>
            <ArrowLeft className='size-4' aria-hidden='true' />
            <span>返回智能体列表</span>
          </Link>
        </Button>
        <Alert variant='destructive' role='alert'>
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

  return (
    <div className='flex min-h-[calc(100dvh-4rem)] w-full flex-col bg-background'>
      {/* Sticky Studio Header */}
      <header className='sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-4 py-3 backdrop-blur md:px-6'>
        <div className='flex min-w-0 items-center gap-3'>
          <Button
            variant='ghost'
            size='sm'
            asChild
            className='h-8 shrink-0 gap-1 px-2 text-muted-foreground hover:text-foreground'
          >
            <Link to='/w/$workspaceId/agent-library' params={{ workspaceId }}>
              <ArrowLeft className='size-4' aria-hidden='true' />
              <span className='hidden sm:inline'>返回列表</span>
            </Link>
          </Button>
          <div className='h-4 w-px bg-border' aria-hidden='true' />
          <div className='flex min-w-0 items-center gap-2.5'>
            <DigitalEmployeeAvatar
              name={draft.name}
              description={draft.description}
              size='md'
              status={draft.defaultModel ? 'ready' : 'idle'}
            />
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <h1 className='truncate text-base font-semibold tracking-tight'>
                {draft.name.trim() || (mode === 'create' ? '新建智能体' : '未命名智能体')}
              </h1>
              <ScopeBadge scope={draft.scope} />
              {isDirty && (
                <Badge
                  variant='outline'
                  className='border-amber-500/40 bg-amber-500/10 text-[11px] font-normal text-amber-700 dark:text-amber-300'
                >
                  未保存修改
                </Badge>
              )}
              {readOnly && (
                <Badge variant='outline' className='text-[11px] font-normal'>
                  只读
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className='flex shrink-0 items-center gap-2'>
          {isDirty && !readOnly && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              disabled={isSaving}
              onClick={resetDraft}
              className='h-9 gap-1.5 text-xs text-muted-foreground'
            >
              <RotateCcw className='size-3.5' aria-hidden='true' />
              <span>放弃修改</span>
            </Button>
          )}
          {!readOnly && (
            <Button
              type='button'
              size='sm'
              disabled={isSaving || (mode === 'edit' && !isDirty)}
              onClick={submit}
              className='h-9 gap-1.5'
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

      {/* Mobile Config / Preview Switcher */}
      <div className='border-b px-4 py-2 lg:hidden'>
        <div className='bg-muted/60 inline-flex w-full rounded-lg p-1'>
          <button
            type='button'
            onClick={() => setMobilePane('config')}
            className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
              mobilePane === 'config'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground'
            }`}
          >
            配置
          </button>
          <button
            type='button'
            onClick={() => setMobilePane('preview')}
            className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
              mobilePane === 'preview'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground'
            }`}
          >
            实时预览
          </button>
        </div>
      </div>

      {/* Main Split-Screen Studio Workspace */}
      <div className='mx-auto grid w-full max-w-[1600px] flex-1 gap-5 p-4 md:p-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]'>
        {/* Left: Structured 3-Tab Configuration */}
        <section
          className={`min-w-0 space-y-4 ${
            mobilePane === 'preview' ? 'hidden lg:block' : 'block'
          }`}
        >
          <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

          {error && (
            <Alert variant='destructive' role='alert'>
              <AlertTitle>保存失败</AlertTitle>
              <AlertDescription>
                <p>{error.message}</p>
                <RequestIdCopyLine requestId={error.requestId} />
              </AlertDescription>
            </Alert>
          )}

          <Tabs defaultValue='persona' className='space-y-4'>
            <TabsList className='bg-muted/60 grid h-10 w-full grid-cols-3 rounded-lg p-1'>
              <TabsTrigger value='persona' className='gap-1.5 text-xs sm:text-sm'>
                <Sparkles className='size-3.5 shrink-0' aria-hidden='true' />
                <span>人设与提示词</span>
              </TabsTrigger>
              <TabsTrigger value='capabilities' className='gap-1.5 text-xs sm:text-sm'>
                <Wrench className='size-3.5 shrink-0' aria-hidden='true' />
                <span>能力与知识</span>
              </TabsTrigger>
              <TabsTrigger value='advanced' className='gap-1.5 text-xs sm:text-sm'>
                <SlidersHorizontal className='size-3.5 shrink-0' aria-hidden='true' />
                <span>高级参数</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value='persona' className='mt-0'>
              <PersonaTab
                workspaceId={workspaceId}
                mode={mode}
                draft={draft}
                credentials={credentials}
                canConfigureCredentials={perms.canConfigure}
                readOnly={readOnly}
                fieldErrors={error?.fieldErrors}
                onChange={updateDraft}
              />
            </TabsContent>

            <TabsContent value='capabilities' className='mt-0'>
              <CapabilitiesTab
                workspaceId={workspaceId}
                agentId={agentId}
                draft={draft}
                readOnly={readOnly}
                onChange={updateDraft}
              />
            </TabsContent>

            <TabsContent value='advanced' className='mt-0'>
              <AdvancedTab
                draft={draft}
                readOnly={readOnly}
                fieldErrors={error?.fieldErrors}
                onChange={updateDraft}
              />
            </TabsContent>
          </Tabs>
        </section>

        {/* Right: Live Playground Preview Pane */}
        <aside
          className={`min-w-0 lg:sticky lg:top-[76px] lg:h-[calc(100dvh-100px)] ${
            mobilePane === 'config' ? 'hidden lg:block' : 'block'
          }`}
        >
          <PlaygroundPane
            workspaceId={workspaceId}
            agentId={agentId}
            draft={draft}
            isDirty={isDirty}
            canExecute={perms.canExecute}
          />
        </aside>
      </div>
    </div>
  )
}
