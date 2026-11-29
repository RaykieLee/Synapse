import * as React from 'react'
import { LocalizedNativeSelect } from '@/components/localized-native-select'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  Bot,
  CalendarClock,
  Database,
  Radio,
  Settings,
  Sparkles,
  Users,
  Wrench,
} from 'lucide-react'
import {
  listWorkspaceMembers,
  putWorkspaceMember,
  removeWorkspaceMember,
  transferWorkspaceOwnership,
  updateWorkspace,
  type WorkspaceMember,
} from '@/api/workspaces'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getPermissionCapabilities } from '@/lib/permissions'
import { queryKeys, workspaceQueryScope } from '@/lib/query-keys'
import { useWorkspace } from './context'
import {
  roleLabel,
  statusLabel,
  type WorkspaceRole,
  type WorkspaceStatus,
} from './types'
import { LocalizedText } from '@/components/localized-text'
import { FormDialog } from '@/components/form-dialog'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DataTableSkeletonRows,
  SortableTableHead,
  sortRows,
  type TableSortState,
} from '@/components/data-table'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

const panel = 'rounded-xl border bg-card p-5'

export function WorkspaceHome() {
  const { workspace } = useWorkspace()
  const manager = getPermissionCapabilities({
    workspaceRole: workspace.workspace_role,
  }).workspace.manageWorkspaceSettings
  const workspaceId = workspace.workspace_id

  const quickCards = [
    {
      title: 'AI 对话',
      description: '与当前空间的智能体发起实时对话，个人会话默认私有隔离。',
      icon: Bot,
      primaryLabel: '进入 AI 对话',
      primaryTo: '/w/$workspaceId/chat' as const,
      secondaryLinks: [
        { label: '会话历史', to: '/w/$workspaceId/sessions' as const },
      ],
    },
    {
      title: '智能体与团队',
      description: '配置专属智能体角色，或编排多个子智能体协作执行复杂任务。',
      icon: Sparkles,
      primaryLabel: '管理智能体',
      primaryTo: '/w/$workspaceId/agents' as const,
      secondaryLinks: [
        { label: '子智能体团队', to: '/w/$workspaceId/teams' as const },
        { label: 'SOP 流程', to: '/w/$workspaceId/sop' as const },
      ],
    },
    {
      title: '知识库与附件',
      description: '维护空间共享知识库与文件附件，为智能体检索与问答提供上下文。',
      icon: Database,
      primaryLabel: '打开知识库',
      primaryTo: '/w/$workspaceId/knowledge' as const,
      secondaryLinks: [
        { label: '附件文件', to: '/w/$workspaceId/attachments' as const },
      ],
    },
    {
      title: '模型与工具接入',
      description: '管理模型提供商、运行时凭据以及 Skills 与 MCP 外部工具扩展。',
      icon: Wrench,
      primaryLabel: '模型配置',
      primaryTo: '/w/$workspaceId/models' as const,
      secondaryLinks: [
        { label: '运行时凭据', to: '/w/$workspaceId/credential' as const },
        { label: 'Skills', to: '/w/$workspaceId/skills' as const },
        { label: 'MCP 工具', to: '/w/$workspaceId/mcp' as const },
      ],
    },
  ]

  return (
    <main className='mx-auto max-w-5xl space-y-6 p-6'>
      <header className='flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-start sm:justify-between'>
        <div className='min-w-0 space-y-1.5'>
          <div className='flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
            <span className='font-mono'>{workspace.slug}</span>
            <Badge
              variant={workspace.status === 'active' ? 'secondary' : 'outline'}
            >
              <LocalizedText text={statusLabel[workspace.status]} />
            </Badge>
            <Badge variant='outline'>
              <LocalizedText text={roleLabel[workspace.workspace_role]} />
            </Badge>
          </div>
          <h1 className='truncate text-2xl font-semibold tracking-tight'>
            {workspace.name}
          </h1>
          <p className='text-sm text-muted-foreground'>
            <LocalizedText text='智能体、知识库与附件按当前 Workspace 隔离；个人会话与凭据默认仅本人可见。' />
          </p>
        </div>
        <div className='flex shrink-0 flex-wrap items-center gap-2'>
          <Button asChild>
            <Link to='/w/$workspaceId/chat' params={{ workspaceId }}>
              <Bot className='size-4' aria-hidden='true' />
              <LocalizedText text='AI 对话' />
            </Link>
          </Button>
          {manager ? (
            <Button asChild variant='outline'>
              <Link to='/w/$workspaceId/settings' params={{ workspaceId }}>
                <Settings className='size-4' aria-hidden='true' />
                <LocalizedText text='空间设置' />
              </Link>
            </Button>
          ) : null}
        </div>
      </header>

      {workspace.status === 'archived' && (
        <section className={`${panel} border-amber-500/40 bg-amber-500/5`}>
          <h2 className='font-semibold'>
            <LocalizedText text='此空间已归档' />
          </h2>
          <p className='mt-1 text-sm text-muted-foreground'>
            <LocalizedText text='空间成员和资源关系已保留。所有者或管理员可以在设置中恢复。' />
          </p>
          {manager && (
            <Link
              className='mt-3 inline-block text-sm font-medium underline underline-offset-4'
              to='/w/$workspaceId/settings'
              params={{ workspaceId }}
            >
              <LocalizedText text='打开空间设置' />
            </Link>
          )}
        </section>
      )}

      <section aria-label='核心能力' className='grid gap-4 sm:grid-cols-2'>
        {quickCards.map((card) => {
          const Icon = card.icon
          return (
            <article
              key={card.title}
              className={`${panel} flex flex-col justify-between gap-4`}
            >
              <div className='space-y-2'>
                <div className='flex items-center gap-2.5'>
                  <div className='flex size-9 items-center justify-center rounded-lg bg-muted text-foreground'>
                    <Icon className='size-4' aria-hidden='true' />
                  </div>
                  <h2 className='font-semibold'>
                    <LocalizedText text={card.title} />
                  </h2>
                </div>
                <p className='text-sm leading-relaxed text-muted-foreground'>
                  <LocalizedText text={card.description} />
                </p>
              </div>
              <div className='flex flex-wrap items-center justify-between gap-2 border-t pt-3'>
                <div className='flex flex-wrap gap-3 text-xs text-muted-foreground'>
                  {card.secondaryLinks.map((link) => (
                    <Link
                      key={link.to}
                      to={link.to}
                      params={{ workspaceId }}
                      className='transition-colors hover:text-foreground hover:underline underline-offset-4'
                    >
                      <LocalizedText text={link.label} />
                    </Link>
                  ))}
                </div>
                <Link
                  to={card.primaryTo}
                  params={{ workspaceId }}
                  className='inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline underline-offset-4'
                >
                  <LocalizedText text={card.primaryLabel} />
                  <ArrowRight className='size-3.5' aria-hidden='true' />
                </Link>
              </div>
            </article>
          )
        })}
      </section>

      <section
        className={`${panel} flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between`}
      >
        <div className='space-y-1'>
          <h2 className='font-semibold'>
            <LocalizedText text='协作与自动化' />
          </h2>
          <p className='text-sm text-muted-foreground'>
            <LocalizedText text='空间成员资格独立于租户成员；可在此管理空间成员、定时调度与外部渠道。' />
          </p>
        </div>
        <div className='flex shrink-0 flex-wrap gap-2'>
          <Button asChild variant='outline' size='sm'>
            <Link to='/w/$workspaceId/members' params={{ workspaceId }}>
              <Users className='size-4' aria-hidden='true' />
              <LocalizedText text='空间成员' />
            </Link>
          </Button>
          <Button asChild variant='outline' size='sm'>
            <Link to='/w/$workspaceId/schedule' params={{ workspaceId }}>
              <CalendarClock className='size-4' aria-hidden='true' />
              <LocalizedText text='定时调度' />
            </Link>
          </Button>
          <Button asChild variant='outline' size='sm'>
            <Link to='/w/$workspaceId/channel' params={{ workspaceId }}>
              <Radio className='size-4' aria-hidden='true' />
              <LocalizedText text='外部渠道' />
            </Link>
          </Button>
        </div>
      </section>
    </main>
  )
}

export function WorkspaceSettings() {
  const { workspace, actorId } = useWorkspace()
  const client = useQueryClient()
  const scope = workspaceQueryScope(actorId, workspace)
  const canManage = getPermissionCapabilities({
    workspaceRole: workspace.workspace_role,
  }).workspace.manageWorkspaceSettings
  const [name, setName] = React.useState(workspace.name)
  const [icon, setIcon] = React.useState(workspace.icon ?? '')
  const [basicOpen, setBasicOpen] = React.useState(false)
  const [archiveOpen, setArchiveOpen] = React.useState(false)
  const [error, setError] = React.useState('')
  const refresh = async () => {
    await client.invalidateQueries({
      queryKey: queryKeys.workspace.resource(scope, 'detail'),
    })
    await client.invalidateQueries({
      queryKey: queryKeys.workspace.resource(
        queryKeys.actorScope(actorId),
        'directory'
      ),
    })
  }
  const update = useMutation({
    mutationFn: (body: Parameters<typeof updateWorkspace>[1]) =>
      updateWorkspace(workspace.workspace_id, body),
    onSuccess: async () => {
      setError('')
      setBasicOpen(false)
      await refresh()
    },
    onError: (cause) =>
      setError(cause instanceof Error ? cause.message : '更新失败'),
  })
  const setStatus = useMutation({
    mutationFn: (status: WorkspaceStatus) =>
      updateWorkspace(workspace.workspace_id, { status }),
    onSuccess: async () => {
      setError('')
      await refresh()
    },
    onError: (cause) =>
      setError(cause instanceof Error ? cause.message : '状态更新失败'),
  })
  if (!canManage) return <NoPermission />
  return (
    <main className='space-y-6 p-6'>
      <header>
        <p className='mt-3 text-sm text-muted-foreground'><LocalizedText text={"Workspace 设置"} /></p>
        <h1 className='text-2xl font-semibold'>{workspace.name}</h1>
      </header>
      <section className={`${panel} max-w-2xl space-y-4`}>
        <h2 className='font-semibold'><LocalizedText text={"基本信息"} /></h2>
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <div>
            <p className='font-medium'>{workspace.name}</p>
            <p className='text-sm text-muted-foreground'>
              {workspace.icon || <LocalizedText text={'未设置图标标识'} />}
            </p>
          </div>
          <Button variant='outline' onClick={() => { setError(''); setName(workspace.name); setIcon(workspace.icon ?? ''); setBasicOpen(true) }}>
            <LocalizedText text='编辑基本信息' />
          </Button>
        </div>
        <div className='grid gap-2 text-sm sm:grid-cols-2'>
          <div>
            <span className='text-muted-foreground'><LocalizedText text={"空间标识："} /></span>
            {workspace.slug}
          </div>
          <div>
            <span className='text-muted-foreground'><LocalizedText text={"租户 ID："} /></span>
            {workspace.tenant_id}
          </div>
          <div>
            <span className='text-muted-foreground'><LocalizedText text={"空间 ID："} /></span>
            {workspace.workspace_id}
          </div>
          <div>
            <span className='text-muted-foreground'><LocalizedText text={"状态："} /></span>
            {statusLabel[workspace.status]}
          </div>
        </div>
        <FormDialog
          open={basicOpen}
          onOpenChange={setBasicOpen}
          title={<LocalizedText text='编辑 Workspace 基本信息' />}
          formAriaLabel='编辑 Workspace 基本信息'
          description={<LocalizedText text='修改名称和图标标识，保存后会刷新当前 Workspace 导航。' />}
          error={error}
          submitLabel={<LocalizedText text='保存设置' />}
          pending={update.isPending}
          disabled={!name.trim()}
          onSubmit={() => update.mutate({ name: name.trim(), icon: icon.trim() || null })}
          onCancel={() => setBasicOpen(false)}
        >
          <div className='space-y-3'>
            <div className='space-y-2'>
              <Label htmlFor='workspace-name-edit'><LocalizedText text={"名称"} /></Label>
              <Input id='workspace-name-edit' autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
            </div>
            <div className='space-y-2'>
              <Label htmlFor='workspace-icon-edit'><LocalizedText text={"图标标识（可选）"} /></Label>
              <Input id='workspace-icon-edit' value={icon} onChange={(event) => setIcon(event.target.value)} maxLength={64} />
            </div>
          </div>
        </FormDialog>
      </section>
      <section className={`${panel} max-w-2xl`}>
        <h2 className='font-semibold'><LocalizedText text={"归档空间"} /></h2>
        <p className='mt-1 text-sm text-muted-foreground'>
          <LocalizedText text={"\n          归档后空间不会出现在普通空间列表中，成员关系和资源保留。所有者或管理员可以从切换器的管理列表恢复。\n        "} /></p>
        <Button
          className='mt-4'
          variant={workspace.status === 'active' ? "destructive" : "default"}
          disabled={setStatus.isPending}
          onClick={() => workspace.status === 'active' ? setArchiveOpen(true) : setStatus.mutate('active')}
        >
          {workspace.status === 'active' ? <LocalizedText text={"归档空间"} /> : <LocalizedText text={"恢复空间"} />}
        </Button>
      </section>
      {error && (
        <p role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      )}
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={(open) => { if (!open && !setStatus.isPending) setArchiveOpen(false) }}
        title='归档 Workspace'
        desc='归档后空间不会出现在普通空间列表中，成员关系和资源会保留。'
        confirmText='确认归档'
        destructive
        isLoading={setStatus.isPending}
        handleConfirm={() => setStatus.mutate('archived', { onSuccess: () => setArchiveOpen(false) })}
      >
        <p className='text-sm font-medium'>{workspace.name}</p>
      </ConfirmDialog>
    </main>
  )
}

export function WorkspaceMembers() {
  const { workspace, actorId } = useWorkspace()
  const client = useQueryClient()
  const scope = workspaceQueryScope(actorId, workspace)
  const [page, setPage] = React.useState(1)
  const [sorting, setSorting] = React.useState<TableSortState>(null)
  const [targetId, setTargetId] = React.useState('')
  const [targetRole, setTargetRole] = React.useState<WorkspaceRole>('member')
  const [newOwnerId, setNewOwnerId] = React.useState('')
  const [addOpen, setAddOpen] = React.useState(false)
  const [roleTarget, setRoleTarget] = React.useState<{ member: WorkspaceMember; role: WorkspaceRole } | null>(null)
  const [actionTarget, setActionTarget] = React.useState<{ kind: 'remove' | 'rejoin'; member: WorkspaceMember } | null>(null)
  const [transferTarget, setTransferTarget] = React.useState<WorkspaceMember | null>(null)
  const [transferOpen, setTransferOpen] = React.useState(false)
  const [error, setError] = React.useState('')
  const workspacePermissions = getPermissionCapabilities({
    workspaceRole: workspace.workspace_role,
  }).workspace
  const canManage = workspacePermissions.manageWorkspaceMembers
  const canEdit = canManage && workspace.status === 'active'
  const isOwner = workspacePermissions.transferWorkspaceOwnership
  const membersKey = queryKeys.workspace.query(scope, 'members', {
    page,
    pageSize: 20,
    workspaceId: workspace.workspace_id,
  })
  const members = useQuery({
    queryKey: membersKey,
    queryFn: () =>
      listWorkspaceMembers(workspace.workspace_id, { page, pageSize: 20 }),
    enabled: workspace.status === 'active' || canManage,
  })
  const sortedMembers = sortRows(
    members.data?.items ?? [],
    sorting,
    (member, key) => {
      switch (key) {
        case 'member':
          return member.nick_name || member.user_name
        case 'user_id':
          return member.user_id
        case 'role':
          return member.workspace_role
        case 'status':
          return member.status
        default:
          return ''
      }
    }
  )
  const refresh = async () => {
    await client.invalidateQueries({
      queryKey: queryKeys.workspace.resource(scope, 'members'),
    })
    await client.invalidateQueries({
      queryKey: queryKeys.workspace.resource(
        queryKeys.actorScope(actorId),
        'directory'
      ),
    })
    await client.invalidateQueries({
      queryKey: queryKeys.workspace.query(scope, 'detail'),
    })
  }
  const changeRole = useMutation({
    mutationFn: ({
      userId,
      workspace_role,
    }: {
      userId: string
      workspace_role: WorkspaceRole
    }) =>
      putWorkspaceMember(workspace.workspace_id, userId, { workspace_role }),
    onSuccess: async () => {
      setError('')
      setTargetId('')
      setRoleTarget(null)
      setAddOpen(false)
      setTransferOpen(false)
      setTransferTarget(null)
      await refresh()
    },
    onError: (cause) =>
      setError(cause instanceof Error ? cause.message : '成员更新失败'),
  })
  const remove = useMutation({
    mutationFn: (userId: string) =>
      removeWorkspaceMember(workspace.workspace_id, userId),
    onSuccess: refresh,
    onError: (cause) =>
      setError(cause instanceof Error ? cause.message : '成员移除失败'),
  })
  const transfer = useMutation({
    mutationFn: (userId: string) =>
      transferWorkspaceOwnership(workspace.workspace_id, userId),
    onSuccess: async () => {
      setError('')
      setNewOwnerId('')
      setTransferOpen(false)
      setTransferTarget(null)
      await refresh()
    },
    onError: (cause) =>
      setError(cause instanceof Error ? cause.message : '所有权转移失败'),
  })
  if (workspace.status === 'archived' && !canManage) return <NoPermission />
  return (
    <main className='space-y-6 p-6'>
      <header>
        <p className='mt-3 text-sm text-muted-foreground'>
          <LocalizedText text={"\n          Workspace · "} />{workspace.name}
        </p>
        <h1 className='text-2xl font-semibold'><LocalizedText text={"空间成员"} /></h1>
        <p className='mt-1 text-sm text-muted-foreground'>
          <LocalizedText text={"\n          成员必须是所属租户的 active 成员。租户成员不会自动加入所有空间。\n        "} /></p>
      </header>
      {canEdit && (
        <section className={`${panel} space-y-3`}>
          <h2 className='font-semibold'><LocalizedText text={"添加或恢复成员"} /></h2>
          <p className='text-sm text-muted-foreground'><LocalizedText text={"输入现有全局账号 ID；API 会校验其当前租户成员资格。"} /></p>
          <Button onClick={() => { setError(''); setTargetId(''); setTargetRole('member'); setAddOpen(true) }}><LocalizedText text='加入空间' /></Button>
          <FormDialog
            open={addOpen}
            onOpenChange={setAddOpen}
            title={<LocalizedText text='添加或恢复成员' />}
            formAriaLabel='添加或恢复成员'
            description={<LocalizedText text='输入现有全局账号 ID，并为其选择 Workspace 角色。' />}
            error={error}
            submitLabel={<LocalizedText text='加入空间' />}
            pending={changeRole.isPending}
            disabled={!/^\d+$/.test(targetId)}
            onSubmit={() => changeRole.mutate({ userId: targetId, workspace_role: targetRole })}
            onCancel={() => setAddOpen(false)}
          >
            <div className='space-y-3'>
              <div className='space-y-2'>
                <Label htmlFor='workspace-member-id'><LocalizedText text='用户 ID' /></Label>
                <Input id='workspace-member-id' autoFocus inputMode='numeric' pattern='[0-9]+' value={targetId} onChange={(event) => setTargetId(event.target.value)} />
              </div>
              <div className='space-y-2'>
                <Label htmlFor='workspace-member-role'><LocalizedText text='角色' /></Label>
                <LocalizedNativeSelect id='workspace-member-role' className='h-10 w-full rounded-md border bg-background px-3 text-sm' value={targetRole} onChange={(event) => setTargetRole(event.target.value as WorkspaceRole)}>
                  <option value='member'><LocalizedText text='成员' /></option>
                  <option value='viewer'><LocalizedText text='只读成员' /></option>
                  <option value='admin'><LocalizedText text='管理员' /></option>
                  {isOwner && <option value='owner'><LocalizedText text='所有者' /></option>}
                </LocalizedNativeSelect>
              </div>
            </div>
          </FormDialog>
        </section>
      )}
      <section className={panel}>
        <h2 className='font-semibold'><LocalizedText text={"成员列表"} /></h2>
        <div className='mt-3 overflow-hidden rounded-md border'>
          <div className='overflow-x-auto'>
            <Table className='min-w-[42rem]'>
              <TableHeader>
                <TableRow className='bg-muted/35 hover:bg-muted/35'>
                  <SortableTableHead label={<LocalizedText text='成员' />} sortKey='member' sorting={sorting} onSortingChange={setSorting} />
                  <SortableTableHead label={<LocalizedText text='用户 ID' />} sortKey='user_id' sorting={sorting} onSortingChange={setSorting} />
                  <SortableTableHead label={<LocalizedText text='角色' />} sortKey='role' sorting={sorting} onSortingChange={setSorting} />
                  <SortableTableHead label={<LocalizedText text='状态' />} sortKey='status' sorting={sorting} onSortingChange={setSorting} />
                  {canManage && <TableHead><LocalizedText text='操作' /></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.isLoading ? (
                  <DataTableSkeletonRows columnCount={canManage ? 5 : 4} />
                ) : members.isError ? (
                  <TableRow>
                    <TableCell colSpan={canManage ? 5 : 4} className='py-5 text-center text-sm text-destructive'>
                      <span role='alert'>{members.error.message}</span>
                    </TableCell>
                  </TableRow>
                ) : sortedMembers.length ? (
                  sortedMembers.map((member) => {
                    const isTargetOwner = member.workspace_role === 'owner'
                    const protectedOwner = isTargetOwner && !isOwner
                    return (
                      <TableRow key={member.user_id}>
                        <TableCell>
                          {member.nick_name || member.user_name}
                          {member.email && (
                            <span className='block text-muted-foreground'>
                              {member.email}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>{member.user_id}</TableCell>
                        <TableCell>
                          {canEdit && !protectedOwner && member.status === 'active' ? (
                            <Button
                              variant='ghost'
                              size='sm'
                              onClick={() => setRoleTarget({ member, role: member.workspace_role })}
                            >
                              {roleLabel[member.workspace_role]}
                            </Button>
                          ) : (
                            roleLabel[member.workspace_role]
                          )}
                        </TableCell>
                        <TableCell>
                          {member.status === 'active' ? <LocalizedText text='有效' /> : member.status === 'removed' ? <LocalizedText text='已移除' /> : member.status}
                        </TableCell>
                        {canManage && (
                          <TableCell>
                            <div className='flex flex-wrap gap-x-3 gap-y-1'>
                              {workspace.status === 'archived' ? (
                                <LocalizedText text='归档空间只读' />
                              ) : protectedOwner ? (
                                <LocalizedText text='管理员不能操作所有者' />
                              ) : member.status === 'active' ? (
                                <button
                                  className='underline'
                                  onClick={() => { setError(''); setActionTarget({ kind: 'remove', member }) }}
                                >
                                  <LocalizedText text='移除' />
                                </button>
                              ) : (
                                workspace.status === 'active' && (
                                  <button
                                    className='underline'
                                    onClick={() => { setError(''); setActionTarget({ kind: 'rejoin', member }) }}
                                  >
                                    <LocalizedText text='重新加入' />
                                  </button>
                                )
                              )}
                              {isOwner && member.status === 'active' && !isTargetOwner && workspace.status === 'active' && (
                                <button
                                  className='underline'
                                  onClick={() => { setError(''); setTransferTarget(member); setNewOwnerId(member.user_id); setTransferOpen(true) }}
                                >
                                  <LocalizedText text='转移所有权' />
                                </button>
                              )}
                            </div>
                          </TableCell>
                        )}
                      </TableRow>
                    )
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={canManage ? 5 : 4} className='h-24 text-center text-sm text-muted-foreground'>
                      <LocalizedText text='暂无成员' />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          {members.data && (
            <div className='flex items-center justify-between border-t px-3 py-2 text-sm'>
              <span><LocalizedText text='共 ' />{members.data.total}<LocalizedText text=' 人' /></span>
              <div className='flex gap-2'>
                <Button size='sm' variant='outline' disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
                  <LocalizedText text='上一页' />
                </Button>
                <Button size='sm' variant='outline' disabled={page * 20 >= members.data.total} onClick={() => setPage((value) => value + 1)}>
                  <LocalizedText text='下一页' />
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>
      {isOwner && workspace.status === 'active' && (
        <section className={`${panel} max-w-xl space-y-3`}>
          <h2 className='font-semibold'><LocalizedText text={"转移空间所有权"} /></h2>
          <p className='text-sm text-muted-foreground'>
            <LocalizedText text={"\n            新所有者必须已经是该空间的 active 成员。转移完成后你会成为管理员。\n          "} /></p>
          <Button variant='outline' onClick={() => { setError(''); setTransferTarget(null); setNewOwnerId(''); setTransferOpen(true) }}>
            <LocalizedText text='选择新所有者' />
          </Button>
          <FormDialog
            open={transferOpen}
            onOpenChange={setTransferOpen}
            title={<LocalizedText text='转移空间所有权' />}
            formAriaLabel='转移空间所有权'
            description={<LocalizedText text='新所有者必须已经是该 Workspace 的 active 成员；转移后你会成为管理员。' />}
            error={error}
            submitLabel={<LocalizedText text='确认转移' />}
            pending={transfer.isPending}
            disabled={!/^\d+$/.test(newOwnerId) || newOwnerId === String(actorId)}
            onSubmit={() => transfer.mutate(newOwnerId)}
            onCancel={() => setTransferOpen(false)}
          >
            <div className='space-y-2'>
              <Label htmlFor='new-owner-id'><LocalizedText text='新所有者用户 ID' /></Label>
              <Input id='new-owner-id' autoFocus inputMode='numeric' pattern='[0-9]+' value={newOwnerId} onChange={(event) => setNewOwnerId(event.target.value)} />
              {transferTarget && <p className='text-xs text-muted-foreground'>{transferTarget.nick_name || transferTarget.user_name}</p>}
            </div>
          </FormDialog>
        </section>
      )}
      {error && (
        <p role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      )}
      <Dialog open={Boolean(roleTarget)} onOpenChange={(open) => { if (!open && !changeRole.isPending) setRoleTarget(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle><LocalizedText text='编辑空间角色' /></DialogTitle>
            <DialogDescription>{roleTarget?.member.nick_name || roleTarget?.member.user_name}</DialogDescription>
          </DialogHeader>
          {error && <p role='alert' className='text-sm text-destructive'>{error}</p>}
          <div className='space-y-2'>
            <Label htmlFor='workspace-role-edit'><LocalizedText text='角色' /></Label>
            <LocalizedNativeSelect id='workspace-role-edit' className='h-10 w-full rounded-md border bg-background px-3 text-sm' value={roleTarget?.role ?? 'member'} onChange={(event) => setRoleTarget((current) => current ? { ...current, role: event.target.value as WorkspaceRole } : current)}>
              <option value='member'><LocalizedText text='成员' /></option>
              <option value='viewer'><LocalizedText text='只读成员' /></option>
              <option value='admin'><LocalizedText text='管理员' /></option>
              {isOwner && <option value='owner'><LocalizedText text='所有者' /></option>}
            </LocalizedNativeSelect>
          </div>
          <DialogFooter>
            <Button variant='outline' disabled={changeRole.isPending} onClick={() => setRoleTarget(null)}><LocalizedText text='取消' /></Button>
            <Button disabled={!roleTarget || changeRole.isPending} onClick={() => roleTarget && changeRole.mutate({ userId: roleTarget.member.user_id, workspace_role: roleTarget.role })}>{changeRole.isPending ? <LocalizedText text='保存中…' /> : <LocalizedText text='保存角色' />}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(actionTarget)}
        onOpenChange={(open) => { if (!open && !remove.isPending && !changeRole.isPending) setActionTarget(null) }}
        title={actionTarget?.kind === 'remove' ? '移除空间成员' : '重新加入空间'}
        desc={actionTarget?.kind === 'remove' ? '移除后成员不能访问当前 Workspace，但租户成员关系不会改变。' : '确认将该成员恢复为 active 状态并加入当前 Workspace？'}
        confirmText={actionTarget?.kind === 'remove' ? '确认移除' : '确认加入'}
        destructive={actionTarget?.kind === 'remove'}
        isLoading={remove.isPending || changeRole.isPending}
        handleConfirm={() => {
          if (!actionTarget) return
          if (actionTarget.kind === 'remove') {
            remove.mutate(actionTarget.member.user_id, { onSuccess: () => setActionTarget(null) })
          } else {
            changeRole.mutate({
              userId: actionTarget.member.user_id,
              workspace_role: actionTarget.member.workspace_role === 'owner' && !isOwner ? 'member' : actionTarget.member.workspace_role,
            }, { onSuccess: () => setActionTarget(null) })
          }
        }}
      >
        {actionTarget && <p className='text-sm font-medium'>{actionTarget.member.nick_name || actionTarget.member.user_name}</p>}
        {error && <p role='alert' className='text-sm text-destructive'>{error}</p>}
      </ConfirmDialog>
    </main>
  )
}

function NoPermission() {
  return (
    <main className='space-y-3 p-6'>
      <h1 className='text-xl font-semibold'><LocalizedText text={"没有管理权限"} /></h1>
      <p className='text-sm text-muted-foreground'>
        <LocalizedText text={"\n        当前 Workspace 角色无权管理此页面。\n      "} /></p>
    </main>
  )
}
