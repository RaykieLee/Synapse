import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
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
import {
  ListIconAction,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  createCredential,
  deleteCredential,
  listCredentials,
  listGatewayModels,
  updateCredential,
  type CredentialPublic,
} from './api/credentials'
import {
  createClientRequestId,
  extractErrorRequestId,
  formatApiErrorMessage,
} from './api/request-meta'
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

interface CredentialFormState {
  mode: 'create' | 'edit'
  target?: CredentialPublic
  name: string
  scope: ResourceScope
  apiKey: string
  showKey: boolean
  fieldErrorName: string | null
  fieldErrorKey: string | null
  generalError: string | null
  errorRequestId: string | null
}

function emptyFormState(): CredentialFormState {
  return {
    mode: 'create',
    name: '',
    scope: 'personal',
    apiKey: '',
    showKey: false,
    fieldErrorName: null,
    fieldErrorKey: null,
    generalError: null,
    errorRequestId: null,
  }
}

export function CredentialsPage({ workspaceId }: { workspaceId: string }) {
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
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState<CredentialFormState>(emptyFormState)
  const [deleteTarget, setDeleteTarget] = useState<CredentialPublic | null>(null)
  const [deleteError, setDeleteError] = useState<{
    message: string
    requestId?: string
  } | null>(null)
  const [testedCredentialId, setTestedCredentialId] = useState<string | null>(
    null,
  )

  const nameInputId = useId()
  const keyInputId = useId()
  const nameErrId = useId()
  const keyErrId = useId()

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

  const testedModelsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'models',
      { credentialId: testedCredentialId ?? '' },
    ),
    queryFn: ({ signal }) =>
      listGatewayModels({
        workspaceId,
        credentialId: testedCredentialId ?? '',
        signal,
      }),
    enabled: Boolean(workspaceId && testedCredentialId),
    retry: false,
  })

  const invalidateCredentialCaches = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          user?.id,
          tenantId,
          workspaceId,
          'agentscope',
          'credentials',
        ),
      }),
      queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          user?.id,
          tenantId,
          workspaceId,
          'agentscope',
          'models',
        ),
      }),
      queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          user?.id,
          tenantId,
          workspaceId,
          'agentscope',
          'agents',
        ),
      }),
    ])
  }

  const saveMutation = useMutation({
    mutationFn: async (current: CredentialFormState) => {
      const requestId = createClientRequestId()
      try {
        if (current.mode === 'create') {
          return await createCredential({
            workspaceId,
            requestId,
            body: {
              name: current.name.trim(),
              scope: current.scope,
              api_key: current.apiKey.trim(),
            },
          })
        }
        return await updateCredential({
          workspaceId,
          credentialId: current.target!.id,
          requestId,
          body: {
            name: current.name.trim(),
            ...(current.apiKey.trim()
              ? { api_key: current.apiKey.trim() }
              : {}),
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
      toast.success('凭据已通过网关校验并保存')
      setForm(emptyFormState())
      setDialogOpen(false)
      await invalidateCredentialCaches()
    },
    onError: async (error: unknown) => {
      const rid =
        extractErrorRequestId(
          error,
          (error as { clientRequestId?: string })?.clientRequestId,
        ) ?? null
      if (error instanceof ApiError && error.status === 404) {
        toast.error('该凭据不存在、已被删除，或不属于当前账号与工作空间')
        setDialogOpen(false)
        await invalidateCredentialCaches()
        return
      }
      if (error instanceof ApiError && error.status === 422) {
        setForm((prev) => ({
          ...prev,
          fieldErrorName: null,
          fieldErrorKey:
            error.message ||
            '模型网关校验未通过：密钥无效、已停用，或不属于当前租户/工作空间，请核对后重试。',
          generalError: null,
          errorRequestId: rid,
        }))
        return
      }
      if (error instanceof ApiError && error.status === 409) {
        setForm((prev) => ({
          ...prev,
          fieldErrorName: error.message || '当前作用域下已存在同名凭据，请更换名称',
          fieldErrorKey: null,
          generalError: null,
          errorRequestId: rid,
        }))
        return
      }
      setForm((prev) => ({
        ...prev,
        fieldErrorName: null,
        fieldErrorKey: null,
        generalError: formatApiErrorMessage(
          error,
          '模型网关暂不可用，尚未保存凭据，请稍后重试',
        ),
        errorRequestId: rid,
      }))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (target: CredentialPublic) => {
      const requestId = createClientRequestId()
      try {
        await deleteCredential({
          workspaceId,
          credentialId: target.id,
          requestId,
        })
      } catch (err) {
        if (err instanceof ApiError) {
          throw Object.assign(err, { clientRequestId: requestId })
        }
        throw err
      }
    },
    onSuccess: async (_data, target) => {
      toast.success(`已删除凭据「${target.name}」`)
      if (testedCredentialId === target.id) {
        setTestedCredentialId(null)
      }
      setDeleteError(null)
      setDeleteTarget(null)
      await invalidateCredentialCaches()
    },
    onError: async (error: unknown) => {
      const rid = extractErrorRequestId(
        error,
        (error as { clientRequestId?: string })?.clientRequestId,
      )
      if (error instanceof ApiError && error.status === 404) {
        setTestedCredentialId(null)
        setDeleteTarget(null)
        setDeleteError(null)
        toast.error('该凭据不存在、已被删除，或不属于当前账号与工作空间')
        await invalidateCredentialCaches()
        return
      }
      setDeleteError({
        message: formatApiErrorMessage(error, '删除凭据失败，请稍后重试'),
        requestId: rid,
      })
    },
  })

  const allItems = credentialsQuery.data?.items ?? []
  const workspaceCount = allItems.filter((c) => c.scope === 'workspace').length
  const personalCount = allItems.filter((c) => c.scope === 'personal').length
  const filteredItems =
    scopeFilter === 'all'
      ? allItems
      : allItems.filter((c) => c.scope === scopeFilter)

  const openCreateDialog = () => {
    setForm(emptyFormState())
    setDialogOpen(true)
  }

  const openEditDialog = (item: CredentialPublic) => {
    setForm({
      mode: 'edit',
      target: item,
      name: item.name,
      scope: item.scope,
      apiKey: '',
      showKey: false,
      fieldErrorName: null,
      fieldErrorKey: null,
      generalError: null,
      errorRequestId: null,
    })
    setDialogOpen(true)
  }

  const handleSubmitForm = (event: React.FormEvent) => {
    event.preventDefault()
    if (saveMutation.isPending) return
    const trimmedName = form.name.trim()
    const trimmedKey = form.apiKey.trim()
    if (!trimmedName || trimmedName.length > 80) {
      setForm((prev) => ({
        ...prev,
        fieldErrorName: '请输入 1–80 个字符的凭据名称',
      }))
      return
    }
    if (form.mode === 'create' && !trimmedKey) {
      setForm((prev) => ({
        ...prev,
        fieldErrorKey: '请输入 Synapse 模型网关 API Key',
      }))
      return
    }
    saveMutation.mutate(form)
  }

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <h1 className='text-2xl font-semibold tracking-tight'>模型与凭据</h1>
          <p className='max-w-3xl text-sm text-muted-foreground'>
            所有模型流量强制经由 Synapse Model Gateway 路由；凭据仅加密托管于主库，执行时按需换取短期令牌。
          </p>
        </div>
        {perms.canConfigure && (
          <Button
            type='button'
            onClick={openCreateDialog}
            className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
          >
            <Plus className='size-4' aria-hidden='true' />
            <span>添加凭据</span>
          </Button>
        )}
      </div>

      <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

      <div
        className='bg-muted/60 inline-flex w-fit flex-wrap items-center gap-1 rounded-lg p-1'
        role='group'
        aria-label='按作用域筛选凭据'
      >
        {(
          [
            { key: 'all', label: `全部 (${allItems.length})` },
            { key: 'workspace', label: `空间共享 (${workspaceCount})` },
            { key: 'personal', label: `个人私有 (${personalCount})` },
          ] as const
        ).map(({ key, label }) => (
          <Button
            key={key}
            type='button'
            size='sm'
            variant={scopeFilter === key ? 'secondary' : 'ghost'}
            onClick={() => setScopeFilter(key)}
            aria-pressed={scopeFilter === key}
            className={`min-h-11 sm:min-h-8 ${scopeFilter === key ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
          >
            {label}
          </Button>
        ))}
      </div>

      {credentialsQuery.isLoading ? (
        <div className='space-y-3'>
          {[0, 1, 2].map((idx) => (
            <Card key={idx}>
              <CardContent className='space-y-2 p-4'>
                <Skeleton className='h-5 w-48' />
                <Skeleton className='h-4 w-72' />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : credentialsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>无法加载凭据列表</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {formatApiErrorMessage(
                credentialsQuery.error,
                '读取工作空间凭据失败，请稍后重试。',
              )}
            </p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(credentialsQuery.error)}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void credentialsQuery.refetch()}
              className='min-h-11 gap-1.5 sm:min-h-8'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : filteredItems.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-start gap-3 p-6'>
            <div className='flex items-center gap-2 text-muted-foreground'>
              <KeyRound className='size-5' aria-hidden='true' />
              <p className='text-sm'>
                {allItems.length === 0
                  ? perms.canConfigure
                    ? '当前工作空间暂无可用模型凭据，请添加第一条 Gateway API Key。'
                    : '当前工作空间暂无可用模型凭据，请联系管理员配置空间共享凭据。'
                  : '当前筛选条件下暂无凭据。'}
              </p>
            </div>
            {allItems.length === 0 && perms.canConfigure ? (
              <Button
                type='button'
                onClick={openCreateDialog}
                className='min-h-11 sm:min-h-9'
              >
                添加第一条凭据
              </Button>
            ) : (
              allItems.length > 0 && (
                <Button
                  type='button'
                  variant='outline'
                  onClick={() => setScopeFilter('all')}
                  className='min-h-11 sm:min-h-9'
                >
                  查看全部
                </Button>
              )
            )}
          </CardContent>
        </Card>
      ) : (
        <div className='space-y-3'>
          {filteredItems.map((item) => {
            const isTesting = testedCredentialId === item.id
            const ownerLabel =
              item.scope === 'workspace'
                ? `创建者：${item.owner_display_name || '空间成员'}${item.owner_user_id === user?.id ? '（由我创建）' : ''}`
                : '仅自己可见'

            return (
              <Card key={item.id} className='group/row'>
                <CardHeader className='gap-2 pb-3'>
                  <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
                    <div className='flex min-w-0 items-start gap-3'>
                      <div className='bg-amber-500/10 text-amber-600 dark:text-amber-400 mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg'>
                        <KeyRound className='size-4' aria-hidden='true' />
                      </div>
                      <div className='min-w-0 space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <CardTitle className='truncate text-base'>
                            {item.name}
                          </CardTitle>
                          <ScopeBadge scope={item.scope} />
                        </div>
                        <CardDescription className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
                          <span className='bg-muted rounded px-1.5 py-0.5 font-mono text-[11px] text-foreground/80'>
                            {item.key_prefix_masked}
                          </span>
                          <span>{ownerLabel}</span>
                          <span className='tabular-nums'>
                            更新于 {new Date(item.updated_at).toLocaleString()}
                          </span>
                        </CardDescription>
                      </div>
                    </div>

                    <ListRowActions className='shrink-0'>
                      <ListIconAction
                        label={isTesting ? '收起可用模型' : '查看可用模型'}
                        onClick={() =>
                          setTestedCredentialId(isTesting ? null : item.id)
                        }
                      >
                        {isTesting ? (
                          <EyeOff className='size-4' aria-hidden='true' />
                        ) : (
                          <Eye className='size-4' aria-hidden='true' />
                        )}
                      </ListIconAction>
                      {(item.can_edit || item.can_delete) && (
                        <ListRowActionMenu label='凭据操作'>
                          {item.can_edit && (
                            <DropdownMenuItem
                              onClick={() => openEditDialog(item)}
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
                                  setDeleteError(null)
                                  setDeleteTarget(item)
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
                </CardHeader>

                {isTesting && (
                  <CardContent className='border-t pt-4'>
                    {testedModelsQuery.isFetching ? (
                      <div className='flex items-center gap-2 text-sm text-muted-foreground'>
                        <Loader2
                          className='size-4 animate-spin'
                          aria-hidden='true'
                        />
                        <span>正在通过模型网关读取实时可用模型…</span>
                      </div>
                    ) : testedModelsQuery.isError ? (
                      <Alert variant='destructive' role='alert'>
                        <AlertTitle>模型网关校验失败</AlertTitle>
                        <AlertDescription className='space-y-2'>
                          <p>
                            {formatApiErrorMessage(
                              testedModelsQuery.error,
                              '无法从模型网关加载模型列表',
                            )}
                          </p>
                          <RequestIdCopyLine
                            requestId={extractErrorRequestId(
                              testedModelsQuery.error,
                            )}
                          />
                        </AlertDescription>
                      </Alert>
                    ) : (testedModelsQuery.data?.models.length ?? 0) === 0 ? (
                      <p className='text-sm text-muted-foreground'>
                        模型网关连接正常，但该凭据当前未授权任何可用模型。
                      </p>
                    ) : (
                      <div className='space-y-2'>
                        <div className='flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400'>
                          <CheckCircle2
                            className='size-3.5'
                            aria-hidden='true'
                          />
                          <span>
                            网关已授权 {testedModelsQuery.data?.models.length}{' '}
                            个模型
                          </span>
                        </div>
                        <div className='flex flex-wrap gap-1.5'>
                          {testedModelsQuery.data?.models.map((m) => (
                            <Badge
                              key={m.id}
                              variant='secondary'
                              className='font-mono text-xs break-all'
                            >
                              {m.id}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardContent>
                )}
              </Card>
            )
          })}
        </div>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (saveMutation.isPending) return
          setDialogOpen(next)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
          <form onSubmit={handleSubmitForm} className='space-y-4'>
            <DialogHeader>
              <DialogTitle>
                {form.mode === 'create' ? '添加模型网关凭据' : '编辑模型凭据'}
              </DialogTitle>
              <DialogDescription>
                所有模型凭据仅加密托管于 Synapse 主库；执行对话与定时任务时仅向模型网关换取限定当前空间、短暂有效期的执行令牌，独立运行数据面不保留长期明文密钥。
              </DialogDescription>
            </DialogHeader>

            {form.generalError && (
              <Alert variant='destructive' role='alert'>
                <AlertTitle>保存未成功</AlertTitle>
                <AlertDescription>
                  <p>{form.generalError}</p>
                  <RequestIdCopyLine requestId={form.errorRequestId} />
                </AlertDescription>
              </Alert>
            )}

            <div className='space-y-1.5'>
              <Label htmlFor={nameInputId}>凭据名称</Label>
              <Input
                id={nameInputId}
                value={form.name}
                maxLength={80}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    name: e.target.value,
                    fieldErrorName: null,
                  }))
                }
                aria-invalid={Boolean(form.fieldErrorName)}
                aria-describedby={form.fieldErrorName ? nameErrId : undefined}
                placeholder='例如：工作区主力网关密钥'
              />
              {form.fieldErrorName && (
                <p
                  id={nameErrId}
                  role='alert'
                  className='text-xs font-medium text-destructive'
                >
                  {form.fieldErrorName}
                </p>
              )}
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
                        desc: '仅自己在本工作空间可见、可用与管理',
                      },
                      {
                        value: 'workspace',
                        title: '空间共享',
                        desc: '同空间成员可在对话与共享智能体中使用',
                      },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.value}
                      className={`flex cursor-pointer flex-col gap-1 rounded-md border p-3 text-sm transition-colors ${
                        form.scope === option.value
                          ? 'border-primary bg-primary/5'
                          : 'border-border'
                      }`}
                    >
                      <div className='flex items-center gap-2 font-medium'>
                        <input
                          type='radio'
                          name='credential-scope'
                          value={option.value}
                          checked={form.scope === option.value}
                          onChange={() =>
                            setForm((prev) => ({
                              ...prev,
                              scope: option.value,
                            }))
                          }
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
                <div className='rounded-md border bg-muted/40 p-3 text-xs text-muted-foreground space-y-1'>
                  <div className='flex items-center gap-2'>
                    <ScopeBadge scope={form.scope} />
                    <span>创建后不可更改作用域</span>
                  </div>
                  <p>
                    为防止空间共享密钥意外回收或个人密钥外泄，如需切换作用域请新建凭据。
                  </p>
                </div>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={keyInputId}>
                Synapse 模型网关 API Key{form.mode === 'edit' ? '（留空则保持原密钥不变）' : ''}
              </Label>
              <div className='relative flex items-center'>
                <Input
                  id={keyInputId}
                  type={form.showKey ? 'text' : 'password'}
                  autoComplete='off'
                  value={form.apiKey}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      apiKey: e.target.value,
                      fieldErrorKey: null,
                    }))
                  }
                  aria-invalid={Boolean(form.fieldErrorKey)}
                  aria-describedby={form.fieldErrorKey ? keyErrId : undefined}
                  placeholder={
                    form.mode === 'create'
                      ? '输入 sk-... Gateway API Key'
                      : '留空保持原加密密钥；输入新密钥将重新通过网关校验'
                  }
                  className='pr-11 font-mono'
                />
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  onClick={() =>
                    setForm((prev) => ({ ...prev, showKey: !prev.showKey }))
                  }
                  aria-label={form.showKey ? '隐藏密钥' : '显示密钥'}
                  className='absolute right-0.5 h-10 w-10'
                >
                  {form.showKey ? (
                    <EyeOff className='size-4' aria-hidden='true' />
                  ) : (
                    <Eye className='size-4' aria-hidden='true' />
                  )}
                </Button>
              </div>
              {form.fieldErrorKey && (
                <div id={keyErrId} role='alert' className='space-y-1'>
                  <p className='text-xs font-medium text-destructive'>
                    {form.fieldErrorKey}
                  </p>
                  <RequestIdCopyLine requestId={form.errorRequestId} />
                </div>
              )}
            </div>

            <DialogFooter className='gap-2 sm:gap-0'>
              <Button
                type='button'
                variant='outline'
                disabled={saveMutation.isPending}
                onClick={() => setDialogOpen(false)}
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
                <span>
                  {saveMutation.isPending
                    ? '正在通过模型网关校验并保存…'
                    : '校验并保存'}
                </span>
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
            <AlertDialogTitle>确认删除模型凭据？</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className='space-y-3 text-sm'>
                {deleteTarget && (
                  <div className='flex flex-wrap items-center gap-2 font-medium text-foreground'>
                    <span>{deleteTarget.name}</span>
                    <span className='font-mono text-xs text-muted-foreground'>
                      {deleteTarget.key_prefix_masked}
                    </span>
                    <ScopeBadge scope={deleteTarget.scope} />
                  </div>
                )}
                {deleteTarget?.scope === 'workspace' ? (
                  <Alert className='border-amber-500/40 bg-amber-500/10'>
                    <AlertTitle>空间共享资产删除提示</AlertTitle>
                    <AlertDescription>
                      此凭据为当前空间共享资产。删除后，空间内所有绑定该凭据的智能体与新对话将无法继续选择或调用模型（已生成的历史消息不受影响）。
                    </AlertDescription>
                  </Alert>
                ) : (
                  <p>
                    删除后，您绑定的个人智能体或新会话需重新选择其他可用凭据。
                  </p>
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
