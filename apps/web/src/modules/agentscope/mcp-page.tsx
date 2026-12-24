import { useId, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Eye,
  EyeOff,
  FileText,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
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
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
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
import {
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import emptyMcp from '@/assets/empty/empty-mcp.webp'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from './api/request-meta'
import {
  createManagedResource,
  deleteManagedResource,
  listManagedResources,
  updateManagedResource,
  type ManagedResourcePublic,
} from './api/resources'
import {
  deleteToolPolicy,
  listToolAudits,
  listToolPolicies,
  upsertToolPolicy,
  type ToolPolicyPublic,
} from './api/tool-policies'
import {
  computeAgentScopePermissions,
} from './permissions'
import {
  MissingReadPermissionCard,
  RequestIdCopyLine,
  ScopeBadge,
  WorkspaceReadOnlyBanner,
} from './shared-badges'

import { Marketplace } from './marketplace'
import { ResourceMountBadges, ResourceToggle } from './resource-mount-badges'
import {
  emptyMcpForm,
  emptyPolicyForm,
  isAuditDateRangeValid,
  renderAuditDecisionBadge,
  renderPolicyActionBadge,
  type McpFormState,
  type McpPageTab,
  type McpTransport,
  type PolicyFormState,
  type ScopeFilter,
} from './mcp/utils'

export { isAuditDateRangeValid, type McpPageTab }

export function McpPage({
  workspaceId,
  activeTab = 'endpoints',
}: {
  workspaceId: string
  activeTab?: McpPageTab
}) {
  const navigate = useNavigate()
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
  const [searchTerm, setSearchTerm] = useState('')
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false)
  const [mcpForm, setMcpForm] = useState<McpFormState>(emptyMcpForm)
  const [viewMcpTarget, setViewMcpTarget] =
    useState<ManagedResourcePublic | null>(null)
  const [deleteMcpTarget, setDeleteMcpTarget] =
    useState<ManagedResourcePublic | null>(null)
  const [deleteMcpError, setDeleteMcpError] = useState<{
    message: string
    requestId?: string
  } | null>(null)

  // Policy & audit states
  const [policyDialogOpen, setPolicyDialogOpen] = useState(false)
  const [policyForm, setPolicyForm] = useState<PolicyFormState>(emptyPolicyForm)
  const [deletePolicyTarget, setDeletePolicyTarget] =
    useState<ToolPolicyPublic | null>(null)
  const [auditToolFilter, setAuditToolFilter] = useState('')
  const [auditDecisionFilter, setAuditDecisionFilter] = useState('')
  const [auditRequestIdFilter, setAuditRequestIdFilter] = useState('')
  const [auditFromDt, setAuditFromDt] = useState('')
  const [auditToDt, setAuditToDt] = useState('')
  const [auditPage, setAuditPage] = useState(1)
  const auditDateValid = isAuditDateRangeValid(auditFromDt, auditToDt)

  const mcpSearchId = useId()
  const mcpNameId = useId()
  const mcpNameErrId = useId()
  const mcpDescId = useId()
  const mcpUrlId = useId()
  const mcpUrlErrId = useId()
  const mcpCmdId = useId()
  const mcpCmdErrId = useId()
  const mcpArgsId = useId()
  const mcpAuthId = useId()
  const mcpClearAuthId = useId()
  const policyToolId = useId()
  const policyToolErrId = useId()
  const policyNoteId = useId()
  const auditToolInputId = useId()
  const auditDecisionId = useId()
  const auditRequestIdInputId = useId()
  const auditFromInputId = useId()
  const auditToInputId = useId()
  const auditDateErrorId = useId()

  const mcpListQuery = useQuery({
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

  const policiesQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'tool-policies',
      {},
    ),
    queryFn: () => listToolPolicies({ workspaceId }),
    enabled: Boolean(workspaceId && perms.canRead && activeTab === 'governance'),
  })

  const auditsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'tool-audits',
      {
        toolName: auditToolFilter.trim() || undefined,
        decision: auditDecisionFilter || undefined,
        requestId: auditRequestIdFilter.trim() || undefined,
        fromDt: auditFromDt || undefined,
        toDt: auditToDt || undefined,
        page: auditPage,
        pageSize: 20,
      },
    ),
    queryFn: () =>
      listToolAudits({
        workspaceId,
        toolName: auditToolFilter.trim() || undefined,
        decision: auditDecisionFilter || undefined,
        requestIdFilter: auditRequestIdFilter.trim() || undefined,
        fromDt: auditFromDt ? new Date(auditFromDt).toISOString() : undefined,
        toDt: auditToDt ? new Date(auditToDt).toISOString() : undefined,
        page: auditPage,
        pageSize: 20,
      }),
    enabled: Boolean(
      workspaceId &&
        perms.canRead &&
        activeTab === 'governance' &&
        auditDateValid,
    ),
  })

  const invalidateMcpList = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'resources',
        'mcp',
      ),
    })
  }

  const invalidatePolicies = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'tool-policies',
      ),
    })
  }

  const saveMcpMutation = useMutation({
    mutationFn: async (current: McpFormState) => {
      const requestId = createClientRequestId()
      const parsedArgs = current.argsText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      const isRemote = current.transport === 'http' || current.transport === 'sse'

      if (current.mode === 'create') {
        return createManagedResource({
          workspaceId,
          kind: 'mcp',
          requestId,
          body: {
            name: current.name.trim(),
            description: current.description.trim(),
            scope: current.scope,
            transport: current.transport,
            url: isRemote ? current.url.trim() : null,
            command: !isRemote ? current.command.trim() : null,
            args: !isRemote ? parsedArgs : [],
            auth_header:
              isRemote && current.authHeader.trim()
                ? current.authHeader.trim()
                : null,
          },
        })
      }

      return updateManagedResource({
        workspaceId,
        kind: 'mcp',
        resourceId: current.target!.id,
        requestId,
        body: {
          name: current.name.trim(),
          description: current.description.trim(),
          transport: current.transport,
          url: isRemote ? current.url.trim() : null,
          command: !isRemote ? current.command.trim() : null,
          args: !isRemote ? parsedArgs : [],
          auth_header:
            isRemote && !current.clearAuthHeader && current.authHeader.trim()
              ? current.authHeader.trim()
              : null,
          clear_auth_header: isRemote ? current.clearAuthHeader : false,
        },
      })
    },
    onSuccess: async () => {
      toast.success(mcpForm.mode === 'create' ? 'MCP 服务已安全添加' : 'MCP 服务已更新')
      setMcpForm(emptyMcpForm())
      setMcpDialogOpen(false)
      await invalidateMcpList()
    },
    onError: async (err, variables) => {
      const rid = extractErrorRequestId(err)
      const msg = formatApiErrorMessage(err, '保存 MCP 服务失败')
      if (err instanceof ApiError && err.status === 404) {
        setMcpDialogOpen(false)
        toast.error('该 MCP 服务不存在或无权访问')
        await invalidateMcpList()
        return
      }
      if (err instanceof ApiError && err.status === 409) {
        setMcpForm((prev) => ({
          ...prev,
          fieldErrorName: msg,
          generalError: msg,
          errorRequestId: rid,
        }))
        return
      }
      if (err instanceof ApiError && err.status === 422) {
        const isStdio = variables.transport === 'stdio'
        setMcpForm((prev) => ({
          ...prev,
          fieldErrorUrl: isStdio ? null : msg,
          fieldErrorCommand: isStdio ? msg : null,
          generalError: msg,
          errorRequestId: rid,
        }))
        return
      }
      setMcpForm((prev) => ({
        ...prev,
        generalError: msg,
        errorRequestId: rid,
      }))
    },
  })

  const deleteMcpMutation = useMutation({
    mutationFn: async (target: ManagedResourcePublic) =>
      deleteManagedResource({
        workspaceId,
        kind: 'mcp',
        resourceId: target.id,
        requestId: createClientRequestId(),
      }),
    onSuccess: async () => {
      toast.success('已删除 MCP 服务')
      setDeleteMcpTarget(null)
      setDeleteMcpError(null)
      await invalidateMcpList()
    },
    onError: async (err) => {
      const rid = extractErrorRequestId(err)
      if (err instanceof ApiError && err.status === 404) {
        setDeleteMcpTarget(null)
        toast.error('该 MCP 服务已被删除或无权访问')
        await invalidateMcpList()
        return
      }
      setDeleteMcpError({
        message: formatApiErrorMessage(err, '删除 MCP 服务失败'),
        requestId: rid,
      })
    },
  })

  const savePolicyMutation = useMutation({
    mutationFn: async (current: PolicyFormState) =>
      upsertToolPolicy({
        workspaceId,
        requestId: createClientRequestId(),
        body: {
          tool_name: current.toolName.trim(),
          action: current.action,
          note: current.note.trim(),
        },
      }),
    onSuccess: async () => {
      toast.success('工具风控策略已保存')
      setPolicyDialogOpen(false)
      await invalidatePolicies()
    },
    onError: (err) => {
      setPolicyForm((prev) => ({
        ...prev,
        generalError: formatApiErrorMessage(err, '保存工具风控策略失败'),
        errorRequestId: extractErrorRequestId(err),
      }))
    },
  })

  const deletePolicyMutation = useMutation({
    mutationFn: async (target: ToolPolicyPublic) =>
      deleteToolPolicy({
        workspaceId,
        toolName: target.tool_name,
        requestId: createClientRequestId(),
      }),
    onSuccess: async () => {
      toast.success('已移除自定义策略，工具将恢复默认安全基线')
      setDeletePolicyTarget(null)
      await invalidatePolicies()
    },
    onError: (err) => {
      toast.error(formatApiErrorMessage(err, '删除工具策略失败'))
      setDeletePolicyTarget(null)
    },
  })

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const allMcp = mcpListQuery.data?.items ?? []
  const filteredMcp = allMcp.filter((item) => {
    if (scopeFilter !== 'all' && item.scope !== scopeFilter) return false
    const needle = searchTerm.trim().toLowerCase()
    if (!needle) return true
    return (
      item.name.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      (item.url ?? '').toLowerCase().includes(needle) ||
      (item.command ?? '').toLowerCase().includes(needle)
    )
  })

  const policyItems = policiesQuery.data?.items ?? []
  const baselineTools = policiesQuery.data?.default_high_risk_tools ?? []
  const auditItems = auditsQuery.data?.items ?? []
  const auditTotal = auditsQuery.data?.total ?? 0
  const auditTotalPages = Math.max(1, Math.ceil(auditTotal / 20))

  const switchTab = (nextTab: McpPageTab) => {
    void navigate({
      to: '/w/$workspaceId/mcp',
      params: { workspaceId },
      search: nextTab === 'endpoints' ? {} : { tab: nextTab },
      replace: true,
    })
  }

  const openCreateMcp = () => {
    setMcpForm(emptyMcpForm())
    setMcpDialogOpen(true)
  }

  const openEditMcp = (item: ManagedResourcePublic) => {
    setMcpForm({
      mode: 'edit',
      target: item,
      name: item.name,
      description: item.description,
      scope: item.scope,
      transport: (item.transport ?? 'http') as McpTransport,
      url: item.url ?? '',
      command: item.command ?? '',
      argsText: (item.args ?? []).join('\n'),
      authHeader: '',
      clearAuthHeader: false,
      showAuthHeader: false,
      fieldErrorName: null,
      fieldErrorUrl: null,
      fieldErrorCommand: null,
      generalError: null,
      errorRequestId: null,
    })
    setMcpDialogOpen(true)
  }

  const handleMcpSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (saveMcpMutation.isPending) return
    const cleanedName = mcpForm.name.trim()
    if (!cleanedName) {
      setMcpForm((prev) => ({
        ...prev,
        fieldErrorName: '请输入 1–120 个字符的服务名称',
      }))
      return
    }
    if (
      (mcpForm.transport === 'http' || mcpForm.transport === 'sse') &&
      !mcpForm.url.trim()
    ) {
      setMcpForm((prev) => ({
        ...prev,
        fieldErrorUrl: '请输入远端 HTTP/SSE MCP 端点 URL',
      }))
      return
    }
    if (mcpForm.transport === 'stdio' && !mcpForm.command.trim()) {
      setMcpForm((prev) => ({
        ...prev,
        fieldErrorCommand: '请输入允许的 stdio 可执行命令名',
      }))
      return
    }
    saveMcpMutation.mutate(mcpForm)
  }

  const handlePolicySubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (savePolicyMutation.isPending) return
    if (!policyForm.toolName.trim()) {
      setPolicyForm((prev) => ({
        ...prev,
        fieldErrorToolName: '请输入工具名称或前缀规则（例如 bash、mcp:*、*）',
      }))
      return
    }
    savePolicyMutation.mutate(policyForm)
  }

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <h1 className='text-2xl font-semibold tracking-tight'>MCP 与工具治理</h1>
          <p className='max-w-3xl text-sm text-muted-foreground'>
            接入受 SSRF 与白名单保护的 MCP 工具服务，配置工作空间级工具执行风控策略并追溯工具调用审计日志。
          </p>
        </div>

        <div className='flex shrink-0 flex-wrap items-center gap-2'>
          {/* WAI-ARIA Tabs */}
          <div
            role='tablist'
            aria-label='MCP 与工具治理分区'
            className='bg-muted/60 inline-flex flex-wrap items-center gap-1 rounded-lg p-1'
          >
            <Button
              type='button'
              role='tab'
              size='sm'
              id='tab-endpoints'
              aria-selected={activeTab === 'endpoints'}
              aria-controls='panel-endpoints'
              variant={activeTab === 'endpoints' ? 'secondary' : 'ghost'}
              onClick={() => switchTab('endpoints')}
              className={`min-h-8 gap-1.5 ${activeTab === 'endpoints' ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
            >
              <Plug className='size-3.5' aria-hidden='true' />
              <span>MCP 服务器</span>
            </Button>
            <Button variant='ghost' size='sm' asChild className='min-h-8 text-muted-foreground'>
              <Link to='/w/$workspaceId/skills' params={{ workspaceId }}>
                Skill 技能
              </Link>
            </Button>
            <Button
              type='button'
              role='tab'
              size='sm'
              id='tab-marketplace'
              aria-selected={activeTab === 'marketplace'}
              aria-controls='panel-marketplace'
              variant={activeTab === 'marketplace' ? 'secondary' : 'ghost'}
              onClick={() => switchTab('marketplace')}
              className={`min-h-8 ${activeTab === 'marketplace' ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
            >
              Hub 市场
            </Button>
            <Button
              type='button'
              role='tab'
              size='sm'
              id='tab-governance'
              aria-selected={activeTab === 'governance'}
              aria-controls='panel-governance'
              variant={activeTab === 'governance' ? 'secondary' : 'ghost'}
              onClick={() => switchTab('governance')}
              className={`min-h-8 gap-1.5 ${activeTab === 'governance' ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
            >
              <ShieldAlert className='size-3.5' aria-hidden='true' />
              <span>风控策略与审计</span>
            </Button>
          </div>

          {activeTab === 'endpoints' && perms.canConfigure && (
            <Button
              type='button'
              onClick={openCreateMcp}
              className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
            >
              <Plus className='size-4' aria-hidden='true' />
              <span>添加 MCP 服务</span>
            </Button>
          )}
        </div>
      </div>

      <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

      {activeTab === 'marketplace' ? (
        <div id='panel-marketplace' role='tabpanel' aria-labelledby='tab-marketplace'>
          <Marketplace workspaceId={workspaceId} />
        </div>
      ) : activeTab === 'endpoints' ? (
        <div
          id='panel-endpoints'
          role='tabpanel'
          aria-labelledby='tab-endpoints'
          className='space-y-4'
        >
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
            <div className='bg-muted/60 inline-flex w-fit flex-wrap gap-1 rounded-lg p-1'>
              {(
                [
                  { value: 'all', label: `全部 (${allMcp.length})` },
                  {
                    value: 'workspace',
                    label: `空间共享 (${allMcp.filter((i) => i.scope === 'workspace').length})`,
                  },
                  {
                    value: 'personal',
                    label: `个人私有 (${allMcp.filter((i) => i.scope === 'personal').length})`,
                  },
                ] as const
              ).map((opt) => (
                <Button
                  key={opt.value}
                  type='button'
                  size='sm'
                  variant={scopeFilter === opt.value ? 'secondary' : 'ghost'}
                  onClick={() => setScopeFilter(opt.value)}
                  className={`min-h-11 sm:min-h-8 ${scopeFilter === opt.value ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
                >
                  {opt.label}
                </Button>
              ))}
            </div>

            <div className='relative w-full sm:w-72'>
              <Label htmlFor={mcpSearchId} className='sr-only'>
                搜索 MCP 服务
              </Label>
              <Search
                className='pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
                aria-hidden='true'
              />
              <Input
                id={mcpSearchId}
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder='按名称、URL 或命令筛选…'
                className='min-h-11 pl-9 sm:min-h-9'
              />
            </div>
          </div>

          {mcpListQuery.isLoading ? (
            <div className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
              {[0, 1, 2].map((idx) => (
                <Card key={idx}>
                  <CardContent className='space-y-3 p-4'>
                    <Skeleton className='h-5 w-40' />
                    <Skeleton className='h-16 w-full' />
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : mcpListQuery.isError ? (
            <Alert variant='destructive' role='alert'>
              <AlertTitle>加载 MCP 服务失败</AlertTitle>
              <AlertDescription className='space-y-2'>
                <p>
                  {formatApiErrorMessage(
                    mcpListQuery.error,
                    '无法获取 MCP 服务列表',
                  )}
                </p>
                <RequestIdCopyLine
                  requestId={extractErrorRequestId(mcpListQuery.error)}
                />
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => void mcpListQuery.refetch()}
                  className='min-h-11 gap-1.5 sm:min-h-8'
                >
                  <RefreshCw className='size-3.5' aria-hidden='true' />
                  <span>重试</span>
                </Button>
              </AlertDescription>
            </Alert>
          ) : allMcp.length === 0 ? (
            <Card>
              <CardContent className='flex flex-col items-center gap-3 p-8 text-center'>
                <img
                  src={emptyMcp}
                  alt=''
                  aria-hidden='true'
                  className='h-32 w-auto rounded-xl border border-border/50 bg-white object-contain p-2'
                />
                <div className='max-w-md space-y-1'>
                  <h2 className='text-base font-semibold'>尚未配置 MCP 工具服务</h2>
                  <p className='text-xs text-muted-foreground'>
                    支持远端 HTTP / SSE MCP 端点（保存前校验公网 DNS 防范 SSRF）及平台白名单内受控 stdio 工具。
                  </p>
                </div>
                {perms.canConfigure && (
                  <Button
                    type='button'
                    onClick={openCreateMcp}
                    className='min-h-11 gap-1.5 sm:min-h-9'
                  >
                    <Plus className='size-4' aria-hidden='true' />
                    <span>添加第一个 MCP 服务</span>
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : filteredMcp.length === 0 ? (
            <Card>
              <CardContent className='flex flex-col items-start gap-3 py-6 text-sm text-muted-foreground'>
                <p>当前筛选条件下没有匹配的 MCP 服务。</p>
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => {
                    setScopeFilter('all')
                    setSearchTerm('')
                  }}
                  className='min-h-11 sm:min-h-9'
                >
                  重置筛选
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className='grid gap-4 md:grid-cols-2'>
              {filteredMcp.map((item) => (
                <Card
                  key={item.id}
                  className='group/row flex h-full flex-col justify-between'
                >
                  <CardHeader className='space-y-2.5 pb-3'>
                    <div className='flex items-start justify-between gap-2'>
                      <div className='flex min-w-0 items-center gap-2.5'>
                        <div className='bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 flex size-8 shrink-0 items-center justify-center rounded-lg'>
                          <Plug className='size-4' aria-hidden='true' />
                        </div>
                        <CardTitle className='truncate text-base'>
                          {item.name}
                        </CardTitle>
                      </div>
                      <ScopeBadge scope={item.scope} />
                    </div>
                    <CardDescription className='space-y-1.5 text-xs'>
                      <p>
                        {item.scope === 'workspace'
                          ? `创建者：${item.owner_display_name || '空间成员'}${item.owner_user_id === user?.id ? '（由我创建）' : ''}`
                          : '仅自己可见'}
                      </p>
                      <p className='bg-muted/60 rounded-md px-2.5 py-1.5 font-mono text-[11px] break-all text-foreground'>
                        [{item.transport === 'http' ? 'streamable-http' : item.transport ?? '—'}]{' '}
                        {item.transport === 'stdio'
                          ? `${item.command ?? ''} ${(item.args ?? []).join(' ')}`.trim()
                          : item.url}
                      </p>
                    </CardDescription>
                  </CardHeader>
                  <CardContent className='flex flex-1 flex-col justify-between gap-3 pt-0'>
                    <div className='space-y-2.5'>
                      {item.description && (
                        <p className='text-xs text-muted-foreground line-clamp-2'>
                          {item.description}
                        </p>
                      )}

                      <div className='flex flex-wrap items-center gap-1.5 text-xs'>
                        <ResourceMountBadges item={item} />
                        <Badge variant='outline' className='gap-1 text-[11px] font-normal'>
                          <ShieldCheck className='size-3' aria-hidden='true' />
                          <span>
                            {item.has_auth_header
                              ? `已加密鉴权头：${item.auth_header_masked ?? '****'}`
                              : '未配置鉴权头'}
                          </span>
                        </Badge>
                      </div>
                    </div>

                    <div className='flex items-center justify-end border-t border-border/60 pt-3'>
                      <ListRowActions>
                        <ListIconAction
                          label='详情'
                          onClick={() => setViewMcpTarget(item)}
                        >
                          <FileText className='size-4' aria-hidden='true' />
                        </ListIconAction>
                        {(item.can_edit || item.can_delete) && (
                          <ListRowActionMenu label='MCP 操作'>
                            {item.can_edit && <ResourceToggle item={item} />}
                            {item.can_edit && item.source !== 'hub' && (
                              <DropdownMenuItem
                                onClick={() => openEditMcp(item)}
                              >
                                <Pencil
                                  className='size-4'
                                  aria-hidden='true'
                                />
                                编辑
                              </DropdownMenuItem>
                            )}
                            {item.can_delete && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  variant='destructive'
                                  onClick={() => {
                                    setDeleteMcpError(null)
                                    setDeleteMcpTarget(item)
                                  }}
                                >
                                  <Trash2
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                  删除
                                </DropdownMenuItem>
                              </>
                            )}
                          </ListRowActionMenu>
                        )}
                      </ListRowActions>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div
          id='panel-governance'
          role='tabpanel'
          aria-labelledby='tab-governance'
          className='space-y-6'
        >
          {/* Workspace Tool Risk Policy Section */}
          <Card>
            <CardHeader className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
              <div className='space-y-1'>
                <CardTitle className='text-lg'>工作空间工具风控策略</CardTitle>
                <CardDescription>
                  控制当前工作空间内智能体调用高危工具或 MCP 工具时的默认执行裁决（allow / ask / deny）。
                </CardDescription>
              </div>
              {perms.canConfigure && (
                <Button
                  type='button'
                  onClick={() => {
                    setPolicyForm(emptyPolicyForm())
                    setPolicyDialogOpen(true)
                  }}
                  className='min-h-11 shrink-0 gap-1.5'
                >
                  <Plus className='size-4' aria-hidden='true' />
                  <span>配置策略规则</span>
                </Button>
              )}
            </CardHeader>

            <CardContent className='space-y-4'>
              <Alert role='status'>
                <ShieldAlert className='size-4' aria-hidden='true' />
                <AlertTitle>工作空间安全基线</AlertTitle>
                <AlertDescription className='space-y-1.5 text-xs'>
                  <p>
                    未显式配置规则的内置高危工具（如命令执行、文件写删、代码执行、mcp:*）默认采用“人工审批（ask）”策略，确保每次高危调用前需经过对话内人工确认。
                  </p>
                  {baselineTools.length > 0 && (
                    <p className='font-mono break-all text-muted-foreground'>
                      默认高危集合：{baselineTools.join(', ')}
                    </p>
                  )}
                </AlertDescription>
              </Alert>

              {policiesQuery.isLoading ? (
                <Skeleton className='h-24 w-full' />
              ) : policiesQuery.isError ? (
                <Alert variant='destructive' role='alert'>
                  <AlertDescription>
                    {formatApiErrorMessage(policiesQuery.error, '加载工具策略失败')}
                  </AlertDescription>
                </Alert>
              ) : policyItems.length === 0 ? (
                <p className='rounded-md border border-dashed p-4 text-sm text-muted-foreground'>
                  当前工作空间暂无自定义策略规则，所有工具均沿用默认安全基线。
                </p>
              ) : (
                <div className='space-y-2'>
                  {policyItems.map((rule) => (
                    <div
                      key={rule.id}
                      className='group/row flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between'
                    >
                      <div className='space-y-1 min-w-0'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='font-mono text-sm font-medium break-all'>
                            {rule.tool_name}
                          </span>
                          {renderPolicyActionBadge(rule.action)}
                        </div>
                        {rule.note && (
                          <p className='text-xs text-muted-foreground'>{rule.note}</p>
                        )}
                      </div>
                      {perms.canConfigure && (
                        <div className='w-[96px] min-w-[96px] shrink-0 pe-2 text-end'>
                          <ListRowActions>
                            <ListRowActionMenu label='策略操作'>
                              <DropdownMenuItem
                                onClick={() => {
                                  setPolicyForm({
                                    mode: 'edit',
                                    toolName: rule.tool_name,
                                    action: rule.action,
                                    note: rule.note,
                                    fieldErrorToolName: null,
                                    generalError: null,
                                    errorRequestId: null,
                                  })
                                  setPolicyDialogOpen(true)
                                }}
                              >
                                <Pencil
                                  className='size-4'
                                  aria-hidden='true'
                                />
                                修改
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant='destructive'
                                onClick={() => setDeletePolicyTarget(rule)}
                              >
                                <Trash2
                                  className='size-4'
                                  aria-hidden='true'
                                />
                                删除
                              </DropdownMenuItem>
                            </ListRowActionMenu>
                          </ListRowActions>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Tool Audit Logs Section */}
          <Card>
            <CardHeader>
              <CardTitle className='text-lg'>工具执行审计日志</CardTitle>
              <CardDescription>
                按工作空间隔离呈现结构化审批与执行决策记录；永不包含其他成员个人对话正文或明文密钥。
              </CardDescription>
            </CardHeader>

            <CardContent className='space-y-4'>
              <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-5'>
                <div className='space-y-1'>
                  <Label htmlFor={auditToolInputId} className='text-xs'>
                    工具名称
                  </Label>
                  <Input
                    id={auditToolInputId}
                    value={auditToolFilter}
                    onChange={(e) => {
                      setAuditToolFilter(e.target.value)
                      setAuditPage(1)
                    }}
                    placeholder='例如 bash / mcp:'
                    className='min-h-11'
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={auditDecisionId} className='text-xs'>
                    裁决结果
                  </Label>
                  <select
                    id={auditDecisionId}
                    value={auditDecisionFilter}
                    onChange={(e) => {
                      setAuditDecisionFilter(e.target.value)
                      setAuditPage(1)
                    }}
                    className='border-input bg-background flex min-h-11 w-full rounded-md border px-3 py-2 text-sm'
                  >
                    <option value=''>全部</option>
                    <option value='approved'>人工允许 (approved)</option>
                    <option value='denied'>人工拒绝 (denied)</option>
                    <option value='expired'>审批过期 (expired)</option>
                    <option value='allow'>自动放行 (allow)</option>
                    <option value='deny'>策略拒绝 (deny)</option>
                    <option value='conflict'>状态冲突 (conflict)</option>
                  </select>
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={auditRequestIdInputId} className='text-xs'>
                    Request ID 追踪
                  </Label>
                  <Input
                    id={auditRequestIdInputId}
                    value={auditRequestIdFilter}
                    onChange={(e) => {
                      setAuditRequestIdFilter(e.target.value)
                      setAuditPage(1)
                    }}
                    placeholder='精确粘贴 X-Request-ID'
                    className='min-h-11 font-mono'
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={auditFromInputId} className='text-xs'>
                    起始时间
                  </Label>
                  <Input
                    id={auditFromInputId}
                    type='datetime-local'
                    value={auditFromDt}
                    onChange={(e) => {
                      setAuditFromDt(e.target.value)
                      setAuditPage(1)
                    }}
                    aria-invalid={!auditDateValid}
                    aria-describedby={auditDateValid ? undefined : auditDateErrorId}
                    className='min-h-11'
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={auditToInputId} className='text-xs'>
                    结束时间
                  </Label>
                  <Input
                    id={auditToInputId}
                    type='datetime-local'
                    value={auditToDt}
                    onChange={(e) => {
                      setAuditToDt(e.target.value)
                      setAuditPage(1)
                    }}
                    aria-invalid={!auditDateValid}
                    aria-describedby={auditDateValid ? undefined : auditDateErrorId}
                    className='min-h-11'
                  />
                </div>
              </div>

              {!auditDateValid && (
                <Alert
                  variant='destructive'
                  role='alert'
                  id={auditDateErrorId}
                >
                  <AlertDescription>
                    开始时间不能晚于结束时间，请调整时间范围筛选条件。
                  </AlertDescription>
                </Alert>
              )}

              {auditsQuery.isLoading ? (
                <Skeleton className='h-32 w-full' />
              ) : auditsQuery.isError ? (
                <Alert variant='destructive' role='alert'>
                  <AlertDescription className='space-y-2'>
                    <p>
                      {formatApiErrorMessage(
                        auditsQuery.error,
                        '加载工具审计日志失败',
                      )}
                    </p>
                    <RequestIdCopyLine
                      requestId={extractErrorRequestId(auditsQuery.error)}
                    />
                  </AlertDescription>
                </Alert>
              ) : auditItems.length === 0 ? (
                <p className='rounded-md border border-dashed p-4 text-sm text-muted-foreground'>
                  当前筛选条件下暂无工具审计日志。
                </p>
              ) : (
                <div className='space-y-3'>
                  {auditItems.map((entry) => (
                    <div
                      key={entry.id}
                      className='rounded-md border p-3 space-y-1.5 text-xs'
                    >
                      <div className='flex flex-wrap items-center justify-between gap-2'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='font-mono text-sm font-medium break-all'>
                            {entry.tool_name}
                          </span>
                          {renderAuditDecisionBadge(entry.decision)}
                        </div>
                        <span className='text-muted-foreground'>
                          {new Date(entry.created_at).toLocaleString()}
                        </span>
                      </div>
                      {entry.approval_id && (
                        <p className='font-mono text-muted-foreground break-all'>
                          审批 ID：{entry.approval_id}
                        </p>
                      )}
                      {entry.detail_json &&
                        Object.keys(entry.detail_json).length > 0 && (
                          <pre className='max-h-24 max-w-full overflow-x-auto overflow-y-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all'>
                            {JSON.stringify(entry.detail_json)}
                          </pre>
                        )}
                      <RequestIdCopyLine requestId={entry.request_id} />
                    </div>
                  ))}

                  <div className='flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground'>
                    <span>
                      共 {auditTotal} 条 · 第 {auditPage} / {auditTotalPages} 页
                    </span>
                    <div className='flex gap-2'>
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        disabled={auditPage <= 1}
                        onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                        className='min-h-11'
                      >
                        上一页
                      </Button>
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        disabled={auditPage >= auditTotalPages}
                        onClick={() => setAuditPage((p) => p + 1)}
                        className='min-h-11'
                      >
                        下一页
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Create / Edit MCP Dialog (preserves inputs verbatim on 422 SSRF/stdio errors) */}
      <Dialog
        open={mcpDialogOpen}
        onOpenChange={(next) => {
          if (saveMcpMutation.isPending) return
          setMcpDialogOpen(next)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
          <form onSubmit={handleMcpSubmit} className='space-y-4'>
            <DialogHeader>
              <DialogTitle>
                {mcpForm.mode === 'create' ? '添加 MCP 服务' : '编辑 MCP 服务'}
              </DialogTitle>
              <DialogDescription>
                保存前将在服务端校验远端域名 DNS 与 SSRF 策略或 stdio 命令安全白名单；若校验失败将保留已填内容。
              </DialogDescription>
            </DialogHeader>

            {mcpForm.generalError && (
              <Alert variant='destructive' role='alert'>
                <AlertTitle>校验或保存未通过</AlertTitle>
                <AlertDescription>
                  <p>{mcpForm.generalError}</p>
                  <RequestIdCopyLine requestId={mcpForm.errorRequestId} />
                </AlertDescription>
              </Alert>
            )}

            <div className='space-y-1.5'>
              <Label htmlFor={mcpNameId}>服务名称</Label>
              <Input
                id={mcpNameId}
                value={mcpForm.name}
                maxLength={120}
                onChange={(e) =>
                  setMcpForm((prev) => ({
                    ...prev,
                    name: e.target.value,
                    fieldErrorName: null,
                  }))
                }
                aria-invalid={Boolean(mcpForm.fieldErrorName)}
                aria-describedby={mcpForm.fieldErrorName ? mcpNameErrId : undefined}
                placeholder='例如：Docs Search MCP'
              />
              {mcpForm.fieldErrorName && (
                <p
                  id={mcpNameErrId}
                  role='alert'
                  className='text-xs font-medium text-destructive'
                >
                  {mcpForm.fieldErrorName}
                </p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={mcpDescId}>用途说明（选填）</Label>
              <Input
                id={mcpDescId}
                value={mcpForm.description}
                maxLength={1000}
                onChange={(e) =>
                  setMcpForm((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder='说明该 MCP 提供哪些工具能力'
              />
            </div>

            <div className='space-y-2'>
              <Label>作用域</Label>
              {mcpForm.mode === 'create' ? (
                <div className='grid gap-2 sm:grid-cols-2'>
                  {(
                    [
                      {
                        value: 'personal',
                        title: '个人私有',
                        desc: '仅自己在本空间可见、可用与管理',
                      },
                      {
                        value: 'workspace',
                        title: '空间共享',
                        desc: '同空间成员均可使用，仅管理员可删改',
                      },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer flex-col gap-1 rounded-md border p-3 text-sm ${
                        mcpForm.scope === opt.value
                          ? 'border-primary bg-primary/5'
                          : 'border-border'
                      }`}
                    >
                      <div className='flex items-center gap-2 font-medium'>
                        <input
                          type='radio'
                          name='mcp-scope'
                          value={opt.value}
                          checked={mcpForm.scope === opt.value}
                          onChange={() =>
                            setMcpForm((prev) => ({ ...prev, scope: opt.value }))
                          }
                        />
                        <span>{opt.title}</span>
                      </div>
                      <span className='text-xs text-muted-foreground'>
                        {opt.desc}
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <div className='rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground space-y-1'>
                  <ScopeBadge scope={mcpForm.scope} />
                  <p>为防止个人私有配置外泄或意外收回共享资源，作用域创建后不可修改。</p>
                </div>
              )}
            </div>

            <div className='space-y-2'>
              <Label>传输方式</Label>
              <div className='grid gap-2 sm:grid-cols-3'>
                {(
                  [
                    { value: 'http', label: '远端 HTTP（推荐）' },
                    { value: 'sse', label: '远端 SSE' },
                    { value: 'stdio', label: '受限本地命令 (stdio)' },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.value}
                    className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium ${
                      mcpForm.transport === opt.value
                        ? 'border-primary bg-primary/5'
                        : 'border-border'
                    }`}
                  >
                    <input
                      type='radio'
                      name='mcp-transport'
                      value={opt.value}
                      checked={mcpForm.transport === opt.value}
                      onChange={() =>
                        setMcpForm((prev) => ({
                          ...prev,
                          transport: opt.value,
                          fieldErrorUrl: null,
                          fieldErrorCommand: null,
                        }))
                      }
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {mcpForm.transport === 'stdio' ? (
              <div className='space-y-3'>
                <Alert role='status'>
                  <ShieldAlert className='size-4' aria-hidden='true' />
                  <AlertTitle>安全沙箱限制提示</AlertTitle>
                  <AlertDescription className='text-xs'>
                    stdio 模式仅允许执行平台安全白名单（AGENTSCOPE_ALLOWED_STDIO_COMMANDS）内的命令；在无沙箱或默认生产环境中白名单通常为空，提交非白名单命令将被服务端返回 422 拒绝。建议优先接入远端 HTTP / SSE MCP 服务。
                  </AlertDescription>
                </Alert>

                <div className='space-y-1.5'>
                  <Label htmlFor={mcpCmdId}>可执行命令（单个命令名）</Label>
                  <Input
                    id={mcpCmdId}
                    value={mcpForm.command}
                    onChange={(e) =>
                      setMcpForm((prev) => ({
                        ...prev,
                        command: e.target.value,
                        fieldErrorCommand: null,
                      }))
                    }
                    aria-invalid={Boolean(mcpForm.fieldErrorCommand)}
                    aria-describedby={
                      mcpForm.fieldErrorCommand ? mcpCmdErrId : undefined
                    }
                    placeholder='例如：uvx 或 mcp-server'
                    className='font-mono'
                  />
                  {mcpForm.fieldErrorCommand && (
                    <p
                      id={mcpCmdErrId}
                      role='alert'
                      className='text-xs font-medium text-destructive'
                    >
                      {mcpForm.fieldErrorCommand}
                    </p>
                  )}
                </div>

                <div className='space-y-1.5'>
                  <Label htmlFor={mcpArgsId}>命令参数（每行一个参数，选填）</Label>
                  <Textarea
                    id={mcpArgsId}
                    rows={3}
                    value={mcpForm.argsText}
                    onChange={(e) =>
                      setMcpForm((prev) => ({ ...prev, argsText: e.target.value }))
                    }
                    placeholder={'--port\n8080'}
                    className='font-mono text-xs'
                  />
                </div>
              </div>
            ) : (
              <div className='space-y-3'>
                <div className='space-y-1.5'>
                  <Label htmlFor={mcpUrlId}>远端 MCP 端点 URL</Label>
                  <Input
                    id={mcpUrlId}
                    value={mcpForm.url}
                    onChange={(e) =>
                      setMcpForm((prev) => ({
                        ...prev,
                        url: e.target.value,
                        fieldErrorUrl: null,
                      }))
                    }
                    aria-invalid={Boolean(mcpForm.fieldErrorUrl)}
                    aria-describedby={mcpForm.fieldErrorUrl ? mcpUrlErrId : undefined}
                    placeholder='https://mcp.example.com/sse'
                    className='font-mono'
                  />
                  <p className='text-xs text-muted-foreground'>
                    仅支持合规远端 HTTP/HTTPS 端点；服务端将在保存前解析 DNS 并阻断内网、环回（127.0.0.1 / localhost）、链路本地（169.254.x.x）及保留地址以防范 SSRF。
                  </p>
                  {mcpForm.fieldErrorUrl && (
                    <p
                      id={mcpUrlErrId}
                      role='alert'
                      className='text-xs font-medium text-destructive'
                    >
                      {mcpForm.fieldErrorUrl}
                    </p>
                  )}
                </div>

                <div className='space-y-1.5'>
                  <Label htmlFor={mcpAuthId}>
                    鉴权请求头值（auth_header，选填）
                  </Label>
                  <div className='relative flex items-center'>
                    <Input
                      id={mcpAuthId}
                      type={mcpForm.showAuthHeader ? 'text' : 'password'}
                      autoComplete='off'
                      disabled={mcpForm.clearAuthHeader}
                      value={mcpForm.authHeader}
                      onChange={(e) =>
                        setMcpForm((prev) => ({
                          ...prev,
                          authHeader: e.target.value,
                        }))
                      }
                      placeholder={
                        mcpForm.mode === 'edit' && mcpForm.target?.has_auth_header
                          ? '留空保留原加密密钥；输入新值覆盖保存'
                          : '例如：Bearer token_...'
                      }
                      className='pr-11 font-mono'
                    />
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      onClick={() =>
                        setMcpForm((prev) => ({
                          ...prev,
                          showAuthHeader: !prev.showAuthHeader,
                        }))
                      }
                      aria-label={mcpForm.showAuthHeader ? '隐藏鉴权头' : '显示鉴权头'}
                      className='absolute right-0.5 h-10 w-10'
                    >
                      {mcpForm.showAuthHeader ? (
                        <EyeOff className='size-4' aria-hidden='true' />
                      ) : (
                        <Eye className='size-4' aria-hidden='true' />
                      )}
                    </Button>
                  </div>
                  {mcpForm.mode === 'edit' && (
                    <p className='text-xs text-muted-foreground'>
                      当前状态：
                      {mcpForm.target?.has_auth_header
                        ? `已存在加密鉴权头（掩码：${mcpForm.target.auth_header_masked ?? '****'}）。留空提交将保留原加密密钥不变；输入新值将覆盖保存。`
                        : '尚未配置鉴权头，留空保持无鉴权。'}
                    </p>
                  )}
                  {mcpForm.mode === 'edit' && mcpForm.target?.has_auth_header && (
                    <label
                      htmlFor={mcpClearAuthId}
                      className='flex items-center gap-2 text-xs cursor-pointer pt-1'
                    >
                      <input
                        id={mcpClearAuthId}
                        type='checkbox'
                        checked={mcpForm.clearAuthHeader}
                        onChange={(e) =>
                          setMcpForm((prev) => ({
                            ...prev,
                            clearAuthHeader: e.target.checked,
                            authHeader: e.target.checked ? '' : prev.authHeader,
                          }))
                        }
                      />
                      <span>清除现有鉴权头</span>
                    </label>
                  )}
                </div>
              </div>
            )}

            <DialogFooter className='gap-2'>
              <Button
                type='button'
                variant='outline'
                disabled={saveMcpMutation.isPending}
                onClick={() => setMcpDialogOpen(false)}
                className='min-h-11'
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={saveMcpMutation.isPending}
                className='min-h-11 gap-1.5'
              >
                {saveMcpMutation.isPending && (
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                )}
                <span>
                  {saveMcpMutation.isPending ? '正在校验安全策略并保存…' : '保存'}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Read-only Detail Dialog */}
      <Dialog
        open={Boolean(viewMcpTarget)}
        onOpenChange={(open) => {
          if (!open) setViewMcpTarget(null)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{viewMcpTarget?.name}</DialogTitle>
            <DialogDescription>MCP 服务只读配置详情</DialogDescription>
          </DialogHeader>
          {viewMcpTarget && (
            <div className='space-y-3 text-xs'>
              <div className='flex flex-wrap gap-2'>
                <ScopeBadge scope={viewMcpTarget.scope} />
                <Badge variant='outline'>
                  {(viewMcpTarget.transport ?? 'http').toUpperCase()}
                </Badge>
              </div>
              {viewMcpTarget.description && (
                <p className='text-sm text-muted-foreground'>
                  {viewMcpTarget.description}
                </p>
              )}
              <div>
                <p className='font-medium text-muted-foreground mb-1'>接入目标</p>
                <pre className='rounded bg-muted p-2 font-mono whitespace-pre-wrap break-all'>
                  {viewMcpTarget.transport === 'stdio'
                    ? `${viewMcpTarget.command ?? ''} ${(viewMcpTarget.args ?? []).join(' ')}`.trim()
                    : viewMcpTarget.url}
                </pre>
              </div>
              <div>
                <p className='font-medium text-muted-foreground mb-1'>鉴权头状态</p>
                <p>
                  {viewMcpTarget.has_auth_header
                    ? `已加密托管（掩码：${viewMcpTarget.auth_header_masked ?? '****'}）`
                    : '未配置鉴权头'}
                </p>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete MCP AlertDialog */}
      <AlertDialog
        open={Boolean(deleteMcpTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteMcpMutation.isPending) setDeleteMcpTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除 MCP 服务？</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteMcpTarget?.scope === 'workspace'
                ? `「${deleteMcpTarget.name}」为空间共享 MCP 服务，删除后将影响同空间所有成员及已引用智能体，且不可恢复。`
                : `删除个人 MCP 服务「${deleteMcpTarget?.name ?? ''}」后不可恢复。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteMcpError && (
            <Alert variant='destructive' role='alert'>
              <AlertDescription>
                <p>{deleteMcpError.message}</p>
                <RequestIdCopyLine requestId={deleteMcpError.requestId} />
              </AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMcpMutation.isPending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteMcpMutation.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (deleteMcpTarget) deleteMcpMutation.mutate(deleteMcpTarget)
              }}
            >
              {deleteMcpMutation.isPending ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Upsert Tool Policy Dialog */}
      <Dialog
        open={policyDialogOpen}
        onOpenChange={(next) => {
          if (savePolicyMutation.isPending) return
          setPolicyDialogOpen(next)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-md'>
          <form onSubmit={handlePolicySubmit} className='space-y-4'>
            <DialogHeader>
              <DialogTitle>
                {policyForm.mode === 'create'
                  ? '新增工具风控策略'
                  : '修改工具风控策略'}
              </DialogTitle>
              <DialogDescription>
                按精确工具名、前缀（如 mcp:*）或全局通配符 * 覆盖当前工作空间策略。
              </DialogDescription>
            </DialogHeader>

            {policyForm.generalError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  <p>{policyForm.generalError}</p>
                  <RequestIdCopyLine requestId={policyForm.errorRequestId} />
                </AlertDescription>
              </Alert>
            )}

            <div className='space-y-1.5'>
              <Label htmlFor={policyToolId}>工具名称或匹配规则</Label>
              <Input
                id={policyToolId}
                disabled={policyForm.mode === 'edit'}
                value={policyForm.toolName}
                maxLength={160}
                onChange={(e) =>
                  setPolicyForm((prev) => ({
                    ...prev,
                    toolName: e.target.value,
                    fieldErrorToolName: null,
                  }))
                }
                aria-invalid={Boolean(policyForm.fieldErrorToolName)}
                aria-describedby={
                  policyForm.fieldErrorToolName ? policyToolErrId : undefined
                }
                placeholder='例如：bash、mcp:*、mcp:docs'
                className='font-mono'
              />
              {policyForm.fieldErrorToolName && (
                <p
                  id={policyToolErrId}
                  role='alert'
                  className='text-xs font-medium text-destructive'
                >
                  {policyForm.fieldErrorToolName}
                </p>
              )}
            </div>

            <div className='space-y-2'>
              <Label>策略动作</Label>
              <div className='space-y-2'>
                {(
                  [
                    {
                      value: 'allow',
                      title: '自动放行 (allow)',
                      desc: '直接执行并记入审计，不打断对话流',
                    },
                    {
                      value: 'ask',
                      title: '人工审批 (ask)',
                      desc: '触发对话内 HITL 审批卡片，等待确认',
                    },
                    {
                      value: 'deny',
                      title: '禁止执行 (deny)',
                      desc: '直接拦截该工具调用并返回拒绝信息',
                    },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.value}
                    className={`flex cursor-pointer flex-col gap-0.5 rounded-md border p-2.5 text-xs ${
                      policyForm.action === opt.value
                        ? 'border-primary bg-primary/5'
                        : 'border-border'
                    }`}
                  >
                    <div className='flex items-center gap-2 font-medium'>
                      <input
                        type='radio'
                        name='tool-policy-action'
                        value={opt.value}
                        checked={policyForm.action === opt.value}
                        onChange={() =>
                          setPolicyForm((prev) => ({ ...prev, action: opt.value }))
                        }
                      />
                      <span>{opt.title}</span>
                    </div>
                    <span className='text-muted-foreground'>{opt.desc}</span>
                  </label>
                ))}
              </div>
              {policyForm.action === 'allow' && (
                <Alert role='status' className='border-amber-500/40 bg-amber-500/10'>
                  <ShieldAlert className='size-4 text-amber-600' aria-hidden='true' />
                  <AlertDescription className='text-xs'>
                    自动放行将跳过人工确认，请确保提示词注入风险可控且仅授予可信工具。
                  </AlertDescription>
                </Alert>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={policyNoteId}>策略备注（选填）</Label>
              <Input
                id={policyNoteId}
                value={policyForm.note}
                maxLength={500}
                onChange={(e) =>
                  setPolicyForm((prev) => ({ ...prev, note: e.target.value }))
                }
                placeholder='例如：仅允许只读文档检索 MCP 自动执行'
              />
            </div>

            <DialogFooter className='gap-2'>
              <Button
                type='button'
                variant='outline'
                disabled={savePolicyMutation.isPending}
                onClick={() => setPolicyDialogOpen(false)}
                className='min-h-11'
              >
                取消
              </Button>
              <Button
                type='submit'
                disabled={savePolicyMutation.isPending}
                className='min-h-11'
              >
                {savePolicyMutation.isPending ? '正在保存…' : '保存策略'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Tool Policy AlertDialog */}
      <AlertDialog
        open={Boolean(deletePolicyTarget)}
        onOpenChange={(open) => {
          if (!open && !deletePolicyMutation.isPending) {
            setDeletePolicyTarget(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除自定义工具风控规则？</AlertDialogTitle>
            <AlertDialogDescription>
              删除自定义规则后，工具「{deletePolicyTarget?.tool_name ?? ''}」将立即恢复为平台默认安全基线（高危工具默认为人工审批 ask）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePolicyMutation.isPending}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deletePolicyMutation.isPending}
              onClick={(e) => {
                e.preventDefault()
                if (deletePolicyTarget) {
                  deletePolicyMutation.mutate(deletePolicyTarget)
                }
              }}
            >
              {deletePolicyMutation.isPending ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
