import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DirectorySource } from '@/modules/platform/api/directory'
import { getDirectoryUserDetail } from '@/modules/platform/api/directory'
import { listAllPosts, listAllRoles } from '@/modules/platform/api/rbac'
import {
  createUser,
  type CsvImportResult,
  getUserPosts,
  getUserRoles,
  importUsersCsv,
  updateUser,
  updateUserPosts,
  updateUserRoles,
} from '@/modules/platform/api/users'
import {
  DirectoryManagedNotice,
  DirectorySourceCard,
} from '@/modules/platform/identity-provenance/directory-source-info'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2, Lock, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type {
  DepartmentPublic,
  UserCreate,
  UserPublic,
  UserUpdate,
} from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  buildDepartmentTree,
  flattenDepartmentOptions,
  getRbacErrorMessage,
  getUserDisplayName,
  invalidateRbacCaches,
} from './rbac-helpers'

const NO_DEPT = '__none__'

export function UserFormDialog({
  open,
  mode,
  user,
  departments,
  directorySource,
  canManageConnections,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  mode: 'create' | 'edit'
  user?: UserPublic | null
  departments: DepartmentPublic[]
  directorySource: DirectorySource | null
  canManageConnections: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (created: UserPublic) => void
}) {
  const { t } = useI18n()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>
            {mode === 'create'
              ? t('rbac.users.createTitle')
              : t('rbac.users.editTitle')}
          </DialogTitle>
          <DialogDescription>{t('rbac.users.formDesc')}</DialogDescription>
        </DialogHeader>
        {open && (
          <UserFormBody
            key={`${mode}-${user?.id ?? 'new'}`}
            mode={mode}
            user={user}
            departments={departments}
            directorySource={directorySource}
            canManageConnections={canManageConnections}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function UserFormBody({
  mode,
  user,
  departments,
  directorySource,
  canManageConnections,
  onClose,
  onCreated,
}: {
  mode: 'create' | 'edit'
  user?: UserPublic | null
  departments: DepartmentPublic[]
  directorySource: DirectorySource | null
  canManageConnections: boolean
  onClose: () => void
  onCreated?: (created: UserPublic) => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const currentActor = useAuthStore((s) => s.user)
  const actorId = currentActor?.id
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const isProtectedEdit = mode === 'edit' && Boolean(user?.is_protected)
  const actorIsSuperuser = Boolean(currentActor?.is_superuser)

  const [email, setEmail] = useState(mode === 'edit' ? (user?.email ?? '') : '')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState(
    mode === 'edit' ? (user?.full_name ?? '') : ''
  )
  const [mobile, setMobile] = useState(
    mode === 'edit' ? (user?.mobile ?? '') : ''
  )
  const [departmentId, setDepartmentId] = useState<string>(
    mode === 'edit' ? (user?.department_id ?? NO_DEPT) : NO_DEPT
  )
  const [isActive, setIsActive] = useState(
    mode === 'edit' ? user?.is_active !== false : true
  )
  const [isSuperuser, setIsSuperuser] = useState(
    mode === 'edit' ? Boolean(user?.is_superuser) : false
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const deptOptions = useMemo(
    () => flattenDepartmentOptions(buildDepartmentTree(departments)),
    [departments]
  )

  const saveMutation = useMutation({
    mutationFn: async () => {
      const normalizedDeptId = departmentId === NO_DEPT ? null : departmentId
      if (mode === 'create') {
        const payload: UserCreate = {
          email: email.trim().toLowerCase(),
          password,
          full_name: fullName.trim() || null,
          mobile: mobile.trim() || null,
          department_id: normalizedDeptId,
          is_active: isActive,
          is_superuser: actorIsSuperuser ? isSuperuser : false,
        }
        return createUser(payload)
      }

      const body: UserUpdate = {}
      if (!isProtectedEdit) {
        const nextEmail = email.trim().toLowerCase()
        if (nextEmail !== (user?.email ?? '').toLowerCase()) {
          body.email = nextEmail
        }
        const nextName = fullName.trim() || null
        if (nextName !== (user?.full_name ?? null)) {
          body.full_name = nextName
        }
        const nextMobile = mobile.trim() || null
        if (nextMobile !== (user?.mobile ?? null)) {
          body.mobile = nextMobile
        }
        if (isActive !== (user?.is_active !== false)) {
          body.is_active = isActive
        }
        if (actorIsSuperuser && isSuperuser !== Boolean(user?.is_superuser)) {
          body.is_superuser = isSuperuser
        }
      }
      if (normalizedDeptId !== (user?.department_id ?? null)) {
        body.department_id = normalizedDeptId
      }
      return updateUser(user!.id, body)
    },
    onSuccess: async (saved) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-users'
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'platform-departments'
          ),
        }),
        saved.id === actorId
          ? invalidateRbacCaches(queryClient, actorId, currentTenantId, {
              invalidateNav: true,
            })
          : Promise.resolve(),
      ])
      if (mode === 'create') {
        toast.success(
          t('rbac.users.createdToast', { name: getUserDisplayName(saved) }),
          {
            action: onCreated
              ? {
                  label: t('rbac.users.createdAssignHint'),
                  onClick: () => onCreated(saved),
                }
              : undefined,
          }
        )
      } else {
        toast.success(
          t('rbac.users.updatedToast', { name: getUserDisplayName(saved) })
        )
      }
      onClose()
    },
    onError: (err) => setErrorMsg(getRbacErrorMessage(err, t)),
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setErrorMsg(null)
        saveMutation.mutate()
      }}
      className='space-y-4'
    >
      {errorMsg && <ErrorBox message={errorMsg} />}

      {isProtectedEdit && (
        <Alert>
          <Lock className='size-4' aria-hidden='true' />
          <AlertDescription>{t('rbac.protectedLocked')}</AlertDescription>
        </Alert>
      )}

      {directorySource && (
        <DirectoryManagedNotice
          source={directorySource}
          canManageConnections={canManageConnections}
        />
      )}

      <div className='space-y-1.5'>
        <Label htmlFor='rbac-user-email'>{t('rbac.users.email')} *</Label>
        <Input
          id='rbac-user-email'
          type='email'
          required
          disabled={isProtectedEdit || Boolean(directorySource)}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder='member@example.com'
        />
      </div>

      {mode === 'create' && (
        <div className='space-y-1.5'>
          <Label htmlFor='rbac-user-pwd'>{t('rbac.users.password')} *</Label>
          <Input
            id='rbac-user-pwd'
            type='password'
            required
            minLength={8}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder='••••••••'
          />
        </div>
      )}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='rbac-user-name'>{t('rbac.users.fullName')}</Label>
          <Input
            id='rbac-user-name'
            disabled={isProtectedEdit || Boolean(directorySource)}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='rbac-user-mobile'>{t('rbac.users.mobile')}</Label>
          <Input
            id='rbac-user-mobile'
            disabled={isProtectedEdit}
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
          />
        </div>
      </div>

      <div className='space-y-1.5'>
        <Label>{t('rbac.users.colDepartment')}</Label>
        <Select
          value={departmentId}
          onValueChange={setDepartmentId}
          disabled={Boolean(directorySource)}
        >
          <SelectTrigger disabled={Boolean(directorySource)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_DEPT}>
              {t('rbac.users.unassignedDept')}
            </SelectItem>
            {deptOptions.map((dept) => (
              <SelectItem key={dept.id} value={dept.id}>
                {dept.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
          <Label htmlFor='rbac-user-active' className='text-sm font-normal'>
            {t('rbac.users.isActive')}
          </Label>
          <Switch
            id='rbac-user-active'
            disabled={isProtectedEdit}
            checked={isActive}
            onCheckedChange={setIsActive}
          />
        </div>
        {actorIsSuperuser && (
          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label htmlFor='rbac-user-super' className='text-sm font-normal'>
              {t('rbac.users.isSuperuser')}
            </Label>
            <Switch
              id='rbac-user-super'
              disabled={isProtectedEdit}
              checked={isSuperuser}
              onCheckedChange={setIsSuperuser}
            />
          </div>
        )}
      </div>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button
          type='submit'
          disabled={saveMutation.isPending}
          aria-busy={saveMutation.isPending}
        >
          {saveMutation.isPending && (
            <Loader2
              className='me-1.5 size-4 animate-spin'
              aria-hidden='true'
            />
          )}
          {t('common.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function UserRolesPostsDialog({
  user,
  onClose,
}: {
  user: UserPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <Dialog
      open={Boolean(user)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className='max-h-[90vh] sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>
            {t('rbac.users.assignTitle', {
              name: user ? getUserDisplayName(user) : '',
            })}
          </DialogTitle>
          <DialogDescription>{t('rbac.users.assignDesc')}</DialogDescription>
        </DialogHeader>
        {user && (
          <UserRolesPostsBody key={user.id} user={user} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

export function UserDirectoryDetailDialog({
  user,
  primaryDepartment,
  departmentNames,
  canManageConnections,
  onClose,
}: {
  user: UserPublic | null
  primaryDepartment: string | null
  departmentNames: Map<string, string>
  canManageConnections: boolean
  onClose: () => void
}) {
  const { t } = useI18n()
  const actorId = useAuthStore((state) => state.user?.id)
  const tenantId = useAuthStore((state) => state.tenantId)
  const detailQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      null,
      'directory-user-detail',
      user?.id ?? null
    ),
    queryFn: () => getDirectoryUserDetail(user!.id),
    enabled: Boolean(user),
    retry: false,
    staleTime: 60_000,
  })
  const secondaryDepartments = (detailQuery.data?.departments ?? []).filter(
    (source) => source.internal_id !== user?.department_id
  )
  const primaryDepartmentSources = (detailQuery.data?.departments ?? []).filter(
    (source) => source.internal_id === user?.department_id
  )

  return (
    <Dialog
      open={Boolean(user)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className='max-h-[90vh] max-w-[calc(100vw-2rem)] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('directory.userDetail')}</DialogTitle>
          <DialogDescription>
            {user ? getUserDisplayName(user) : ''} · {t('directory.readOnly')}
          </DialogDescription>
        </DialogHeader>
        {detailQuery.isLoading ? (
          <div
            role='status'
            className='py-8 text-center text-sm text-muted-foreground'
          >
            {t('directory.loading')}
          </div>
        ) : detailQuery.isError ? (
          <div className='space-y-3'>
            <ErrorBox message={t('directory.detailLoadFailed')} />
            <Button
              type='button'
              variant='outline'
              onClick={() => void detailQuery.refetch()}
              disabled={detailQuery.isFetching}
            >
              {t('common.retry')}
            </Button>
          </div>
        ) : (
          <div className='space-y-4'>
            <section className='space-y-2'>
              <h3 className='text-sm font-semibold'>
                {t('directory.primaryDepartment')}
              </h3>
              <p className='rounded-md border p-3 text-sm break-words'>
                {primaryDepartment ?? t('rbac.users.unassignedDept')}
              </p>
              {primaryDepartmentSources.map((source) => (
                <DirectorySourceCard
                  key={source.id}
                  source={source}
                  canManageConnections={canManageConnections}
                />
              ))}
            </section>
            <section className='space-y-2'>
              <h3 className='text-sm font-semibold'>
                {t('directory.secondaryDepartments')}
              </h3>
              {secondaryDepartments.length ? (
                secondaryDepartments.map((source) => (
                  <div key={source.id} className='space-y-2'>
                    <p className='text-sm break-words'>
                      {source.internal_id
                        ? (departmentNames.get(source.internal_id) ??
                          source.display_name ??
                          '—')
                        : (source.display_name ?? '—')}
                    </p>
                    <DirectorySourceCard
                      source={source}
                      canManageConnections={canManageConnections}
                    />
                  </div>
                ))
              ) : (
                <p className='text-sm text-muted-foreground'>
                  {t('directory.noMemberships')}
                </p>
              )}
            </section>
            <section className='space-y-2'>
              <h3 className='text-sm font-semibold'>
                {t('directory.sourcePosts')}
              </h3>
              {(detailQuery.data?.posts ?? []).length ? (
                detailQuery.data?.posts.map((source) => (
                  <div key={source.id} className='space-y-2'>
                    <p className='text-sm break-words'>
                      {source.display_name ?? '—'}
                    </p>
                    <DirectorySourceCard
                      source={source}
                      canManageConnections={canManageConnections}
                    />
                  </div>
                ))
              ) : (
                <p className='text-sm text-muted-foreground'>—</p>
              )}
            </section>
          </div>
        )}
        <DialogFooter>
          <Button type='button' variant='outline' onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function setsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const setA = new Set(a)
  if (setA.size !== b.length) return false
  return b.every((id) => setA.has(id))
}

function UserRolesPostsBody({
  user,
  onClose,
}: {
  user: UserPublic
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const isProtected = Boolean(user.is_protected)

  const [draftRoleIds, setDraftRoleIds] = useState<string[] | null>(null)
  const [draftPostIds, setDraftPostIds] = useState<string[] | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const allRolesQuery = useQuery({
    queryKey: synapseQueryKey(actorId, currentTenantId, null, 'rbac-all-roles'),
    queryFn: listAllRoles,
    staleTime: 60_000,
  })
  const allPostsQuery = useQuery({
    queryKey: synapseQueryKey(actorId, currentTenantId, null, 'rbac-all-posts'),
    queryFn: listAllPosts,
    staleTime: 60_000,
  })
  const userRolesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'rbac-user-roles',
      user.id
    ),
    queryFn: () => getUserRoles(user.id),
  })
  const userPostsQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      currentTenantId,
      null,
      'rbac-user-posts',
      user.id
    ),
    queryFn: () => getUserPosts(user.id),
  })

  const initialRoleIds = useMemo(
    () => (userRolesQuery.data ?? []).map((r) => r.id),
    [userRolesQuery.data]
  )
  const initialPostIds = useMemo(
    () => (userPostsQuery.data ?? []).map((p) => p.id),
    [userPostsQuery.data]
  )

  const currentRoleIds = draftRoleIds ?? initialRoleIds
  const currentPostIds = draftPostIds ?? initialPostIds
  const rolesDirty = !setsEqual(currentRoleIds, initialRoleIds)
  const postsDirty = !setsEqual(currentPostIds, initialPostIds)

  const handleSave = async () => {
    if (isProtected) return
    if (!rolesDirty && !postsDirty) {
      onClose()
      return
    }
    setSubmitting(true)
    setErrorMsg(null)

    const tasks: Array<{
      section: 'roles' | 'posts'
      promise: Promise<string[]>
    }> = []
    if (rolesDirty) {
      tasks.push({
        section: 'roles',
        promise: updateUserRoles(user.id, { role_ids: currentRoleIds }),
      })
    }
    if (postsDirty) {
      tasks.push({
        section: 'posts',
        promise: updateUserPosts(user.id, { post_ids: currentPostIds }),
      })
    }

    const settled = await Promise.allSettled(tasks.map((item) => item.promise))
    const failedDetails: string[] = []
    let rolesSaved = false
    let postsSaved = false

    settled.forEach((outcome, index) => {
      const section = tasks[index]?.section
      if (outcome.status === 'fulfilled') {
        if (section === 'roles') rolesSaved = true
        if (section === 'posts') postsSaved = true
      } else {
        failedDetails.push(getRbacErrorMessage(outcome.reason, t))
      }
    })

    if (rolesSaved) {
      setDraftRoleIds(null)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: synapseQueryKey(
            actorId,
            currentTenantId,
            null,
            'rbac-user-roles',
            user.id
          ),
        }),
        user.id === actorId
          ? invalidateRbacCaches(queryClient, actorId, currentTenantId, {
              invalidateNav: true,
            })
          : Promise.resolve(),
      ])
    }
    if (postsSaved) {
      setDraftPostIds(null)
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          actorId,
          currentTenantId,
          null,
          'rbac-user-posts',
          user.id
        ),
      })
    }

    setSubmitting(false)
    if (failedDetails.length > 0) {
      setErrorMsg(
        t('rbac.users.assignPartialError', {
          detail: failedDetails.join(' · '),
        })
      )
      return
    }

    toast.success(t('rbac.users.assignSaved'))
    onClose()
  }

  const loading =
    allRolesQuery.isLoading ||
    allPostsQuery.isLoading ||
    userRolesQuery.isLoading ||
    userPostsQuery.isLoading
  const loadError =
    allRolesQuery.error ??
    allPostsQuery.error ??
    userRolesQuery.error ??
    userPostsQuery.error

  const roleSet = new Set(currentRoleIds)
  const postSet = new Set(currentPostIds)

  return (
    <div className='space-y-4'>
      {isProtected && (
        <Alert>
          <Lock className='size-4' aria-hidden='true' />
          <AlertDescription>{t('rbac.protectedLocked')}</AlertDescription>
        </Alert>
      )}
      {errorMsg && <ErrorBox message={errorMsg} />}
      {loadError && <ErrorBox message={getRbacErrorMessage(loadError, t)} />}

      {loading ? (
        <div className='flex h-48 items-center justify-center text-sm text-muted-foreground'>
          <Loader2 className='me-2 size-4 animate-spin' aria-hidden='true' />
          {t('common.loading')}
        </div>
      ) : (
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='space-y-2'>
            <Label>{t('rbac.users.sectionRoles')}</Label>
            <ScrollArea className='h-64 rounded-lg border p-2'>
              <div className='space-y-1'>
                {(allRolesQuery.data ?? []).map((role) => {
                  const checked = roleSet.has(role.id)
                  return (
                    <label
                      key={role.id}
                      className='flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50'
                    >
                      <div className='flex min-w-0 items-center gap-2'>
                        <Checkbox
                          checked={checked}
                          disabled={isProtected}
                          onCheckedChange={(val) => {
                            const next = new Set(roleSet)
                            if (val === true) next.add(role.id)
                            else next.delete(role.id)
                            setDraftRoleIds(Array.from(next))
                          }}
                        />
                        <span className='truncate text-sm'>{role.name}</span>
                      </div>
                      <Badge
                        variant='outline'
                        className='font-mono text-[10px]'
                      >
                        {role.code}
                      </Badge>
                    </label>
                  )
                })}
              </div>
            </ScrollArea>
          </div>

          <div className='space-y-2'>
            <Label>{t('rbac.users.sectionPosts')}</Label>
            <ScrollArea className='h-64 rounded-lg border p-2'>
              <div className='space-y-1'>
                {(allPostsQuery.data ?? []).map((post) => {
                  const checked = postSet.has(post.id)
                  return (
                    <label
                      key={post.id}
                      className='flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50'
                    >
                      <div className='flex min-w-0 items-center gap-2'>
                        <Checkbox
                          checked={checked}
                          disabled={isProtected}
                          onCheckedChange={(val) => {
                            const next = new Set(postSet)
                            if (val === true) next.add(post.id)
                            else next.delete(post.id)
                            setDraftPostIds(Array.from(next))
                          }}
                        />
                        <span className='truncate text-sm'>{post.name}</span>
                      </div>
                      <Badge
                        variant='outline'
                        className='font-mono text-[10px]'
                      >
                        {post.code}
                      </Badge>
                    </label>
                  )
                })}
              </div>
            </ScrollArea>
          </div>
        </div>
      )}

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.close')}
        </Button>
        {!isProtected && (
          <Button
            type='button'
            disabled={loading || submitting}
            aria-busy={submitting}
            onClick={() => void handleSave()}
          >
            {submitting && (
              <Loader2
                className='me-1.5 size-4 animate-spin'
                aria-hidden='true'
              />
            )}
            {t('common.save')}
          </Button>
        )}
      </DialogFooter>
    </div>
  )
}

export function ResetPasswordDialog({
  user,
  onClose,
}: {
  user: UserPublic | null
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <Dialog
      open={Boolean(user)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>
            {t('rbac.users.resetPwdTitle', {
              name: user ? getUserDisplayName(user) : '',
            })}
          </DialogTitle>
          <DialogDescription>{t('rbac.users.resetPwdDesc')}</DialogDescription>
        </DialogHeader>
        {user && (
          <ResetPasswordBody key={user.id} user={user} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ResetPasswordBody({
  user,
  onClose,
}: {
  user: UserPublic
  onClose: () => void
}) {
  const { t } = useI18n()
  const [newPassword, setNewPassword] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const mutation = useMutation({
    mutationFn: () => updateUser(user.id, { password: newPassword }),
    onSuccess: () => {
      toast.success(t('rbac.users.resetPwdSuccess'))
      onClose()
    },
    onError: (err) => setErrorMsg(getRbacErrorMessage(err, t)),
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setErrorMsg(null)
        mutation.mutate()
      }}
      className='space-y-4'
    >
      {errorMsg && <ErrorBox message={errorMsg} />}

      <div className='space-y-1.5'>
        <Label htmlFor='rbac-reset-pwd'>{t('rbac.users.newPassword')} *</Label>
        <Input
          id='rbac-reset-pwd'
          type='password'
          required
          minLength={8}
          maxLength={128}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
      </div>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type='submit' disabled={mutation.isPending}>
          {mutation.isPending && (
            <Loader2
              className='me-1.5 size-4 animate-spin'
              aria-hidden='true'
            />
          )}
          {t('common.confirm')}
        </Button>
      </DialogFooter>
    </form>
  )
}

export function CsvImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [result, setResult] = useState<CsvImportResult | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const importMutation = useMutation({
    mutationFn: (file: File) => importUsersCsv(file),
    onSuccess: async (res) => {
      setResult(res)
      await queryClient.invalidateQueries({
        queryKey: synapseQueryKey(
          actorId,
          currentTenantId,
          null,
          'platform-users'
        ),
      })
    },
    onError: (err) => setErrorMsg(getRbacErrorMessage(err, t)),
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setSelectedFile(null)
          setResult(null)
          setErrorMsg(null)
        }
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{t('rbac.users.csvImportTitle')}</DialogTitle>
          <DialogDescription>{t('rbac.users.csvImportDesc')}</DialogDescription>
        </DialogHeader>

        <div className='space-y-4'>
          {errorMsg && <ErrorBox message={errorMsg} />}

          <div className='space-y-2'>
            <Label htmlFor='rbac-csv-file'>{t('rbac.users.csvPickFile')}</Label>
            <Input
              id='rbac-csv-file'
              type='file'
              accept='.csv,text/csv'
              onChange={(e) => {
                setSelectedFile(e.target.files?.[0] ?? null)
                setResult(null)
                setErrorMsg(null)
              }}
            />
          </div>

          {result && (
            <div className='space-y-3 rounded-lg border p-3'>
              <p className='text-sm font-medium'>
                {t('rbac.users.csvImportSummary', {
                  total: result.total,
                  success: result.success,
                  failed: result.failed,
                })}
              </p>
              {result.errors.length > 0 && (
                <div className='max-h-48 overflow-y-auto rounded border'>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className='w-20'>Row</TableHead>
                        <TableHead>Error</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.errors.map((errItem, idx) => (
                        <TableRow key={`${errItem.row}-${idx}`}>
                          <TableCell className='font-mono text-xs'>
                            #{errItem.row}
                          </TableCell>
                          <TableCell className='text-xs text-destructive'>
                            {errItem.error}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            onClick={() => onOpenChange(false)}
          >
            {t('common.close')}
          </Button>
          <Button
            type='button'
            disabled={!selectedFile || importMutation.isPending}
            onClick={() => {
              if (selectedFile) {
                setErrorMsg(null)
                importMutation.mutate(selectedFile)
              }
            }}
          >
            {importMutation.isPending ? (
              <Loader2
                className='me-1.5 size-4 animate-spin'
                aria-hidden='true'
              />
            ) : (
              <Upload className='me-1.5 size-4' aria-hidden='true' />
            )}
            {t('rbac.users.csvImport')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
