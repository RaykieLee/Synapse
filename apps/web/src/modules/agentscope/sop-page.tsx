import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  Workflow,
  XCircle,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import {
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import { listAgents } from './api/agents'
import { listCredentials } from './api/credentials'
import {
  sopApi,
  type SOPPhase,
  type SOPPublic,
  type SOPRunPublic,
  type SOPScope,
  type SOPStepSpec,
  type VerifierKind,
  type WorkspaceGrain,
} from './api/sops'

const PHASE_LABELS: Record<SOPPhase, { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  pending: { label: '待启动', variant: 'outline' },
  running: { label: '执行中', variant: 'default' },
  waiting_human: { label: '待人工签核', variant: 'secondary' },
  completed: { label: '已完成', variant: 'secondary' },
  failed: { label: '失败', variant: 'destructive' },
  cancelled: { label: '已取消', variant: 'outline' },
}

const VERIFIER_LABELS: Record<VerifierKind, string> = {
  none: '无验收',
  agent: 'AI 验收',
  human: '人工签核',
}

function makeEmptyStep(agentId: string, index: number): SOPStepSpec {
  return {
    id: `step_${Date.now()}_${index}`,
    subject: `步骤 ${index + 1}`,
    description: '',
    executor_agent_id: agentId,
    executor_session_key: `exec_${index + 1}`,
    verifier_kind: 'none',
    verifier_agent_id: null,
    verifier_session_key: `review_${index + 1}`,
    verifier_criteria: '',
    max_attempts: 3,
  }
}

export function SopPage({ workspaceId }: { workspaceId: string }) {
  const api = sopApi(workspaceId)
  const queryClient = useQueryClient()

  const [scopeFilter, setScopeFilter] = useState<SOPScope | undefined>(undefined)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingSop, setEditingSop] = useState<SOPPublic | null>(null)
  const [runDrawerSop, setRunDrawerSop] = useState<SOPPublic | null>(null)
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // SOP Editor state
  const [sopName, setSopName] = useState('')
  const [sopDesc, setSopDesc] = useState('')
  const [sopScope, setSopScope] = useState<SOPScope>('workspace')
  const [sopGrain, setSopGrain] = useState<WorkspaceGrain>('run')
  const [steps, setSteps] = useState<SOPStepSpec[]>([])

  // Run starter state
  const [runTitle, setRunTitle] = useState('')
  const [runInput, setRunInput] = useState('')
  const [runCredId, setRunCredId] = useState('')
  const [runModel, setRunModel] = useState('')
  const [verdictComment, setVerdictComment] = useState('')

  const sopsQuery = useQuery({
    queryKey: ['agentscope', workspaceId, 'sops', scopeFilter],
    queryFn: () => api.list(scopeFilter),
  })

  const agentsQuery = useQuery({
    queryKey: ['agentscope', workspaceId, 'agents', 'sop-picker'],
    queryFn: () => listAgents({ workspaceId }),
  })

  const credsQuery = useQuery({
    queryKey: ['agentscope', workspaceId, 'credentials', 'sop-picker'],
    queryFn: () => listCredentials({ workspaceId }),
  })

  const runsQuery = useQuery({
    queryKey: ['agentscope', workspaceId, 'sop-runs', runDrawerSop?.id],
    queryFn: () => api.listRuns(runDrawerSop!.id),
    enabled: Boolean(runDrawerSop),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? []
      return items.some((r) => r.phase === 'running') ? 1500 : false
    },
  })

  const activeRunQuery = useQuery({
    queryKey: ['agentscope', workspaceId, 'sop-run', activeRunId],
    queryFn: () => api.getRun(activeRunId!),
    enabled: Boolean(activeRunId),
    refetchInterval: (query) =>
      query.state.data?.phase === 'running' ? 1200 : false,
  })

  const agents = agentsQuery.data?.items ?? []
  const creds = credsQuery.data?.items ?? []
  const sops = sopsQuery.data?.items ?? []
  const agentName = (id?: string | null) =>
    agents.find((a) => a.id === id)?.name ?? (id ? id.slice(0, 8) : '-')

  const openCreate = () => {
    setErrorMsg(null)
    setEditingSop(null)
    setSopName('')
    setSopDesc('')
    setSopScope('workspace')
    setSopGrain('run')
    setSteps(agents[0] ? [makeEmptyStep(agents[0].id, 0)] : [])
    setEditorOpen(true)
  }

  const openEdit = (sop: SOPPublic) => {
    setErrorMsg(null)
    setEditingSop(sop)
    setSopName(sop.name)
    setSopDesc(sop.description)
    setSopScope(sop.scope)
    setSopGrain(sop.workspace_grain)
    setSteps(sop.steps.map((s) => ({ ...s })))
    setEditorOpen(true)
  }

  const saveSopMutation = useMutation({
    mutationFn: () => {
      const body = {
        name: sopName.trim(),
        description: sopDesc.trim(),
        scope: sopScope,
        workspace_grain: sopGrain,
        steps,
      }
      return editingSop ? api.update(editingSop.id, body) : api.create(body)
    },
    onSuccess: () => {
      setErrorMsg(null)
      setEditorOpen(false)
      void queryClient.invalidateQueries({ queryKey: ['agentscope', workspaceId, 'sops'] })
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '保存 SOP 失败'),
  })

  const deleteSopMutation = useMutation({
    mutationFn: (id: string) => api.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['agentscope', workspaceId, 'sops'] })
    },
  })

  const startRunMutation = useMutation({
    mutationFn: () =>
      api.startRun(runDrawerSop!.id, {
        title: runTitle.trim() || undefined,
        input_text: runInput.trim(),
        credential_id: runCredId || null,
        model: runModel.trim() || null,
      }),
    onSuccess: (created) => {
      setErrorMsg(null)
      setRunInput('')
      setRunTitle('')
      setActiveRunId(created.id)
      void queryClient.invalidateQueries({
        queryKey: ['agentscope', workspaceId, 'sop-runs', runDrawerSop?.id],
      })
    },
    onError: (err) => setErrorMsg(err instanceof Error ? err.message : '启动运行失败'),
  })

  const verdictMutation = useMutation({
    mutationFn: (payload: { runId: string; approved: boolean }) =>
      api.submitVerdict(payload.runId, {
        approved: payload.approved,
        comment: verdictComment.trim(),
      }),
    onSuccess: (updated) => {
      setVerdictComment('')
      void queryClient.invalidateQueries({
        queryKey: ['agentscope', workspaceId, 'sop-run', updated.id],
      })
      void queryClient.invalidateQueries({
        queryKey: ['agentscope', workspaceId, 'sop-runs', updated.sop_id],
      })
    },
  })

  const displayedRun: SOPRunPublic | undefined =
    activeRunQuery.data ??
    runsQuery.data?.items.find((r) => r.id === activeRunId) ??
    runsQuery.data?.items[0]

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-semibold tracking-tight'>SOP 标准作业程序</h1>
            <Badge variant='outline' className='font-normal'>
              共 {sops.length} 条
            </Badge>
          </div>
          <p className='text-sm text-muted-foreground'>
            将复杂业务拆解为有序里程碑，每步可指定执行数字员工、AI 验收官或人工签核节点。
          </p>
        </div>
        <div className='flex shrink-0 items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='min-h-11 gap-1.5 sm:min-h-9'
            onClick={() => void sopsQuery.refetch()}
          >
            <RefreshCw className={`size-3.5 ${sopsQuery.isFetching ? 'animate-spin' : ''}`} aria-hidden='true' />
            <span>刷新</span>
          </Button>
          <Button
            type='button'
            size='sm'
            className='min-h-11 gap-1.5 sm:min-h-9'
            onClick={openCreate}
            disabled={agents.length === 0}
          >
            <Plus className='size-3.5' aria-hidden='true' />
            <span>新建 SOP</span>
          </Button>
        </div>
      </div>

      {/* Scope Filter */}
      <div className='bg-muted/60 inline-flex w-fit items-center gap-1 rounded-lg p-1'>
        {(
          [
            { key: undefined, label: '全部' },
            { key: 'workspace', label: '工作区共享' },
            { key: 'personal', label: '仅个人' },
          ] as const
        ).map(({ key, label }) => (
          <Button
            key={label}
            type='button'
            size='sm'
            variant={scopeFilter === key ? 'secondary' : 'ghost'}
            onClick={() => setScopeFilter(key)}
            className={`min-h-8 ${scopeFilter === key ? 'bg-background shadow-xs' : 'text-muted-foreground'}`}
          >
            {label}
          </Button>
        ))}
      </div>

      {sopsQuery.isError ? (
        <Alert variant='destructive'>
          <AlertTitle>加载 SOP 失败</AlertTitle>
          <AlertDescription>请稍后重试或检查后端服务状态。</AlertDescription>
        </Alert>
      ) : sops.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-center gap-3 p-10 text-center'>
            <div className='bg-muted flex size-12 items-center justify-center rounded-xl'>
              <Workflow className='size-6 text-muted-foreground' aria-hidden='true' />
            </div>
            <p className='text-sm text-muted-foreground'>
              还没有 SOP 流程。点击右上角「新建 SOP」编排你的第一条多步骤数字员工流水线。
            </p>
          </CardContent>
        </Card>
      ) : (
        <section className='grid gap-4 md:grid-cols-2'>
          {sops.map((sop) => (
            <Card
              key={sop.id}
              className='group/row flex flex-col justify-between'
            >
              <CardHeader className='space-y-2 pb-3'>
                <div className='flex items-start justify-between gap-2'>
                  <div className='flex min-w-0 items-center gap-2.5'>
                    <div className='bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg'>
                      <Workflow className='size-4' aria-hidden='true' />
                    </div>
                    <CardTitle className='truncate text-base'>{sop.name}</CardTitle>
                  </div>
                  <Badge variant='outline' className='shrink-0 text-[10px] font-normal'>
                    {sop.scope === 'workspace' ? '工作区' : '个人'} · {sop.steps.length} 步
                  </Badge>
                </div>
                {sop.description && (
                  <CardDescription className='line-clamp-2 text-xs'>
                    {sop.description}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent className='space-y-4'>
                {/* Visual Step Pipeline Preview */}
                <div className='flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/20 p-2.5'>
                  {sop.steps.map((step, i) => (
                    <div key={step.id} className='flex items-center gap-1.5'>
                      <div className='flex items-center gap-1 rounded-md border bg-background px-2 py-1 text-[11px]'>
                        <span className='font-medium'>{step.subject}</span>
                        {step.verifier_kind !== 'none' && (
                          <Badge variant='secondary' className='px-1 py-0 text-[9px] font-normal'>
                            {VERIFIER_LABELS[step.verifier_kind]}
                          </Badge>
                        )}
                      </div>
                      {i < sop.steps.length - 1 && (
                        <ArrowRight className='size-3 text-muted-foreground' aria-hidden='true' />
                      )}
                    </div>
                  ))}
                </div>

                <div className='flex items-center justify-end border-t pt-3'>
                  <ListRowActions>
                    <ListIconAction
                      label='运行与签核'
                      onClick={() => {
                        setErrorMsg(null)
                        setActiveRunId(null)
                        setRunDrawerSop(sop)
                        if (!runCredId && creds[0]) setRunCredId(creds[0].id)
                      }}
                    >
                      <Play className='size-4' aria-hidden='true' />
                    </ListIconAction>
                    <ListRowActionMenu label={`SOP 操作：${sop.name}`}>
                      <DropdownMenuItem onClick={() => openEdit(sop)}>
                        <Pencil className='size-4' aria-hidden='true' />
                        编辑
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant='destructive'
                        disabled={
                          deleteSopMutation.isPending &&
                          deleteSopMutation.variables === sop.id
                        }
                        onClick={() => {
                          if (
                            !window.confirm(
                              `确定删除 SOP「${sop.name}」？删除后不可恢复。`
                            )
                          ) {
                            return
                          }
                          deleteSopMutation.mutate(sop.id)
                        }}
                      >
                        <Trash2 className='size-4' aria-hidden='true' />
                        删除
                      </DropdownMenuItem>
                    </ListRowActionMenu>
                  </ListRowActions>
                </div>
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      {/* SOP Editor Sheet */}
      <Sheet open={editorOpen} onOpenChange={setEditorOpen}>
        <SheetContent className='w-full overflow-y-auto p-6 sm:max-w-2xl'>
          <SheetHeader className='pb-4'>
            <SheetTitle>{editingSop ? '编辑 SOP 流程' : '新建 SOP 流程'}</SheetTitle>
            <SheetDescription className='text-xs'>
              定义有序里程碑，每步指定执行者、上下文键（session_key）以及验收方式。
            </SheetDescription>
          </SheetHeader>
          <div className='space-y-4'>
            {errorMsg && (
              <Alert variant='destructive'>
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}
            <div className='grid gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5 sm:col-span-2'>
                <Label htmlFor='sop-name' className='text-xs'>流程名称</Label>
                <Input
                  id='sop-name'
                  value={sopName}
                  onChange={(e) => setSopName(e.target.value)}
                  placeholder='如 架构方案评审流水线'
                />
              </div>
              <div className='space-y-1.5 sm:col-span-2'>
                <Label htmlFor='sop-desc' className='text-xs'>流程说明</Label>
                <Textarea
                  id='sop-desc'
                  rows={2}
                  value={sopDesc}
                  onChange={(e) => setSopDesc(e.target.value)}
                  placeholder='说明该 SOP 的适用场景与产出物'
                />
              </div>
              <div className='space-y-1.5'>
                <Label className='text-xs'>可见范围</Label>
                <Select value={sopScope} onValueChange={(v) => setSopScope(v as SOPScope)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value='workspace'>工作区共享</SelectItem>
                    <SelectItem value='personal'>仅自己可见</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className='space-y-1.5'>
                <Label className='text-xs'>工作区粒度</Label>
                <Select value={sopGrain} onValueChange={(v) => setSopGrain(v as WorkspaceGrain)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value='run'>每次运行共享工作区（run）</SelectItem>
                    <SelectItem value='per_session_key'>按会话键隔离（per_session_key）</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className='space-y-3 border-t pt-4'>
              <div className='flex items-center justify-between'>
                <p className='text-sm font-semibold'>步骤编排（{steps.length}）</p>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-8 gap-1 text-xs'
                  onClick={() =>
                    agents[0] &&
                    setSteps((prev) => [...prev, makeEmptyStep(agents[0].id, prev.length)])
                  }
                >
                  <Plus className='size-3.5' aria-hidden='true' />
                  <span>添加步骤</span>
                </Button>
              </div>

              {steps.map((step, idx) => (
                <div key={step.id} className='space-y-2.5 rounded-lg border bg-muted/20 p-3'>
                  <div className='flex items-center justify-between'>
                    <Badge variant='outline' className='text-[10px]'>第 {idx + 1} 步</Badge>
                    {steps.length > 1 && (
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-7 w-7 p-0 text-muted-foreground hover:text-destructive'
                        onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className='size-3.5' aria-hidden='true' />
                      </Button>
                    )}
                  </div>
                  <div className='grid gap-2.5 sm:grid-cols-2'>
                    <div className='space-y-1'>
                      <Label className='text-xs'>步骤标题</Label>
                      <Input
                        value={step.subject}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, subject: e.target.value } : s)),
                          )
                        }
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>执行智能体</Label>
                      <Select
                        value={step.executor_agent_id}
                        onValueChange={(v) =>
                          setSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, executor_agent_id: v } : s)),
                          )
                        }
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {agents.map((a) => (
                            <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className='space-y-1 sm:col-span-2'>
                      <Label className='text-xs'>步骤要求</Label>
                      <Textarea
                        rows={2}
                        value={step.description}
                        placeholder='描述本步骤需要交付的内容'
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, description: e.target.value } : s)),
                          )
                        }
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>验收方式</Label>
                      <Select
                        value={step.verifier_kind}
                        onValueChange={(v) =>
                          setSteps((prev) =>
                            prev.map((s, i) =>
                              i === idx
                                ? {
                                    ...s,
                                    verifier_kind: v as VerifierKind,
                                    verifier_agent_id:
                                      v === 'agent' ? (s.verifier_agent_id ?? agents[0]?.id ?? null) : null,
                                  }
                                : s,
                            ),
                          )
                        }
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value='none'>无验收（自动通过）</SelectItem>
                          <SelectItem value='agent'>AI 智能体验收</SelectItem>
                          <SelectItem value='human'>人工签核（暂停等待审批）</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>最大尝试次数</Label>
                      <Input
                        type='number'
                        min={1}
                        max={10}
                        value={step.max_attempts}
                        onChange={(e) =>
                          setSteps((prev) =>
                            prev.map((s, i) =>
                              i === idx
                                ? { ...s, max_attempts: Math.max(1, Math.min(10, Number(e.target.value) || 3)) }
                                : s,
                            ),
                          )
                        }
                      />
                    </div>
                    {step.verifier_kind === 'agent' && (
                      <div className='space-y-1 sm:col-span-2'>
                        <Label className='text-xs'>验收智能体</Label>
                        <Select
                          value={step.verifier_agent_id ?? ''}
                          onValueChange={(v) =>
                            setSteps((prev) =>
                              prev.map((s, i) => (i === idx ? { ...s, verifier_agent_id: v } : s)),
                            )
                          }
                        >
                          <SelectTrigger><SelectValue placeholder='选择验收智能体' /></SelectTrigger>
                          <SelectContent>
                            {agents.map((a) => (
                              <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className='flex justify-end gap-2 border-t pt-4'>
              <Button variant='outline' onClick={() => setEditorOpen(false)}>取消</Button>
              <Button
                disabled={saveSopMutation.isPending || !sopName.trim() || steps.length === 0}
                onClick={() => saveSopMutation.mutate()}
                className='gap-1.5'
              >
                {saveSopMutation.isPending && <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />}
                <span>保存 SOP</span>
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Run & Human Sign-off Sheet */}
      <Sheet
        open={Boolean(runDrawerSop)}
        onOpenChange={(open) => {
          if (!open) {
            setRunDrawerSop(null)
            setActiveRunId(null)
          }
        }}
      >
        <SheetContent className='w-full overflow-y-auto p-6 sm:max-w-3xl'>
          {runDrawerSop && (
            <>
              <SheetHeader className='pb-4'>
                <SheetTitle>{runDrawerSop.name} · 运行与签核</SheetTitle>
                <SheetDescription className='text-xs'>
                  启动后会在后台依次执行各步骤；遇到人工签核节点将暂停等待你的审批意见。
                </SheetDescription>
              </SheetHeader>

              <div className='space-y-5'>
                {errorMsg && (
                  <Alert variant='destructive'>
                    <AlertDescription>{errorMsg}</AlertDescription>
                  </Alert>
                )}

                {/* Start New Run */}
                <div className='space-y-3 rounded-lg border bg-muted/20 p-3'>
                  <p className='text-xs font-semibold'>发起新运行</p>
                  <div className='grid gap-2.5 sm:grid-cols-2'>
                    <div className='space-y-1'>
                      <Label htmlFor='run-title' className='text-xs'>运行标题（可选）</Label>
                      <Input
                        id='run-title'
                        value={runTitle}
                        onChange={(e) => setRunTitle(e.target.value)}
                        placeholder='默认自动生成时间戳标题'
                      />
                    </div>
                    <div className='space-y-1'>
                      <Label className='text-xs'>默认模型（可选，留空沿用员工配置）</Label>
                      <Input
                        value={runModel}
                        onChange={(e) => setRunModel(e.target.value)}
                        placeholder='如 qwen3.6-flash'
                      />
                    </div>
                  </div>
                  <div className='space-y-1'>
                    <Label htmlFor='run-input' className='text-xs'>任务输入</Label>
                    <Textarea
                      id='run-input'
                      rows={2}
                      value={runInput}
                      onChange={(e) => setRunInput(e.target.value)}
                      placeholder='输入本次 SOP 流程要处理的具体需求…'
                    />
                  </div>
                  <Button
                    size='sm'
                    disabled={startRunMutation.isPending || !runInput.trim()}
                    onClick={() => startRunMutation.mutate()}
                    className='gap-1.5'
                  >
                    {startRunMutation.isPending ? (
                      <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />
                    ) : (
                      <Play className='size-3.5' aria-hidden='true' />
                    )}
                    <span>立即启动</span>
                  </Button>
                </div>

                {/* Run Selector */}
                {(runsQuery.data?.items ?? []).length > 0 && (
                  <div className='space-y-2'>
                    <p className='text-xs font-semibold'>历史运行</p>
                    <div className='flex flex-wrap gap-1.5'>
                      {(runsQuery.data?.items ?? []).slice(0, 8).map((r) => (
                        <Button
                          key={r.id}
                          size='sm'
                          variant={displayedRun?.id === r.id ? 'secondary' : 'outline'}
                          className='h-8 gap-1.5 text-xs'
                          onClick={() => setActiveRunId(r.id)}
                        >
                          <span>{r.title}</span>
                          <Badge variant={PHASE_LABELS[r.phase].variant} className='px-1 py-0 text-[9px]'>
                            {PHASE_LABELS[r.phase].label}
                          </Badge>
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Active Run Timeline */}
                {displayedRun && (
                  <div className='space-y-3 rounded-lg border p-4'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <div>
                        <p className='text-sm font-semibold'>{displayedRun.title}</p>
                        <p className='text-xs text-muted-foreground'>{displayedRun.input_text}</p>
                      </div>
                      <Badge variant={PHASE_LABELS[displayedRun.phase].variant}>
                        {displayedRun.phase === 'running' && (
                          <Loader2 className='mr-1 size-3 animate-spin' aria-hidden='true' />
                        )}
                        {PHASE_LABELS[displayedRun.phase].label}
                      </Badge>
                    </div>

                    {displayedRun.last_error && (
                      <Alert variant='destructive'>
                        <AlertDescription className='text-xs'>{displayedRun.last_error}</AlertDescription>
                      </Alert>
                    )}

                    <div className='space-y-2.5'>
                      {displayedRun.steps_state.map((st, idx) => (
                        <div key={st.step_id} className='space-y-2 rounded-lg border bg-background p-3'>
                          <div className='flex flex-wrap items-center justify-between gap-2'>
                            <div className='flex items-center gap-2'>
                              {st.status === 'approved' ? (
                                <CheckCircle2 className='size-4 text-emerald-600' aria-hidden='true' />
                              ) : st.status === 'waiting_human' ? (
                                <UserCheck className='size-4 text-amber-600' aria-hidden='true' />
                              ) : st.status === 'failed' || st.status === 'rejected' ? (
                                <XCircle className='size-4 text-destructive' aria-hidden='true' />
                              ) : st.status === 'running' ? (
                                <Loader2 className='size-4 animate-spin text-primary' aria-hidden='true' />
                              ) : (
                                <Clock className='size-4 text-muted-foreground' aria-hidden='true' />
                              )}
                              <span className='text-sm font-medium'>
                                {idx + 1}. {st.subject}
                              </span>
                              <span className='text-[11px] text-muted-foreground'>
                                执行：{agentName(st.executor_agent_id)}
                              </span>
                            </div>
                            <Badge variant='outline' className='text-[10px] font-normal'>
                              尝试 {st.attempts}/{st.max_attempts} · {VERIFIER_LABELS[st.verifier_kind]}
                            </Badge>
                          </div>

                          {st.output && (
                            <pre className='max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2.5 font-sans text-xs leading-relaxed'>
                              {st.output}
                            </pre>
                          )}

                          {st.verdict_comment && (
                            <p className='text-xs text-muted-foreground'>
                              验收意见：{st.verdict_comment}
                            </p>
                          )}

                          {st.error && (
                            <p className='text-xs text-destructive'>{st.error}</p>
                          )}

                          {/* Interactive Human Sign-off Controls */}
                          {st.status === 'waiting_human' && displayedRun.phase === 'waiting_human' && (
                            <div className='space-y-2 border-t pt-2.5'>
                              <Textarea
                                rows={2}
                                value={verdictComment}
                                onChange={(e) => setVerdictComment(e.target.value)}
                                placeholder='输入签核意见（退回时将反馈给执行智能体重写）…'
                              />
                              <div className='flex flex-wrap gap-2'>
                                <Button
                                  size='sm'
                                  disabled={verdictMutation.isPending}
                                  onClick={() =>
                                    verdictMutation.mutate({ runId: displayedRun.id, approved: true })
                                  }
                                  className='gap-1.5'
                                >
                                  <CheckCircle2 className='size-3.5' aria-hidden='true' />
                                  <span>签核通过并继续</span>
                                </Button>
                                <Button
                                  size='sm'
                                  variant='outline'
                                  disabled={verdictMutation.isPending}
                                  onClick={() =>
                                    verdictMutation.mutate({ runId: displayedRun.id, approved: false })
                                  }
                                  className='gap-1.5'
                                >
                                  <XCircle className='size-3.5' aria-hidden='true' />
                                  <span>退回修改</span>
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
