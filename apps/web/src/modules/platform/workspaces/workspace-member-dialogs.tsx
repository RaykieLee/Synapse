import { useEffect, useId, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  batchAddWorkspaceMembers,
  getWorkspaceMemberOrganization,
  listWorkspaceMemberCandidates,
  listWorkspaceMembers,
  transferWorkspaceOwnership,
  upsertWorkspaceMember,
} from '@/modules/platform/api/workspaces'
import { AlertCircle, AlertTriangle, Crown, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import type {
  WorkspaceMemberBatchAdd,
  WorkspaceMemberCandidatePublic,
  WorkspaceMemberPublic,
  WorkspacePublic,
  WorkspaceRole,
} from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { MemberOrganizationPicker } from './member-organization-picker'
import {
  MemberPickerCombobox,
  type MemberPickerOption,
} from './member-picker-combobox'
import {
  getAssignableRoles,
  getWorkspaceErrorMessage,
  invalidateWorkspaceMutationCaches,
  workspaceDetailKey,
  workspaceMemberCandidatesPrefix,
} from './workspace-helpers'

export interface AddWorkspaceMemberDialogProps {
  open: boolean
  workspace: WorkspacePublic
  onOpenChange: (open: boolean) => void
}

export function AddWorkspaceMemberDialog(props: AddWorkspaceMemberDialogProps) {
  if (!props.open) return null
  return <AddWorkspaceMemberDialogInner key={props.workspace.id} {...props} />
}

function AddWorkspaceMemberDialogInner({
  open,
  workspace,
  onOpenChange,
}: AddWorkspaceMemberDialogProps) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const announce = useContextStore((s) => s.announce)

  const assignableRoles = useMemo(
    () => getAssignableRoles(workspace.my_role),
    [workspace.my_role],
  )

  const [searchInput, setSearchInput] = useState('')
  const [debouncedKeyword, setDebouncedKeyword] = useState('')
  const [selectedCandidate, setSelectedCandidate] =
    useState<WorkspaceMemberCandidatePublic | null>(null)
  const [listboxOpen, setListboxOpen] = useState(false)
  const [role, setRole] = useState<WorkspaceRole>('member')
  const [mode, setMode] = useState<'organization' | 'person'>('organization')
  const [selectedUserIds, setSelectedUserIds] = useState<Set<string>>(
    () => new Set(),
  )
  const [batchRole, setBatchRole] =
    useState<WorkspaceMemberBatchAdd['role']>('member')
  const [formError, setFormError] = useState<string | null>(null)
  const byOrganization = mode === 'organization'

  const userLabelId = useId()
  const roleId = useId()

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(searchInput.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const candidatesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      workspace.id,
      'workspace-member-candidates',
      { keyword: debouncedKeyword || undefined, page: 1, page_size: 20 },
    ),
    queryFn: () =>
      listWorkspaceMemberCandidates(workspace.id, {
        keyword: debouncedKeyword || undefined,
        page: 1,
        page_size: 20,
      }),
    enabled: open && Boolean(actorId) && !byOrganization,
  })

  const organizationQuery = useQuery({
    queryKey: [
      ...workspaceMemberCandidatesPrefix(actorId, tenantId, workspace.id),
      'organization',
      workspace.id,
    ],
    queryFn: ({ signal }) =>
      getWorkspaceMemberOrganization(workspace.id, signal),
    enabled: open && Boolean(actorId) && byOrganization,
    retry: false,
  })
  const userIdsToAdd =
    organizationQuery.data?.members
      .filter((member) => selectedUserIds.has(member.user_id))
      .map((member) => member.user_id) ?? []

  const toggleOrganizationMembers = (userIds: string[], checked: boolean) => {
    setFormError(null)
    setSelectedUserIds((previous) => {
      const next = new Set(previous)
      for (const userId of userIds) {
        if (checked) next.add(userId)
        else next.delete(userId)
      }
      return next
    })
  }

  const candidateItems = useMemo(
    () => candidatesQuery.data?.items ?? [],
    [candidatesQuery.data?.items],
  )

  const pickerOptions: MemberPickerOption[] = useMemo(() => {
    const map = new Map<string, WorkspaceMemberCandidatePublic>()
    if (selectedCandidate) {
      map.set(selectedCandidate.user_id, selectedCandidate)
    }
    for (const item of candidateItems) {
      map.set(item.user_id, item)
    }
    return Array.from(map.values()).map((cand) => {
      let pillLabel: string | undefined
      let pillVariant: MemberPickerOption['pillVariant'] = 'secondary'
      if (cand.existing_status === 'active' && cand.existing_role) {
        pillLabel = t('workspaces.addMember.pill.active', {
          role: t(`role.${cand.existing_role}`),
        })
        pillVariant = 'outline'
      } else if (cand.existing_status === 'suspended') {
        pillLabel = t('workspaces.addMember.pill.suspended')
        pillVariant = 'secondary'
      } else if (cand.existing_status === 'removed') {
        pillLabel = t('workspaces.addMember.pill.removed')
        pillVariant = 'secondary'
      }
      return {
        userId: cand.user_id,
        email: cand.email,
        fullName: cand.full_name,
        pillLabel,
        pillVariant,
      }
    })
  }, [candidateItems, selectedCandidate, t])

  const isAdminModifyingOwner =
    workspace.my_role !== 'owner' &&
    selectedCandidate?.existing_role === 'owner'

  const invalidateMembers = () =>
    invalidateWorkspaceMutationCaches(queryClient, {
      actorId,
      tenantId,
      workspaceId: workspace.id,
      includeMembers: true,
      includeCandidates: true,
    })

  const upsertMutation = useMutation({
    mutationFn: () => {
      if (!selectedCandidate) throw new Error('Candidate required')
      return upsertWorkspaceMember(workspace.id, selectedCandidate.user_id, {
        role,
        status: 'active',
      })
    },
    onSuccess: async (member) => {
      await invalidateMembers()
      const displayName = member.full_name?.trim() || member.email
      const msg = t('workspaces.addMember.successToast', { name: displayName })
      announce(msg)
      toast.success(msg)
      onOpenChange(false)
    },
    onError: (err) => {
      // TARGET_TENANT_MEMBERSHIP_INACTIVE (G4) displays inline and NEVER revokes actor cache
      setFormError(getWorkspaceErrorMessage(err, t))
    },
  })

  const batchMutation = useMutation({
    mutationFn: (body: WorkspaceMemberBatchAdd) =>
      batchAddWorkspaceMembers(workspace.id, body),
    onSuccess: async ({ added, skipped }) => {
      await invalidateMembers()
      const message = skipped
        ? t('workspaces.addMember.batchSkipped', { added, skipped })
        : t('workspaces.addMember.batchSuccess', { added })
      announce(message)
      if (skipped) toast.info(message)
      else toast.success(message)
      onOpenChange(false)
    },
    onError: (error) => setFormError(getWorkspaceErrorMessage(error, t)),
  })
  const isSaving = upsertMutation.isPending || batchMutation.isPending
  const canSubmit = byOrganization
    ? userIdsToAdd.length > 0 && !organizationQuery.isError
    : Boolean(selectedCandidate) && !isAdminModifyingOwner

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (isSaving || !canSubmit) return
    setListboxOpen(false)
    setFormError(null)
    if (byOrganization)
      batchMutation.mutate({ user_ids: userIdsToAdd, role: batchRole })
    else upsertMutation.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isSaving) return
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        className='flex max-h-[90dvh] max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0 sm:max-w-xl'
        onEscapeKeyDown={(event) => {
          if (listboxOpen) {
            event.preventDefault()
            setListboxOpen(false)
          }
        }}
      >
        <DialogHeader className='border-b px-4 pt-6 pb-4 sm:px-6'>
          <DialogTitle className='flex items-center gap-2'>
            <UserPlus className='size-5 text-primary' aria-hidden='true' />
            <span>{t('workspaces.addMember.title')}</span>
          </DialogTitle>
          <DialogDescription>
            {t('workspaces.addMember.desc')}
          </DialogDescription>
        </DialogHeader>

        <form
          id='add-workspace-member-form'
          onSubmit={handleSubmit}
          className='min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6'
        >
          {formError && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <Tabs
            value={mode}
            onValueChange={(value) => {
              setMode(value === 'organization' ? 'organization' : 'person')
              setListboxOpen(false)
              setFormError(null)
            }}
          >
            <TabsList aria-label={t('workspaces.addMember.userLabel')}>
              <TabsTrigger value='organization' disabled={isSaving}>
                {t('workspaces.addMember.organization')}
              </TabsTrigger>
              <TabsTrigger value='person' disabled={isSaving}>
                {t('workspaces.addMember.searchPerson')}
              </TabsTrigger>
            </TabsList>
            <TabsContent value='organization' className='space-y-2'>
              <p className='text-sm text-muted-foreground'>
                {t('workspaces.addMember.organizationHint')}
              </p>
              {organizationQuery.isPending && (
                <div
                  className='space-y-2 rounded-lg border p-3'
                  role='status'
                  aria-label={t('workspaces.addMember.loadingOrganization')}
                >
                  <Skeleton className='h-8 w-full' />
                  <Skeleton className='h-8 w-4/5' />
                </div>
              )}
              {organizationQuery.isError && (
                <Alert variant='destructive'>
                  <AlertCircle className='size-4' aria-hidden='true' />
                  <AlertDescription>
                    <span>{t('workspaces.addMember.organizationError')}</span>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      disabled={organizationQuery.isFetching}
                      onClick={() => void organizationQuery.refetch()}
                    >
                      {t('common.retry')}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {organizationQuery.isSuccess && (
                <MemberOrganizationPicker
                  organization={organizationQuery.data}
                  selected={selectedUserIds}
                  disabled={isSaving}
                  onToggle={toggleOrganizationMembers}
                />
              )}
              <div className='flex min-h-8 flex-wrap items-center justify-between gap-2 text-sm'>
                <p
                  aria-live='polite'
                  className='text-muted-foreground tabular-nums'
                >
                  {t('workspaces.addMember.selectedCount', {
                    count: userIdsToAdd.length,
                  })}
                </p>
                {userIdsToAdd.length > 0 && (
                  <Button
                    type='button'
                    size='sm'
                    variant='ghost'
                    disabled={isSaving}
                    onClick={() =>
                      toggleOrganizationMembers([...selectedUserIds], false)
                    }
                  >
                    {t('workspaces.addMember.clearSelection')}
                  </Button>
                )}
              </div>
            </TabsContent>
            <TabsContent value='person' className='space-y-1.5'>
              <Label id={userLabelId}>
                {t('workspaces.addMember.userLabel')}
                <span className='ms-0.5 text-destructive' aria-hidden='true'>
                  *
                </span>
              </Label>
              <MemberPickerCombobox
                open={listboxOpen}
                onOpenChange={setListboxOpen}
                labelId={userLabelId}
                options={pickerOptions}
                selectedUserId={selectedCandidate?.user_id ?? null}
                searchValue={searchInput}
                onSearchChange={setSearchInput}
                onSelect={(opt) => {
                  setFormError(null)
                  if (!opt) {
                    setSelectedCandidate(null)
                    return
                  }
                  const found =
                    candidateItems.find(
                      (item) => item.user_id === opt.userId,
                    ) ??
                    (selectedCandidate?.user_id === opt.userId
                      ? selectedCandidate
                      : null)
                  setSelectedCandidate(found)
                  if (
                    found?.existing_role &&
                    assignableRoles.includes(found.existing_role)
                  ) {
                    setRole(found.existing_role)
                  }
                }}
                placeholder={t('workspaces.addMember.searchPlaceholder')}
                emptyText={t('workspaces.addMember.noCandidates')}
                isLoading={candidatesQuery.isFetching}
                isError={candidatesQuery.isError}
                errorText={
                  candidatesQuery.isError
                    ? getWorkspaceErrorMessage(candidatesQuery.error, t)
                    : undefined
                }
                onRetry={() => void candidatesQuery.refetch()}
                disabled={isSaving}
              />
            </TabsContent>
          </Tabs>

          <div className='space-y-1.5'>
            <Label htmlFor={roleId}>
              {t('workspaces.addMember.roleLabel')}
            </Label>
            <Select
              value={byOrganization ? batchRole : role}
              onValueChange={(value) => {
                if (
                  byOrganization &&
                  (value === 'admin' ||
                    value === 'member' ||
                    value === 'viewer')
                )
                  setBatchRole(value)
                else if (!byOrganization) setRole(value as WorkspaceRole)
              }}
              disabled={isSaving || (!byOrganization && isAdminModifyingOwner)}
            >
              <SelectTrigger id={roleId} className='min-h-11 w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {assignableRoles
                  .filter((option) => !byOrganization || option !== 'owner')
                  .map((r) => (
                    <SelectItem key={r} value={r}>
                      {t(`role.${r}`)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {!byOrganization && workspace.my_role === 'admin' && (
              <p className='text-xs text-muted-foreground'>
                {t('workspaces.addMember.adminRoleNote')}
              </p>
            )}
            {!byOrganization && isAdminModifyingOwner && (
              <p role='alert' className='text-xs text-destructive'>
                {t('workspaces.addMember.ownerProtectedNote')}
              </p>
            )}
          </div>
        </form>

        <DialogFooter className='border-t px-4 py-4 sm:px-6'>
          <Button
            type='button'
            variant='outline'
            className='min-h-11'
            disabled={isSaving}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type='submit'
            form='add-workspace-member-form'
            className='min-h-11'
            disabled={isSaving || !canSubmit}
          >
            {isSaving
              ? t('workspaces.addMember.submitting')
              : byOrganization && userIdsToAdd.length > 0
                ? t('workspaces.addMember.batchSubmit', {
                    count: userIdsToAdd.length,
                  })
                : t('workspaces.addMember.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export interface TransferOwnershipDialogProps {
  open: boolean
  workspace: WorkspacePublic
  onOpenChange: (open: boolean) => void
}

export function TransferOwnershipDialog(props: TransferOwnershipDialogProps) {
  if (!props.open) return null
  return <TransferOwnershipDialogInner key={props.workspace.id} {...props} />
}

function TransferOwnershipDialogInner({
  open,
  workspace,
  onOpenChange,
}: TransferOwnershipDialogProps) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const workspaces = useContextStore((s) => s.workspaces)
  const setWorkspaces = useContextStore((s) => s.setWorkspaces)
  const announce = useContextStore((s) => s.announce)

  const [searchInput, setSearchInput] = useState('')
  const [debouncedKeyword, setDebouncedKeyword] = useState('')
  const [selectedMember, setSelectedMember] =
    useState<WorkspaceMemberPublic | null>(null)
  const [listboxOpen, setListboxOpen] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const targetLabelId = useId()
  const confirmId = useId()

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(searchInput.trim())
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const activeMembersQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      workspace.id,
      'workspace-members',
      {
        status: 'active',
        keyword: debouncedKeyword || undefined,
        page: 1,
        page_size: 20,
      },
    ),
    queryFn: () =>
      listWorkspaceMembers(workspace.id, {
        status: 'active',
        keyword: debouncedKeyword || undefined,
        page: 1,
        page_size: 20,
      }),
    enabled: open && Boolean(actorId),
  })

  const eligibleMembers = useMemo(
    () =>
      (activeMembersQuery.data?.items ?? []).filter(
        (m) => m.user_id !== actorId && m.status === 'active',
      ),
    [activeMembersQuery.data?.items, actorId],
  )

  const pickerOptions: MemberPickerOption[] = useMemo(() => {
    const map = new Map<string, WorkspaceMemberPublic>()
    if (selectedMember && selectedMember.user_id !== actorId) {
      map.set(selectedMember.user_id, selectedMember)
    }
    for (const item of eligibleMembers) {
      map.set(item.user_id, item)
    }
    return Array.from(map.values()).map((member) => ({
      userId: member.user_id,
      email: member.email,
      fullName: member.full_name,
      pillLabel: t(`role.${member.role}`),
      pillVariant: member.role === 'owner' ? 'default' : 'secondary',
    }))
  }, [eligibleMembers, selectedMember, actorId, t])

  const transferMutation = useMutation({
    mutationFn: () => {
      if (!selectedMember) throw new Error('Target member required')
      return transferWorkspaceOwnership(workspace.id, {
        new_owner_user_id: selectedMember.user_id,
      })
    },
    onSuccess: async (updatedWorkspace) => {
      // Immediately update cached workspace-detail (my_role -> 'admin') & context store
      queryClient.setQueryData(
        workspaceDetailKey(actorId, tenantId, workspace.id),
        updatedWorkspace,
      )
      setWorkspaces(
        workspaces.map((ws) =>
          ws.id === updatedWorkspace.id ? updatedWorkspace : ws,
        ),
      )
      await invalidateWorkspaceMutationCaches(queryClient, {
        actorId,
        tenantId,
        workspaceId: workspace.id,
        includeMembers: true,
        includeCandidates: true,
      })
      const targetName =
        selectedMember?.full_name?.trim() || selectedMember?.email || ''
      const msg = t('workspaces.transfer.successToast', { name: targetName })
      announce(msg)
      toast.success(msg)
      onOpenChange(false)
    },
    onError: (err) => {
      // Target errors (including TARGET_TENANT_MEMBERSHIP_INACTIVE) stay inline & never revoke actor cache
      setFormError(getWorkspaceErrorMessage(err, t))
    },
  })

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!selectedMember || !confirmed) return
    setListboxOpen(false)
    setFormError(null)
    transferMutation.mutate()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && transferMutation.isPending) return
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        className='flex max-h-[90dvh] max-w-[calc(100vw-1rem)] flex-col overflow-hidden p-0 sm:max-w-lg'
        onEscapeKeyDown={(event) => {
          if (listboxOpen) {
            event.preventDefault()
            setListboxOpen(false)
          }
        }}
      >
        <DialogHeader className='border-b px-6 pt-6 pb-4'>
          <DialogTitle className='flex items-center gap-2'>
            <Crown
              className='size-5 text-amber-600 dark:text-amber-400'
              aria-hidden='true'
            />
            <span>{t('workspaces.transfer.title')}</span>
          </DialogTitle>
          <DialogDescription>{t('workspaces.transfer.desc')}</DialogDescription>
        </DialogHeader>

        <form
          id='transfer-ownership-form'
          onSubmit={handleSubmit}
          className='min-h-[18rem] flex-1 space-y-5 overflow-y-auto px-6 py-4'
        >
          {formError && (
            <Alert variant='destructive' role='alert'>
              <AlertCircle className='size-4' aria-hidden='true' />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <div className='space-y-1.5'>
            <Label id={targetLabelId}>
              {t('workspaces.transfer.targetLabel')}
              <span className='ms-0.5 text-destructive' aria-hidden='true'>
                *
              </span>
            </Label>
            <MemberPickerCombobox
              open={listboxOpen}
              onOpenChange={setListboxOpen}
              labelId={targetLabelId}
              options={pickerOptions}
              selectedUserId={selectedMember?.user_id ?? null}
              searchValue={searchInput}
              onSearchChange={setSearchInput}
              onSelect={(opt) => {
                setFormError(null)
                if (!opt) {
                  setSelectedMember(null)
                  return
                }
                const found =
                  eligibleMembers.find((item) => item.user_id === opt.userId) ??
                  (selectedMember?.user_id === opt.userId
                    ? selectedMember
                    : null)
                setSelectedMember(found)
              }}
              placeholder={t('workspaces.transfer.searchPlaceholder')}
              emptyText={t('workspaces.transfer.noCandidates')}
              isLoading={activeMembersQuery.isFetching}
              isError={activeMembersQuery.isError}
              errorText={
                activeMembersQuery.isError
                  ? getWorkspaceErrorMessage(activeMembersQuery.error, t)
                  : undefined
              }
              onRetry={() => void activeMembersQuery.refetch()}
              disabled={transferMutation.isPending}
            />
          </div>

          <Alert className='border-amber-500/50 bg-amber-500/10'>
            <AlertTriangle
              className='size-4 text-amber-600 dark:text-amber-400'
              aria-hidden='true'
            />
            <AlertTitle className='text-sm text-amber-800 dark:text-amber-200'>
              {t('workspaces.transfer.warningTitle')}
            </AlertTitle>
            <AlertDescription className='text-xs text-amber-900/90 dark:text-amber-200/90'>
              {t('workspaces.transfer.warningDesc')}
            </AlertDescription>
          </Alert>

          <div className='flex items-start gap-3 rounded-md border p-3'>
            <Checkbox
              id={confirmId}
              checked={confirmed}
              disabled={transferMutation.isPending}
              onCheckedChange={(checked) => setConfirmed(checked === true)}
              className='mt-0.5'
            />
            <Label
              htmlFor={confirmId}
              className='cursor-pointer text-sm leading-snug font-normal'
            >
              {t('workspaces.transfer.confirmCheckbox')}
            </Label>
          </div>
        </form>

        <DialogFooter className='border-t px-6 py-4'>
          <Button
            type='button'
            variant='outline'
            className='min-h-11'
            disabled={transferMutation.isPending}
            onClick={() => onOpenChange(false)}
          >
            {t('common.cancel')}
          </Button>
          <Button
            type='submit'
            form='transfer-ownership-form'
            className='min-h-11 bg-amber-600 text-white hover:bg-amber-700'
            disabled={
              transferMutation.isPending || !selectedMember || !confirmed
            }
          >
            {transferMutation.isPending
              ? t('workspaces.transfer.submitting')
              : t('workspaces.transfer.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
