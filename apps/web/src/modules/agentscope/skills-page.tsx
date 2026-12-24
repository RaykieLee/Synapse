import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  FileText,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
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
import { ResourceMountBadges, ResourceToggle } from './resource-mount-badges'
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

interface SkillFormState {
  mode: 'create' | 'edit'
  target?: ManagedResourcePublic
  name: string
  description: string
  scope: ResourceScope
  instructions: string
  fieldErrorName: string | null
  fieldErrorInstructions: string | null
  generalError: string | null
  errorRequestId?: string | null
}

function emptySkillForm(): SkillFormState {
  return {
    mode: 'create',
    name: '',
    description: '',
    scope: 'personal',
    instructions: '',
    fieldErrorName: null,
    fieldErrorInstructions: null,
    generalError: null,
    errorRequestId: null,
  }
}

export function SkillsPage({ workspaceId }: { workspaceId: string }) {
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
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState<SkillFormState>(emptySkillForm)
  const [viewTarget, setViewTarget] = useState<ManagedResourcePublic | null>(null)
  const [deleteTarget, setDeleteTarget] =
    useState<ManagedResourcePublic | null>(null)
  const [deleteError, setDeleteError] = useState<{
    message: string
    requestId?: string
  } | null>(null)

  const searchInputId = useId()
  const nameInputId = useId()
  const nameErrId = useId()
  const descInputId = useId()
  const instructionsId = useId()
  const instructionsErrId = useId()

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

  const invalidateSkills = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'resources',
        'skill',
      ),
    })
  }

  const saveMutation = useMutation({
    mutationFn: async (current: SkillFormState) => {
      const requestId = createClientRequestId()
      if (current.mode === 'create') {
        return createManagedResource({
          workspaceId,
          kind: 'skill',
          requestId,
          body: {
            name: current.name.trim(),
            description: current.description.trim(),
            scope: current.scope,
            instructions: current.instructions.trim(),
          },
        })
      }
      return updateManagedResource({
        workspaceId,
        kind: 'skill',
        resourceId: current.target!.id,
        requestId,
        body: {
          name: current.name.trim(),
          description: current.description.trim(),
          instructions: current.instructions.trim(),
        },
      })
    },
    onSuccess: async () => {
      toast.success(form.mode === 'create' ? '技能已创建' : '技能已更新')
      setDialogOpen(false)
      setForm(emptySkillForm())
      await invalidateSkills()
    },
    onError: async (err) => {
      const rid = extractErrorRequestId(err)
      const msg = formatApiErrorMessage(err, '保存技能失败')
      if (err instanceof ApiError && err.status === 404) {
        setDialogOpen(false)
        toast.error('该技能不存在或无权访问')
        await invalidateSkills()
        return
      }
      if (err instanceof ApiError && err.status === 409) {
        setForm((prev) => ({
          ...prev,
          fieldErrorName: msg,
          generalError: msg,
          errorRequestId: rid,
        }))
        return
      }
      setForm((prev) => ({
        ...prev,
        generalError: msg,
        errorRequestId: rid,
      }))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (target: ManagedResourcePublic) =>
      deleteManagedResource({
        workspaceId,
        kind: 'skill',
        resourceId: target.id,
        requestId: createClientRequestId(),
      }),
    onSuccess: async () => {
      toast.success('已删除技能')
      setDeleteTarget(null)
      setDeleteError(null)
      await invalidateSkills()
    },
    onError: async (err) => {
      const rid = extractErrorRequestId(err)
      if (err instanceof ApiError && err.status === 404) {
        setDeleteTarget(null)
        toast.error('该技能已被删除或无权访问')
        await invalidateSkills()
        return
      }
      setDeleteError({
        message: formatApiErrorMessage(err, '删除技能失败'),
        requestId: rid,
      })
    },
  })

  if (!perms.canRead) {
    return (
      <div className='mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6'>
        <MissingReadPermissionCard workspaceId={workspaceId} />
      </div>
    )
  }

  const allItems = skillsQuery.data?.items ?? []
  const filtered = allItems.filter((item) => {
    if (scopeFilter !== 'all' && item.scope !== scopeFilter) return false
    const needle = searchTerm.trim().toLowerCase()
    if (!needle) return true
    return (
      item.name.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      (item.instructions ?? '').toLowerCase().includes(needle)
    )
  })

  const openCreate = () => {
    setForm(emptySkillForm())
    setDialogOpen(true)
  }

  const openEdit = (item: ManagedResourcePublic) => {
    setForm({
      mode: 'edit',
      target: item,
      name: item.name,
      description: item.description,
      scope: item.scope,
      instructions: item.instructions ?? '',
      fieldErrorName: null,
      fieldErrorInstructions: null,
      generalError: null,
      errorRequestId: null,
    })
    setDialogOpen(true)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (saveMutation.isPending) return
    if (!form.name.trim()) {
      setForm((prev) => ({
        ...prev,
        fieldErrorName: '请输入 1–120 个字符的技能名称',
      }))
      return
    }
    if (!form.instructions.trim()) {
      setForm((prev) => ({
        ...prev,
        fieldErrorInstructions: '请输入技能指令或提示词模板内容',
      }))
      return
    }
    saveMutation.mutate(form)
  }

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <h1 className='text-2xl font-semibold tracking-tight'>技能管理</h1>
          <p className='max-w-3xl text-sm text-muted-foreground'>
            沉淀工作空间共享或个人私有的可复用技能指令，规范智能体输出风格与任务步骤。
          </p>
        </div>

        <div className='flex flex-wrap items-center gap-2 shrink-0'>
          <nav
            aria-label='资源注册表'
            className='bg-muted/60 inline-flex items-center gap-1 rounded-lg p-1'
          >
            <Button variant='ghost' size='sm' asChild className='min-h-8 text-muted-foreground'>
              <Link to='/w/$workspaceId/mcp' params={{ workspaceId }}>
                MCP 服务器
              </Link>
            </Button>
            <Button
              variant='secondary'
              size='sm'
              aria-current='page'
              className='bg-background min-h-8 shadow-xs hover:bg-background'
            >
              Skill 技能
            </Button>
            <Button variant='ghost' size='sm' asChild className='min-h-8 text-muted-foreground'>
              <Link
                to='/w/$workspaceId/mcp'
                params={{ workspaceId }}
                search={{ tab: 'marketplace' }}
              >
                Hub 市场
              </Link>
            </Button>
          </nav>

          {perms.canConfigure && (
            <Button
              type='button'
              onClick={openCreate}
              className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
            >
              <Plus className='size-4' aria-hidden='true' />
              <span>新建技能</span>
            </Button>
          )}
        </div>
      </div>

      <WorkspaceReadOnlyBanner reason={perms.configReadOnlyReason} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='bg-muted/60 inline-flex w-fit flex-wrap gap-1 rounded-lg p-1'>
          {(
            [
              { value: 'all', label: `全部 (${allItems.length})` },
              {
                value: 'workspace',
                label: `空间共享 (${allItems.filter((i) => i.scope === 'workspace').length})`,
              },
              {
                value: 'personal',
                label: `个人私有 (${allItems.filter((i) => i.scope === 'personal').length})`,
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
          <Label htmlFor={searchInputId} className='sr-only'>
            搜索技能
          </Label>
          <Search
            className='pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
            aria-hidden='true'
          />
          <Input
            id={searchInputId}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder='搜索技能名称或指令…'
            className='min-h-11 pl-9 sm:min-h-9'
          />
        </div>
      </div>

      {skillsQuery.isLoading ? (
        <div className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
          {[0, 1, 2].map((idx) => (
            <Card key={idx}>
              <CardContent className='space-y-3 p-4'>
                <Skeleton className='h-5 w-40' />
                <Skeleton className='h-20 w-full' />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : skillsQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载技能失败</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>{formatApiErrorMessage(skillsQuery.error, '无法获取技能列表')}</p>
            <RequestIdCopyLine requestId={extractErrorRequestId(skillsQuery.error)} />
            <Button
              type='button'
              size='sm'
              variant='outline'
              onClick={() => void skillsQuery.refetch()}
              className='min-h-11 gap-1.5 sm:min-h-8'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : allItems.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className='flex items-center gap-2 text-base'>
              <Sparkles className='size-4' aria-hidden='true' />
              <span>尚未创建技能</span>
            </CardTitle>
            <CardDescription>
              创建团队共享规范或个人私有提示词模板，减少重复编排成本。
            </CardDescription>
          </CardHeader>
          {perms.canConfigure && (
            <CardContent>
              <Button type='button' onClick={openCreate} className='min-h-11 gap-1.5 sm:min-h-9'>
                <Plus className='size-4' aria-hidden='true' />
                <span>新建第一个技能</span>
              </Button>
            </CardContent>
          )}
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-start gap-3 py-6 text-sm text-muted-foreground'>
            <p>当前筛选条件下没有匹配的技能。</p>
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
        <div className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
          {filtered.map((item) => (
            <Card
              key={item.id}
              className='group/row flex h-full flex-col justify-between'
            >
              <CardHeader className='space-y-2 pb-3'>
                <div className='flex items-start justify-between gap-2'>
                  <div className='flex min-w-0 items-center gap-2.5'>
                    <div className='bg-pink-500/10 text-pink-600 dark:text-pink-400 flex size-8 shrink-0 items-center justify-center rounded-lg'>
                      <Sparkles className='size-4' aria-hidden='true' />
                    </div>
                    <CardTitle className='truncate text-base'>
                      {item.name}
                    </CardTitle>
                  </div>
                  <ScopeBadge scope={item.scope} />
                </div>
                <CardDescription className='text-xs'>
                  {item.scope === 'workspace'
                    ? `创建者：${item.owner_display_name || '空间成员'}${item.owner_user_id === user?.id ? '（由我创建）' : ''}`
                    : '仅自己可见'}{' '}
                  · {new Date(item.updated_at).toLocaleString()}
                </CardDescription>
              </CardHeader>
              <CardContent className='flex flex-1 flex-col justify-between gap-3 pt-0'>
                <div className='space-y-2.5'>
                  <ResourceMountBadges item={item} />
                  {item.description && (
                    <p className='text-xs text-muted-foreground line-clamp-2'>
                      {item.description}
                    </p>
                  )}
                  {item.instructions && (
                    <pre className='max-h-24 overflow-hidden rounded-md border border-border/60 bg-muted/50 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-foreground/85'>
                      {item.instructions}
                    </pre>
                  )}
                </div>
                <div className='flex items-center justify-end border-t border-border/60 pt-3'>
                  <ListRowActions>
                    <ListIconAction
                      label='详情'
                      onClick={() => setViewTarget(item)}
                    >
                      <FileText className='size-4' aria-hidden='true' />
                    </ListIconAction>
                    {(item.can_edit || item.can_delete) && (
                      <ListRowActionMenu label='技能操作'>
                        {item.can_edit && <ResourceToggle item={item} />}
                        {item.can_edit && (
                          <DropdownMenuItem
                            onClick={() => openEdit(item)}
                          >
                            <Pencil className='size-4' aria-hidden='true' />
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
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create / Edit Skill Dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (saveMutation.isPending) return
          setDialogOpen(next)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
          <form onSubmit={handleSubmit} className='space-y-4'>
            <DialogHeader>
              <DialogTitle>
                {form.mode === 'create' ? '新建技能' : '编辑技能'}
              </DialogTitle>
              <DialogDescription>
                配置技能指令正文与作用域。若保存失败，已输入草稿将完整保留。
              </DialogDescription>
            </DialogHeader>

            {form.generalError && (
              <Alert variant='destructive' role='alert'>
                <AlertDescription>
                  <p>{form.generalError}</p>
                  <RequestIdCopyLine requestId={form.errorRequestId} />
                </AlertDescription>
              </Alert>
            )}

            <div className='space-y-1.5'>
              <Label htmlFor={nameInputId}>技能名称</Label>
              <Input
                id={nameInputId}
                value={form.name}
                maxLength={120}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    name: e.target.value,
                    fieldErrorName: null,
                  }))
                }
                aria-invalid={Boolean(form.fieldErrorName)}
                aria-describedby={form.fieldErrorName ? nameErrId : undefined}
                placeholder='例如：SQL Review Checklist'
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
                        desc: '仅自己在本空间可见、可用与管理',
                      },
                      {
                        value: 'workspace',
                        title: '空间共享',
                        desc: '同空间成员可见可用，仅管理员可删改',
                      },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer flex-col gap-1 rounded-md border p-3 text-sm ${
                        form.scope === opt.value
                          ? 'border-primary bg-primary/5'
                          : 'border-border'
                      }`}
                    >
                      <div className='flex items-center gap-2 font-medium'>
                        <input
                          type='radio'
                          name='skill-scope'
                          value={opt.value}
                          checked={form.scope === opt.value}
                          onChange={() =>
                            setForm((prev) => ({ ...prev, scope: opt.value }))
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
                  <ScopeBadge scope={form.scope} />
                  <p>为防止个人私有配置外泄或意外收回共享资源，作用域创建后不可修改。</p>
                </div>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={descInputId}>简介说明（选填）</Label>
              <Input
                id={descInputId}
                value={form.description}
                maxLength={1000}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder='简要描述适用场景'
              />
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={instructionsId}>技能指令正文</Label>
              <Textarea
                id={instructionsId}
                rows={6}
                value={form.instructions}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    instructions: e.target.value,
                    fieldErrorInstructions: null,
                  }))
                }
                aria-invalid={Boolean(form.fieldErrorInstructions)}
                aria-describedby={
                  form.fieldErrorInstructions ? instructionsErrId : undefined
                }
                placeholder='输入执行步骤、约束与输出格式要求…'
                className='font-mono text-xs'
              />
              {form.fieldErrorInstructions && (
                <p
                  id={instructionsErrId}
                  role='alert'
                  className='text-xs font-medium text-destructive'
                >
                  {form.fieldErrorInstructions}
                </p>
              )}
            </div>

            <DialogFooter className='gap-2'>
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
                  <Loader2 className='size-4 animate-spin' aria-hidden='true' />
                )}
                <span>保存技能</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Read-only Detail Dialog */}
      <Dialog
        open={Boolean(viewTarget)}
        onOpenChange={(open) => {
          if (!open) setViewTarget(null)
        }}
      >
        <DialogContent className='max-w-[calc(100vw-1rem)] max-h-[90dvh] overflow-y-auto sm:max-w-lg'>
          <DialogHeader>
            <DialogTitle>{viewTarget?.name}</DialogTitle>
            <DialogDescription>技能指令只读详情</DialogDescription>
          </DialogHeader>
          {viewTarget && (
            <div className='space-y-3 text-xs'>
              <ScopeBadge scope={viewTarget.scope} />
              {viewTarget.description && (
                <p className='text-sm text-muted-foreground'>
                  {viewTarget.description}
                </p>
              )}
              <pre className='max-h-72 overflow-auto rounded bg-muted p-3 font-mono whitespace-pre-wrap break-all'>
                {viewTarget.instructions}
              </pre>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete AlertDialog */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除技能？</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.scope === 'workspace'
                ? `「${deleteTarget.name}」为空间共享技能，删除后将影响同空间所有成员及已引用智能体，且不可恢复。`
                : `删除个人技能「${deleteTarget?.name ?? ''}」后不可恢复。`}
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
                if (deleteTarget) deleteMutation.mutate(deleteTarget)
              }}
            >
              {deleteMutation.isPending ? '正在删除…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
