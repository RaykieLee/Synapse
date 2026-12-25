import { useEffect, useState } from 'react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  Crown,
  Eye,
  Info,
  Lock,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  User as UserIcon,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type {
  WorkspaceMemberPublic,
  WorkspaceMembershipStatus,
  WorkspaceRole,
} from '@/api/generated'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey, workspaceQueryPrefix } from '@/lib/query-keys'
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
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import {
  listActionCellClass,
  listActionHeaderClass,
  ListRowActionMenu,
  ListRowActions,
} from '@/components/list-row-actions'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  getWorkspace,
  listWorkspaceMembers,
  removeWorkspaceMember,
  upsertWorkspaceMember,
} from '@/modules/platform/api/workspaces'
import { MenuIcon } from '@/modules/platform/shell/icon-map'
import { classifyWorkspaceError } from './workspace-error'
import {
  WORKSPACE_PAGE_SIZES,
  canManageMembers,
  canModifyWorkspaceMember,
  canTransferOwnership,
  formatWorkspaceTimestamp,
  getAssignableRoles,
  getWorkspaceErrorMessage,
  invalidateWorkspaceMutationCaches,
  isLastActiveOwner,
  isRoleDemotion,
  mergeWorkspaceMembersSearch,
  purgeSelfRemovedWorkspace,
  workspaceDetailKey,
  type MemberStatusFilter,
  type WorkspaceMembersSearchParams,
  type WorkspacePageSize,
} from './workspace-helpers'
import {
  AddWorkspaceMemberDialog,
  TransferOwnershipDialog,
} from './workspace-member-dialogs'
import { WorkspaceRecovery } from './workspace-recovery'

function MemberRoleBadge({ role }: { role: WorkspaceRole }) {
  const { t } = useI18n()
  const Icon =
    role === 'owner'
      ? Crown
      : role === 'admin'
        ? Shield
        : role === 'viewer'
          ? Eye
          : UserIcon
  return (
    <Badge
      variant={role === 'owner' ? 'default' : 'secondary'}
      className='inline-flex items-center gap-1'
    >
      <Icon className='size-3 shrink-0' aria-hidden='true' />
      <span>{t(`role.${role}`)}</span>
    </Badge>
  )
}

function MemberStatusBadge({ status }: { status: WorkspaceMembershipStatus }) {
  const { t } = useI18n()
  if (status === 'active') {
    return (
      <Badge
        variant='outline'
        className='inline-flex items-center gap-1 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      >
        <CheckCircle2 className='size-3 shrink-0' aria-hidden='true' />
        <span>{t('workspaces.members.status.active')}</span>
      </Badge>
    )
  }
  if (status === 'suspended') {
    return (
      <Badge
        variant='outline'
        className='inline-flex items-center gap-1 border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      >
        <PauseCircle className='size-3 shrink-0' aria-hidden='true' />
        <span>{t('workspaces.members.status.suspended')}</span>
      </Badge>
    )
  }
  return (
    <Badge
      variant='outline'
      className='inline-flex items-center gap-1 text-muted-foreground'
    >
      <UserX className='size-3 shrink-0' aria-hidden='true' />
      <span>{t('workspaces.members.status.removed')}</span>
    </Badge>
  )
}

type PendingMemberAction =
  | {
      kind: 'self-demote'
      member: WorkspaceMemberPublic
      nextRole: WorkspaceRole
    }
  | {
      kind: 'suspend'
      member: WorkspaceMemberPublic
    }
  | {
      kind: 'reactivate'
      member: WorkspaceMemberPublic
    }
  | {
      kind: 'remove'
      member: WorkspaceMemberPublic
    }

export interface WorkspaceMembersPageProps {
  workspaceId: string
  search: WorkspaceMembersSearchParams
}

export function WorkspaceMembersPage({
  workspaceId,
  search,
}: WorkspaceMembersPageProps) {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const announce = useContextStore((s) => s.announce)

  const page = search.page ?? 1
  const pageSize: WorkspacePageSize = search.page_size ?? 20
  const statusFilter: MemberStatusFilter = search.status ?? 'all'
  const keyword = search.keyword ?? ''

  const [keywordDraft, setKeywordDraft] = useState({
    synced: keyword,
    value: keyword,
  })
  const keywordInput =
    keywordDraft.synced === keyword ? keywordDraft.value : keyword
  const setKeywordInput = (value: string) =>
    setKeywordDraft({ synced: keyword, value })
  const [addOpen, setAddOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [pendingAction, setPendingAction] =
    useState<PendingMemberAction | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [inlineBannerError, setInlineBannerError] = useState<string | null>(
    null,
  )

  const updateSearch = (next: Partial<WorkspaceMembersSearchParams>) => {
    void navigate({
      to: '/workspaces/$workspaceId/members',
      params: { workspaceId },
      search: (prev) =>
        mergeWorkspaceMembersSearch(prev as WorkspaceMembersSearchParams, next),
      replace: true,
    })
  }

  useEffect(() => {
    const trimmed = keywordInput.trim()
    if (trimmed === keyword) return
    const timer = window.setTimeout(() => {
      updateSearch({ keyword: trimmed || undefined, page: 1 })
    }, 280)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keywordInput, keyword])

  const workspaceQuery = useQuery({
    queryKey: workspaceDetailKey(actorId, tenantId, workspaceId),
    queryFn: () => getWorkspace(workspaceId, { sendHeader: true }),
    enabled: Boolean(actorId && workspaceId),
    retry: false,
  })

  const membersQueryParams = {
    page,
    page_size: pageSize,
    status: statusFilter === 'all' ? undefined : statusFilter,
    keyword: keyword || undefined,
  }

  const membersQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      workspaceId,
      'workspace-members',
      membersQueryParams,
    ),
    queryFn: () => listWorkspaceMembers(workspaceId, membersQueryParams),
    enabled: Boolean(actorId && workspaceQuery.data),
    placeholderData: keepPreviousData,
  })

  const upsertMutation = useMutation({
    mutationFn: (payload: {
      member: WorkspaceMemberPublic
      role: WorkspaceRole
      status: WorkspaceMembershipStatus
      kind: 'role' | 'suspend' | 'reactivate'
    }) =>
      upsertWorkspaceMember(workspaceId, payload.member.user_id, {
        role: payload.role,
        status: payload.status,
      }),
    onSuccess: async (_updated, variables) => {
      const displayName =
        variables.member.full_name?.trim() || variables.member.email
      const isSelf = variables.member.user_id === actorId

      if (variables.kind === 'suspend' && isSelf) {
        const msg = t('workspaces.memberConfirm.suspendSuccess', {
          name: displayName,
        })
        announce(msg)
        toast.success(msg)
        setInlineBannerError(null)
        setActionError(null)
        setPendingAction(null)
        await queryClient.cancelQueries({
          queryKey: workspaceQueryPrefix(actorId, tenantId, workspaceId),
        })
        await navigate({ to: '/workspaces', replace: true })
        await purgeSelfRemovedWorkspace(queryClient, {
          actorId,
          tenantId,
          workspaceId,
        })
        return
      }

      await invalidateWorkspaceMutationCaches(queryClient, {
        actorId,
        tenantId,
        workspaceId,
        includeMembers: true,
        includeCandidates: true,
      })

      let msg: string
      if (variables.kind === 'suspend') {
        msg = t('workspaces.memberConfirm.suspendSuccess', {
          name: displayName,
        })
      } else if (variables.kind === 'reactivate') {
        msg = t('workspaces.memberConfirm.reactivateSuccess', {
          name: displayName,
        })
      } else {
        msg = t('workspaces.memberConfirm.roleUpdated', {
          name: displayName,
          role: t(`role.${variables.role}`),
        })
      }
      announce(msg)
      toast.success(msg)
      setInlineBannerError(null)
      setActionError(null)
      setPendingAction(null)
    },
    onError: async (err, variables) => {
      // Server safety net for LAST_OWNER_REQUIRED / WORKSPACE_INACTIVE / stale state
      if (
        err instanceof ApiError &&
        (err.code === 'LAST_OWNER_REQUIRED' ||
          err.code === 'WORKSPACE_INACTIVE' ||
          err.code === 'WORKSPACE_MEMBER_NOT_FOUND')
      ) {
        await invalidateWorkspaceMutationCaches(queryClient, {
          actorId,
          tenantId,
          workspaceId,
          includeMembers: true,
          includeCandidates: true,
        })
      }
      const message = getWorkspaceErrorMessage(err, t)
      if (variables.kind === 'role' && !pendingAction) {
        setInlineBannerError(message)
      } else {
        setActionError(message)
      }
    },
  })

  const removeMutation = useMutation({
    mutationFn: (member: WorkspaceMemberPublic) =>
      removeWorkspaceMember(workspaceId, member.user_id),
    onSuccess: async (_data, member) => {
      const displayName = member.full_name?.trim() || member.email
      const isSelf = member.user_id === actorId
      const msg = t('workspaces.memberConfirm.removeSuccess', {
        name: displayName,
      })
      announce(msg)
      toast.success(msg)
      setActionError(null)
      setPendingAction(null)

      if (isSelf) {
        await queryClient.cancelQueries({
          queryKey: workspaceQueryPrefix(actorId, tenantId, workspaceId),
        })
        await navigate({ to: '/workspaces', replace: true })
        await purgeSelfRemovedWorkspace(queryClient, {
          actorId,
          tenantId,
          workspaceId,
        })
        return
      }

      await invalidateWorkspaceMutationCaches(queryClient, {
        actorId,
        tenantId,
        workspaceId,
        includeMembers: true,
        includeCandidates: true,
      })
    },
    onError: async (err) => {
      if (
        err instanceof ApiError &&
        (err.code === 'LAST_OWNER_REQUIRED' ||
          err.code === 'WORKSPACE_INACTIVE' ||
          err.code === 'WORKSPACE_MEMBER_NOT_FOUND')
      ) {
        await invalidateWorkspaceMutationCaches(queryClient, {
          actorId,
          tenantId,
          workspaceId,
          includeMembers: true,
          includeCandidates: true,
        })
      }
      setActionError(getWorkspaceErrorMessage(err, t))
    },
  })

  if (workspaceQuery.isLoading) {
    return (
      <div className='mx-auto flex w-full max-w-7xl flex-col gap-4'>
        <Skeleton className='h-8 w-48' />
        <Skeleton className='h-24 w-full' />
        <Skeleton className='h-64 w-full' />
      </div>
    )
  }

  if (workspaceQuery.isError || !workspaceQuery.data) {
    const classification = classifyWorkspaceError(workspaceQuery.error)
    return (
      <div className='mx-auto flex w-full max-w-4xl flex-col gap-4'>
        <div>
          <Button asChild variant='ghost' className='min-h-11 px-2'>
            <Link to='/workspaces'>
              <ArrowLeft className='me-1.5 size-4' aria-hidden='true' />
              {t('workspaces.members.backToDirectory')}
            </Link>
          </Button>
        </div>
        <WorkspaceRecovery
          classification={classification}
          failedWorkspaceId={workspaceId}
          onRetry={() => void workspaceQuery.refetch()}
        />
      </div>
    )
  }

  const workspace = workspaceQuery.data
  const isArchived = workspace.status === 'archived'
  const actorCanManage = canManageMembers(workspace)
  const actorCanTransfer = canTransferOwnership(workspace)
  const assignableRoles = getAssignableRoles(workspace.my_role)
  const activeOwnerCount = workspace.active_owner_count ?? 0

  const members = membersQuery.data?.items ?? []
  const total = membersQuery.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const handleRoleSelect = (
    member: WorkspaceMemberPublic,
    nextRole: WorkspaceRole,
  ) => {
    if (nextRole === member.role) return
    setInlineBannerError(null)
    setActionError(null)

    if (
      member.user_id === actorId &&
      isRoleDemotion(member.role, nextRole)
    ) {
      setPendingAction({ kind: 'self-demote', member, nextRole })
      return
    }

    upsertMutation.mutate({
      member,
      role: nextRole,
      status: member.status,
      kind: 'role',
    })
  }

  const handleConfirmPendingAction = () => {
    if (!pendingAction) return
    setActionError(null)
    if (pendingAction.kind === 'self-demote') {
      upsertMutation.mutate({
        member: pendingAction.member,
        role: pendingAction.nextRole,
        status: pendingAction.member.status,
        kind: 'role',
      })
    } else if (pendingAction.kind === 'suspend') {
      upsertMutation.mutate({
        member: pendingAction.member,
        role: pendingAction.member.role,
        status: 'suspended',
        kind: 'suspend',
      })
    } else if (pendingAction.kind === 'reactivate') {
      const targetRole = assignableRoles.includes(pendingAction.member.role)
        ? pendingAction.member.role
        : 'member'
      upsertMutation.mutate({
        member: pendingAction.member,
        role: targetRole,
        status: 'active',
        kind: 'reactivate',
      })
    } else if (pendingAction.kind === 'remove') {
      removeMutation.mutate(pendingAction.member)
    }
  }

  const isMutating = upsertMutation.isPending || removeMutation.isPending

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5'>
      {/* Back link */}
      <div>
        <Button asChild variant='ghost' className='min-h-11 px-2'>
          <Link to='/workspaces'>
            <ArrowLeft className='me-1.5 size-4' aria-hidden='true' />
            {t('workspaces.members.backToDirectory')}
          </Link>
        </Button>
      </div>

      {/* Workspace Identity Bar */}
      <Card>
        <CardContent className='flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5'>
          <div className='flex min-w-0 items-start gap-3.5'>
            <div className='flex size-11 shrink-0 items-center justify-center rounded-lg border bg-muted/50'>
              <MenuIcon
                name={workspace.icon ?? 'lucide:layers'}
                className='size-5'
              />
            </div>
            <div className='min-w-0 space-y-1'>
              <div className='flex flex-wrap items-center gap-2'>
                <h1 className='truncate text-xl font-bold tracking-tight sm:text-2xl'>
                  {workspace.name}
                </h1>
                {isArchived ? (
                  <Badge
                    variant='outline'
                    className='inline-flex items-center gap-1 border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  >
                    <Archive className='size-3' aria-hidden='true' />
                    {t('workspaces.badge.archivedReadOnly')}
                  </Badge>
                ) : (
                  <Badge
                    variant='outline'
                    className='inline-flex items-center gap-1 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  >
                    <CheckCircle2 className='size-3' aria-hidden='true' />
                    {t('common.active')}
                  </Badge>
                )}
                <MemberRoleBadge role={workspace.my_role} />
              </div>

              <div className='flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground'>
                <span className='font-mono'>{workspace.slug}</span>
                <span className='inline-flex items-center gap-1'>
                  <Users className='size-3.5' aria-hidden='true' />
                  {t('workspaces.stats.members', {
                    count: workspace.member_count ?? 0,
                  })}
                </span>
                <span className='inline-flex items-center gap-1'>
                  <Crown className='size-3.5' aria-hidden='true' />
                  {t('workspaces.members.activeOwners', {
                    count: activeOwnerCount,
                  })}
                </span>
              </div>
            </div>
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            {actorCanManage && (
              <Button
                type='button'
                className='min-h-11'
                onClick={() => setAddOpen(true)}
              >
                <UserPlus className='me-1.5 size-4' aria-hidden='true' />
                {t('workspaces.members.addMember')}
              </Button>
            )}
            {actorCanTransfer && (
              <Button
                type='button'
                variant='outline'
                className='min-h-11 border-amber-500/50 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300'
                onClick={() => setTransferOpen(true)}
              >
                <Crown className='me-1.5 size-4' aria-hidden='true' />
                {t('workspaces.members.transferOwnership')}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Archived Read-Only Banner */}
      {isArchived && (
        <Alert role='status' className='border-amber-500/40 bg-amber-500/10'>
          <Archive className='size-4' aria-hidden='true' />
          <AlertDescription>{t('workspace.archivedBanner')}</AlertDescription>
        </Alert>
      )}

      {/* Scope Boundary Callout */}
      <Alert className='border-muted-foreground/25 bg-muted/40'>
        <Info className='size-4' aria-hidden='true' />
        <AlertTitle className='text-sm'>
          {t('workspaces.members.scopeNoticeTitle')}
        </AlertTitle>
        <AlertDescription className='text-xs text-muted-foreground'>
          {t('workspaces.members.scopeNoticeDesc')}
        </AlertDescription>
      </Alert>

      {/* Inline Action Error Alert */}
      {inlineBannerError && (
        <Alert variant='destructive' role='alert'>
          <AlertCircle className='size-4' aria-hidden='true' />
          <AlertDescription className='flex items-center justify-between gap-2'>
            <span>{inlineBannerError}</span>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              onClick={() => setInlineBannerError(null)}
            >
              {t('common.dismiss')}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Filter Bar */}
      <Card>
        <CardContent className='flex flex-col gap-3 p-4 md:flex-row md:items-center md:justify-between'>
          <div className='relative flex-1'>
            <Search
              className='pointer-events-none absolute inset-s-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
              aria-hidden='true'
            />
            <Input
              type='search'
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              placeholder={t('workspaces.members.searchPlaceholder')}
              aria-label={t('workspaces.members.searchPlaceholder')}
              className='min-h-11 ps-9 pe-9'
            />
            {keywordInput && (
              <button
                type='button'
                onClick={() => {
                  setKeywordInput('')
                  updateSearch({ keyword: undefined, page: 1 })
                }}
                aria-label={t('workspaces.clearSearch')}
                className='absolute inset-e-1.5 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground'
              >
                <X className='size-4' aria-hidden='true' />
              </button>
            )}
          </div>

          <div className='flex flex-wrap items-center gap-2'>
            <Select
              value={statusFilter}
              onValueChange={(value) =>
                updateSearch({
                  status: value as MemberStatusFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger
                className='min-h-11 w-full sm:w-56'
                aria-label={t('workspaces.members.col.status')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='all'>
                  {t('workspaces.members.status.all')}
                </SelectItem>
                <SelectItem value='active'>
                  {t('workspaces.members.status.active')}
                </SelectItem>
                <SelectItem value='suspended'>
                  {t('workspaces.members.status.suspended')}
                </SelectItem>
                <SelectItem value='removed'>
                  {t('workspaces.members.status.removed')}
                </SelectItem>
              </SelectContent>
            </Select>

            <Button
              type='button'
              variant='outline'
              size='icon'
              className='min-h-11 min-w-11 shrink-0'
              aria-label={t('common.refresh')}
              disabled={membersQuery.isFetching}
              onClick={() => {
                void workspaceQuery.refetch()
                void membersQuery.refetch()
              }}
            >
              <RefreshCw
                className={`size-4 ${membersQuery.isFetching ? 'animate-spin' : ''}`}
                aria-hidden='true'
              />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Members Load Error */}
      {membersQuery.isError && (
        <Alert variant='destructive' role='alert'>
          <AlertCircle className='size-4' aria-hidden='true' />
          <AlertDescription className='flex flex-wrap items-center justify-between gap-3'>
            <span>
              {t('workspaces.members.errorLoad')}:{' '}
              {getWorkspaceErrorMessage(membersQuery.error, t)}
            </span>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='min-h-10'
              onClick={() => void membersQuery.refetch()}
            >
              <RefreshCw className='me-1.5 size-3.5' aria-hidden='true' />
              {t('common.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Members List */}
      {membersQuery.isLoading ? (
        <Card>
          <CardContent className='space-y-3 p-4'>
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className='flex items-center justify-between py-2'>
                <div className='flex items-center gap-3'>
                  <Skeleton className='size-9 rounded-full' />
                  <div className='space-y-1.5'>
                    <Skeleton className='h-4 w-36' />
                    <Skeleton className='h-3 w-48' />
                  </div>
                </div>
                <Skeleton className='h-8 w-32' />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : members.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-center justify-center gap-2 px-6 py-12 text-center'>
            <Users
              className='size-8 text-muted-foreground'
              aria-hidden='true'
            />
            <h2 className='text-base font-semibold'>
              {t('workspaces.members.emptyTitle')}
            </h2>
            <p className='max-w-md text-sm text-muted-foreground'>
              {t('workspaces.members.emptyDesc')}
            </p>
            {(keyword || statusFilter !== 'all') && (
              <Button
                type='button'
                variant='outline'
                className='mt-2 min-h-11'
                onClick={() => {
                  setKeywordInput('')
                  updateSearch({ keyword: undefined, status: 'all', page: 1 })
                }}
              >
                {t('workspaces.empty.resetFilters')}
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Table (>= md) */}
          <Card
            className={`hidden md:block ${membersQuery.isPlaceholderData ? 'opacity-70 transition-opacity' : ''}`}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('workspaces.members.col.member')}</TableHead>
                  <TableHead>{t('workspaces.members.col.role')}</TableHead>
                  <TableHead>{t('workspaces.members.col.status')}</TableHead>
                  <TableHead>{t('workspaces.members.col.joinedAt')}</TableHead>
                  <TableHead className={listActionHeaderClass}>
                    {t('workspaces.members.col.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((member) => {
                  const isSelf = member.user_id === actorId
                  const displayName = member.full_name?.trim() || member.email
                  const initials = displayName.slice(0, 2).toUpperCase()
                  const lastOwnerLocked = isLastActiveOwner(
                    member,
                    activeOwnerCount,
                  )

                  const rolePerm = canModifyWorkspaceMember({
                    actorRole: workspace.my_role,
                    workspaceStatus: workspace.status,
                    member,
                    activeOwnerCount,
                    action: 'role',
                  })
                  const suspendPerm = canModifyWorkspaceMember({
                    actorRole: workspace.my_role,
                    workspaceStatus: workspace.status,
                    member,
                    activeOwnerCount,
                    action: 'suspend',
                  })
                  const reactivatePerm = canModifyWorkspaceMember({
                    actorRole: workspace.my_role,
                    workspaceStatus: workspace.status,
                    member,
                    activeOwnerCount,
                    action: 'reactivate',
                  })
                  const removePerm = canModifyWorkspaceMember({
                    actorRole: workspace.my_role,
                    workspaceStatus: workspace.status,
                    member,
                    activeOwnerCount,
                    action: 'remove',
                  })

                  return (
                    <TableRow key={member.id} className='group/row'>
                      <TableCell className='whitespace-normal'>
                        <div className='flex items-center gap-3 py-1'>
                          <Avatar className='size-8 shrink-0'>
                            <AvatarFallback className='text-xs'>
                              {initials}
                            </AvatarFallback>
                          </Avatar>
                          <div className='min-w-0'>
                            <div className='flex items-center gap-1.5'>
                              <span className='truncate font-medium'>
                                {displayName}
                              </span>
                              {isSelf && (
                                <Badge variant='outline' className='text-[10px]'>
                                  {t('workspaces.members.youBadge')}
                                </Badge>
                              )}
                            </div>
                            <p className='truncate text-xs text-muted-foreground'>
                              {member.email}
                            </p>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        {rolePerm.allowed ? (
                          <Select
                            value={member.role}
                            disabled={isMutating}
                            onValueChange={(value) =>
                              handleRoleSelect(member, value as WorkspaceRole)
                            }
                          >
                            <SelectTrigger
                              className='h-9 w-36'
                              aria-label={`${displayName} ${t('workspaces.members.col.role')}`}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {assignableRoles.map((r) => (
                                <SelectItem key={r} value={r}>
                                  {t(`role.${r}`)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <div className='flex flex-col gap-1'>
                            <MemberRoleBadge role={member.role} />
                            {lastOwnerLocked && actorCanManage && (
                              <span className='inline-flex items-center gap-1 text-[11px] text-muted-foreground'>
                                <Lock className='size-3' aria-hidden='true' />
                                {t('workspaces.members.lastOwnerHint')}
                              </span>
                            )}
                          </div>
                        )}
                      </TableCell>

                      <TableCell>
                        <MemberStatusBadge status={member.status} />
                      </TableCell>

                      <TableCell className='text-xs text-muted-foreground'>
                        {formatWorkspaceTimestamp(member.joined_at, locale)}
                      </TableCell>

                      <TableCell className={listActionCellClass}>
                        <ListRowActions>
                          {(member.status === 'active' &&
                            actorCanManage &&
                            (suspendPerm.allowed ||
                              suspendPerm.reason === 'last_owner')) ||
                          (member.status !== 'active' &&
                            reactivatePerm.allowed) ||
                          (member.status !== 'removed' &&
                            actorCanManage &&
                            (removePerm.allowed ||
                              removePerm.reason === 'last_owner')) ? (
                            <ListRowActionMenu
                              label={t('workspaces.members.col.actions')}
                            >
                              {member.status === 'active' &&
                                actorCanManage &&
                                (suspendPerm.allowed ||
                                  suspendPerm.reason === 'last_owner') && (
                                  <DropdownMenuItem
                                    disabled={
                                      isMutating || !suspendPerm.allowed
                                    }
                                    title={
                                      suspendPerm.reason === 'last_owner'
                                        ? t(
                                            'workspaces.members.lastOwnerHint',
                                          )
                                        : undefined
                                    }
                                    onClick={() => {
                                      setActionError(null)
                                      setPendingAction({
                                        kind: 'suspend',
                                        member,
                                      })
                                    }}
                                  >
                                    <PauseCircle
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('workspaces.members.action.suspend')}
                                  </DropdownMenuItem>
                                )}
                              {member.status !== 'active' &&
                                reactivatePerm.allowed && (
                                  <DropdownMenuItem
                                    disabled={isMutating}
                                    onClick={() => {
                                      setActionError(null)
                                      setPendingAction({
                                        kind: 'reactivate',
                                        member,
                                      })
                                    }}
                                  >
                                    <PlayCircle
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {member.status === 'removed'
                                      ? t('workspaces.members.action.readd')
                                      : t(
                                          'workspaces.members.action.reactivate',
                                        )}
                                  </DropdownMenuItem>
                                )}
                              {member.status !== 'removed' &&
                                actorCanManage &&
                                (removePerm.allowed ||
                                  removePerm.reason === 'last_owner') && (
                                  <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      variant='destructive'
                                      disabled={
                                        isMutating || !removePerm.allowed
                                      }
                                      title={
                                        removePerm.reason === 'last_owner'
                                          ? t(
                                              'workspaces.members.lastOwnerHint',
                                            )
                                          : undefined
                                      }
                                      onClick={() => {
                                        setActionError(null)
                                        setPendingAction({
                                          kind: 'remove',
                                          member,
                                        })
                                      }}
                                    >
                                      <Trash2
                                        className='size-4'
                                        aria-hidden='true'
                                      />
                                      {t('workspaces.members.action.remove')}
                                    </DropdownMenuItem>
                                  </>
                                )}
                            </ListRowActionMenu>
                          ) : null}
                        </ListRowActions>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile Stacked Cards (< md, zero overflow at 390px, >= 44px touch targets) */}
          <div
            className={`space-y-3 md:hidden ${membersQuery.isPlaceholderData ? 'opacity-70 transition-opacity' : ''}`}
          >
            {members.map((member) => {
              const isSelf = member.user_id === actorId
              const displayName = member.full_name?.trim() || member.email
              const initials = displayName.slice(0, 2).toUpperCase()
              const lastOwnerLocked = isLastActiveOwner(
                member,
                activeOwnerCount,
              )

              const rolePerm = canModifyWorkspaceMember({
                actorRole: workspace.my_role,
                workspaceStatus: workspace.status,
                member,
                activeOwnerCount,
                action: 'role',
              })
              const suspendPerm = canModifyWorkspaceMember({
                actorRole: workspace.my_role,
                workspaceStatus: workspace.status,
                member,
                activeOwnerCount,
                action: 'suspend',
              })
              const reactivatePerm = canModifyWorkspaceMember({
                actorRole: workspace.my_role,
                workspaceStatus: workspace.status,
                member,
                activeOwnerCount,
                action: 'reactivate',
              })
              const removePerm = canModifyWorkspaceMember({
                actorRole: workspace.my_role,
                workspaceStatus: workspace.status,
                member,
                activeOwnerCount,
                action: 'remove',
              })

              return (
                <Card key={member.id} className='group/row overflow-hidden'>
                  <CardContent className='space-y-3 p-4'>
                    <div className='flex items-start justify-between gap-2'>
                      <div className='flex min-w-0 items-center gap-3'>
                        <Avatar className='size-9 shrink-0'>
                          <AvatarFallback className='text-xs'>
                            {initials}
                          </AvatarFallback>
                        </Avatar>
                        <div className='min-w-0'>
                          <div className='flex flex-wrap items-center gap-1.5'>
                            <span className='truncate font-medium'>
                              {displayName}
                            </span>
                            {isSelf && (
                              <Badge variant='outline' className='text-[10px]'>
                                {t('workspaces.members.youBadge')}
                              </Badge>
                            )}
                          </div>
                          <p className='truncate text-xs text-muted-foreground'>
                            {member.email}
                          </p>
                        </div>
                      </div>
                      <MemberStatusBadge status={member.status} />
                    </div>

                    <div className='flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground'>
                      <MemberRoleBadge role={member.role} />
                      <span>
                        {formatWorkspaceTimestamp(member.joined_at, locale)}
                      </span>
                    </div>

                    {rolePerm.allowed && (
                      <Select
                        value={member.role}
                        disabled={isMutating}
                        onValueChange={(value) =>
                          handleRoleSelect(member, value as WorkspaceRole)
                        }
                      >
                        <SelectTrigger
                          className='min-h-11 w-full'
                          aria-label={`${displayName} ${t('workspaces.members.col.role')}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {assignableRoles.map((r) => (
                            <SelectItem key={r} value={r}>
                              {t(`role.${r}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}

                    {lastOwnerLocked && actorCanManage && (
                      <p className='flex items-center gap-1.5 text-xs text-muted-foreground'>
                        <Lock className='size-3.5 shrink-0' aria-hidden='true' />
                        <span>{t('workspaces.members.lastOwnerHint')}</span>
                      </p>
                    )}

                    {(member.status === 'active' &&
                      actorCanManage &&
                      (suspendPerm.allowed ||
                        suspendPerm.reason === 'last_owner')) ||
                    (member.status !== 'active' &&
                      reactivatePerm.allowed) ||
                    (member.status !== 'removed' &&
                      actorCanManage &&
                      (removePerm.allowed ||
                        removePerm.reason === 'last_owner')) ? (
                      <div className='flex items-center justify-end pt-1'>
                        <ListRowActions>
                          <ListRowActionMenu
                            label={t('workspaces.members.col.actions')}
                          >
                            {member.status === 'active' &&
                              actorCanManage &&
                              (suspendPerm.allowed ||
                                suspendPerm.reason === 'last_owner') && (
                                <DropdownMenuItem
                                  disabled={isMutating || !suspendPerm.allowed}
                                  title={
                                    suspendPerm.reason === 'last_owner'
                                      ? t(
                                          'workspaces.members.lastOwnerHint',
                                        )
                                      : undefined
                                  }
                                  onClick={() => {
                                    setActionError(null)
                                    setPendingAction({
                                      kind: 'suspend',
                                      member,
                                    })
                                  }}
                                >
                                  <PauseCircle
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                  {t('workspaces.members.action.suspend')}
                                </DropdownMenuItem>
                              )}
                            {member.status !== 'active' &&
                              reactivatePerm.allowed && (
                                <DropdownMenuItem
                                  disabled={isMutating}
                                  onClick={() => {
                                    setActionError(null)
                                    setPendingAction({
                                      kind: 'reactivate',
                                      member,
                                    })
                                  }}
                                >
                                  <PlayCircle
                                    className='size-4'
                                    aria-hidden='true'
                                  />
                                  {member.status === 'removed'
                                    ? t('workspaces.members.action.readd')
                                    : t(
                                        'workspaces.members.action.reactivate',
                                      )}
                                </DropdownMenuItem>
                              )}
                            {member.status !== 'removed' &&
                              actorCanManage &&
                              (removePerm.allowed ||
                                removePerm.reason === 'last_owner') && (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem
                                    variant='destructive'
                                    disabled={
                                      isMutating || !removePerm.allowed
                                    }
                                    title={
                                      removePerm.reason === 'last_owner'
                                        ? t(
                                            'workspaces.members.lastOwnerHint',
                                          )
                                        : undefined
                                    }
                                    onClick={() => {
                                      setActionError(null)
                                      setPendingAction({
                                        kind: 'remove',
                                        member,
                                      })
                                    }}
                                  >
                                    <Trash2
                                      className='size-4'
                                      aria-hidden='true'
                                    />
                                    {t('workspaces.members.action.remove')}
                                  </DropdownMenuItem>
                                </>
                              )}
                          </ListRowActionMenu>
                        </ListRowActions>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              )
            })}
          </div>

          {/* Pagination Footer */}
          <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
            <p className='text-xs text-muted-foreground tabular-nums'>
              {t('workspaces.pagination.summary', {
                total,
                page,
                totalPages,
              })}
            </p>
            <div className='flex flex-wrap items-center gap-2'>
              <div className='flex items-center gap-1.5'>
                <span className='text-xs text-muted-foreground'>
                  {t('workspaces.pagination.pageSize')}
                </span>
                <Select
                  value={String(pageSize)}
                  onValueChange={(value) =>
                    updateSearch({
                      page_size: Number(value) as WorkspacePageSize,
                      page: 1,
                    })
                  }
                >
                  <SelectTrigger
                    className='min-h-10 w-20'
                    aria-label={t('workspaces.pagination.pageSize')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WORKSPACE_PAGE_SIZES.map((size) => (
                      <SelectItem key={size} value={String(size)}>
                        {size}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type='button'
                variant='outline'
                className='min-h-10'
                disabled={page <= 1}
                onClick={() => updateSearch({ page: Math.max(1, page - 1) })}
              >
                {t('workspaces.pagination.prev')}
              </Button>
              <Button
                type='button'
                variant='outline'
                className='min-h-10'
                disabled={page >= totalPages}
                onClick={() =>
                  updateSearch({ page: Math.min(totalPages, page + 1) })
                }
              >
                {t('workspaces.pagination.next')}
              </Button>
            </div>
          </div>
        </>
      )}

      {/* Add Member Dialog */}
      <AddWorkspaceMemberDialog
        open={addOpen}
        workspace={workspace}
        onOpenChange={setAddOpen}
      />

      {/* Transfer Ownership Dialog */}
      <TransferOwnershipDialog
        open={transferOpen}
        workspace={workspace}
        onOpenChange={setTransferOpen}
      />

      {/* Confirm Member Action AlertDialog */}
      <AlertDialog
        open={Boolean(pendingAction)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !isMutating) {
            setPendingAction(null)
            setActionError(null)
          }
        }}
      >
        <AlertDialogContent className='max-w-[calc(100vw-1rem)] sm:max-w-lg'>
          {pendingAction && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {pendingAction.kind === 'self-demote'
                    ? t('workspaces.memberConfirm.selfDemoteTitle')
                    : pendingAction.kind === 'suspend'
                      ? t('workspaces.memberConfirm.suspendTitle', {
                          name:
                            pendingAction.member.full_name?.trim() ||
                            pendingAction.member.email,
                        })
                      : pendingAction.kind === 'reactivate'
                        ? t('workspaces.memberConfirm.reactivateTitle', {
                            name:
                              pendingAction.member.full_name?.trim() ||
                              pendingAction.member.email,
                          })
                        : t('workspaces.memberConfirm.removeTitle', {
                            name:
                              pendingAction.member.full_name?.trim() ||
                              pendingAction.member.email,
                          })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {pendingAction.kind === 'self-demote'
                    ? t('workspaces.memberConfirm.selfDemoteDesc', {
                        fromRole: t(`role.${pendingAction.member.role}`),
                        toRole: t(`role.${pendingAction.nextRole}`),
                      })
                    : pendingAction.kind === 'suspend'
                      ? t('workspaces.memberConfirm.suspendDesc')
                      : pendingAction.kind === 'reactivate'
                        ? t('workspaces.memberConfirm.reactivateDesc', {
                            role: t(
                              `role.${
                                assignableRoles.includes(
                                  pendingAction.member.role,
                                )
                                  ? pendingAction.member.role
                                  : 'member'
                              }`,
                            ),
                          })
                        : t('workspaces.memberConfirm.removeDesc')}
                </AlertDialogDescription>
              </AlertDialogHeader>

              {pendingAction.kind === 'suspend' &&
                pendingAction.member.user_id === actorId && (
                  <Alert className='border-amber-500/50 bg-amber-500/10'>
                    <AlertCircle className='size-4' aria-hidden='true' />
                    <AlertDescription className='text-xs'>
                      {t('workspaces.memberConfirm.suspendSelfWarning')}
                    </AlertDescription>
                  </Alert>
                )}

              {pendingAction.kind === 'remove' &&
                pendingAction.member.user_id === actorId && (
                  <Alert variant='destructive'>
                    <AlertCircle className='size-4' aria-hidden='true' />
                    <AlertDescription className='text-xs'>
                      {t('workspaces.memberConfirm.removeSelfWarning')}
                    </AlertDescription>
                  </Alert>
                )}

              {actionError && (
                <Alert variant='destructive' role='alert'>
                  <AlertCircle className='size-4' aria-hidden='true' />
                  <AlertDescription>{actionError}</AlertDescription>
                </Alert>
              )}

              <AlertDialogFooter>
                <AlertDialogCancel className='min-h-11' disabled={isMutating}>
                  {t('common.cancel')}
                </AlertDialogCancel>
                <AlertDialogAction
                  className={
                    pendingAction.kind === 'remove'
                      ? 'min-h-11 bg-destructive text-white hover:bg-destructive/90'
                      : 'min-h-11'
                  }
                  disabled={isMutating}
                  onClick={(e) => {
                    e.preventDefault()
                    handleConfirmPendingAction()
                  }}
                >
                  {isMutating ? t('common.saving') : t('common.confirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
