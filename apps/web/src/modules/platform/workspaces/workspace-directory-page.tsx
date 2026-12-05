import { useEffect, useId, useState } from 'react'
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  AlertCircle,
  Archive,
  ArrowRight,
  CheckCircle2,
  Crown,
  Eye,
  FolderOpen,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Star,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react'
import type { WorkspacePublic, WorkspaceRole } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey, workspaceQueryPrefix } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import {
  setRecentWorkspaceId,
  useContextStore,
} from '@/stores/context-store'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { MenuIcon } from '@/modules/platform/shell/icon-map'
import { WorkspaceArchiveDialog } from './workspace-archive-dialog'
import { WorkspaceFormDialog } from './workspace-form-dialog'
import {
  WORKSPACE_PAGE_SIZES,
  canArchiveWorkspace,
  canEditWorkspace,
  canRestoreWorkspace,
  formatWorkspaceTimestamp,
  getWorkspaceErrorMessage,
  type WorkspacePageSize,
  type WorkspacesSearchParams,
} from './workspace-helpers'

function RoleBadge({ role }: { role: WorkspaceRole }) {
  const { t } = useI18n()
  const Icon =
    role === 'owner'
      ? Crown
      : role === 'admin'
        ? Shield
        : role === 'viewer'
          ? Eye
          : UserIcon
  const variant = role === 'owner' ? 'default' : 'secondary'
  return (
    <Badge variant={variant} className='inline-flex items-center gap-1'>
      <Icon className='size-3 shrink-0' aria-hidden='true' />
      <span>{t(`role.${role}`)}</span>
    </Badge>
  )
}

function StatusBadge({ status }: { status: WorkspacePublic['status'] }) {
  const { t } = useI18n()
  if (status === 'archived') {
    return (
      <Badge
        variant='outline'
        className='inline-flex items-center gap-1 border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      >
        <Archive className='size-3 shrink-0' aria-hidden='true' />
        <span>{t('workspaces.badge.archivedReadOnly')}</span>
      </Badge>
    )
  }
  return (
    <Badge
      variant='outline'
      className='inline-flex items-center gap-1 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    >
      <CheckCircle2 className='size-3 shrink-0' aria-hidden='true' />
      <span>{t('common.active')}</span>
    </Badge>
  )
}

export interface WorkspaceDirectoryPageProps {
  search: WorkspacesSearchParams
}

export function WorkspaceDirectoryPage({
  search,
}: WorkspaceDirectoryPageProps) {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const actorId = useAuthStore((s) => s.user?.id)
  const tenantId = useAuthStore((s) => s.tenantId)
  const activeWorkspaceId = useContextStore((s) => s.workspaceId)
  const setWorkspaceId = useContextStore((s) => s.setWorkspaceId)
  const announce = useContextStore((s) => s.announce)

  const page = search.page ?? 1
  const pageSize: WorkspacePageSize = search.page_size ?? 20
  const includeArchived = Boolean(search.include_archived)
  const keyword = search.keyword ?? ''

  const [keywordDraft, setKeywordDraft] = useState({
    synced: keyword,
    value: keyword,
  })
  const keywordInput =
    keywordDraft.synced === keyword ? keywordDraft.value : keyword
  const setKeywordInput = (value: string) =>
    setKeywordDraft({ synced: keyword, value })
  const includeArchivedId = useId()

  const [formState, setFormState] = useState<{
    open: boolean
    mode: 'create' | 'edit'
    workspace: WorkspacePublic | null
  }>({ open: false, mode: 'create', workspace: null })

  const [archiveState, setArchiveState] = useState<{
    open: boolean
    mode: 'archive' | 'restore'
    workspace: WorkspacePublic | null
  }>({ open: false, mode: 'archive', workspace: null })

  const updateSearch = (next: Partial<WorkspacesSearchParams>) => {
    const merged: WorkspacesSearchParams = {
      keyword: next.keyword !== undefined ? next.keyword : search.keyword,
      include_archived:
        next.include_archived !== undefined
          ? next.include_archived
          : search.include_archived,
      page: next.page !== undefined ? next.page : search.page,
      page_size:
        next.page_size !== undefined ? next.page_size : search.page_size,
    }
    const clean: WorkspacesSearchParams = {}
    if (merged.keyword && merged.keyword.trim()) {
      clean.keyword = merged.keyword.trim()
    }
    if (merged.include_archived) {
      clean.include_archived = true
    }
    if (merged.page && merged.page > 1) {
      clean.page = merged.page
    }
    if (merged.page_size && merged.page_size !== 20) {
      clean.page_size = merged.page_size
    }
    void navigate({
      to: '/workspaces',
      search: clean,
      replace: true,
    })
  }

  // Debounce keyword input -> URL search params (resetting page=1)
  useEffect(() => {
    const trimmed = keywordInput.trim()
    if (trimmed === keyword) return
    const timer = window.setTimeout(() => {
      updateSearch({ keyword: trimmed || undefined, page: 1 })
    }, 280)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keywordInput, keyword])

  const queryParams = {
    page,
    page_size: pageSize,
    include_archived: includeArchived,
    keyword: keyword || undefined,
  }

  const workspacesQuery = useQuery({
    queryKey: synapseQueryKey(
      actorId,
      tenantId,
      null,
      'workspaces',
      queryParams,
    ),
    queryFn: () => listWorkspaces(queryParams),
    enabled: Boolean(actorId),
    placeholderData: keepPreviousData,
  })

  const items = workspacesQuery.data?.items ?? []
  const total = workspacesQuery.data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const hasFilters = Boolean(keyword || includeArchived)

  const handleEnterWorkspace = async (workspace: WorkspacePublic) => {
    const previousWorkspaceId = activeWorkspaceId
    setWorkspaceId(workspace.id)
    if (actorId && tenantId) {
      if (workspace.status === 'active') {
        setRecentWorkspaceId(actorId, tenantId, workspace.id)
      }
      if (previousWorkspaceId && previousWorkspaceId !== workspace.id) {
        queryClient.removeQueries({
          queryKey: workspaceQueryPrefix(actorId, tenantId, previousWorkspaceId),
        })
      }
    }
    announce(t('shell.switchedWorkspace', { name: workspace.name }))
    await navigate({
      to: '/w/$workspaceId',
      params: { workspaceId: workspace.id },
    })
  }

  const getEnterLabel = (workspace: WorkspacePublic) => {
    if (workspace.status === 'archived') {
      return t('workspaces.action.viewReadOnly')
    }
    if (workspace.id === activeWorkspaceId) {
      return t('workspaces.action.open')
    }
    return t('workspaces.action.enter')
  }

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5'>
      {/* Page Header */}
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <h1 className='text-2xl font-bold tracking-tight'>
            {t('workspaces.title')}
          </h1>
          <p className='text-sm text-muted-foreground'>
            {t('workspaces.subtitle')}
          </p>
        </div>

        <Button
          type='button'
          className='min-h-11 shrink-0 self-start sm:self-auto'
          onClick={() =>
            setFormState({ open: true, mode: 'create', workspace: null })
          }
        >
          <Plus className='me-1.5 size-4' aria-hidden='true' />
          {t('workspaces.create')}
        </Button>
      </div>

      {/* Filter Bar */}
      <Card>
        <CardContent className='flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between'>
          <div className='relative flex-1'>
            <Search
              className='pointer-events-none absolute inset-s-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground'
              aria-hidden='true'
            />
            <Input
              type='search'
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              placeholder={t('workspaces.searchPlaceholder')}
              aria-label={t('workspaces.searchPlaceholder')}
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

          <div className='flex flex-wrap items-center justify-between gap-3 sm:justify-end'>
            <div className='flex items-start gap-2.5'>
              <Switch
                id={includeArchivedId}
                checked={includeArchived}
                onCheckedChange={(checked) =>
                  updateSearch({
                    include_archived: checked ? true : undefined,
                    page: 1,
                  })
                }
                className='mt-0.5'
              />
              <div className='space-y-0.5'>
                <Label
                  htmlFor={includeArchivedId}
                  className='cursor-pointer text-sm leading-none font-medium'
                >
                  {t('workspaces.includeArchived')}
                </Label>
                <p className='text-xs text-muted-foreground'>
                  {t('workspaces.includeArchivedHint')}
                </p>
              </div>
            </div>

            <Button
              type='button'
              variant='outline'
              size='icon'
              className='min-h-11 min-w-11 shrink-0'
              aria-label={t('common.refresh')}
              disabled={workspacesQuery.isFetching}
              onClick={() => void workspacesQuery.refetch()}
            >
              <RefreshCw
                className={`size-4 ${workspacesQuery.isFetching ? 'animate-spin' : ''}`}
                aria-hidden='true'
              />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Error State */}
      {workspacesQuery.isError && (
        <Alert variant='destructive' role='alert'>
          <AlertCircle className='size-4' aria-hidden='true' />
          <AlertDescription className='flex flex-wrap items-center justify-between gap-3'>
            <span>
              {t('workspaces.error.loadFailed')}:{' '}
              {getWorkspaceErrorMessage(workspacesQuery.error, t)}
            </span>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='min-h-10'
              onClick={() => void workspacesQuery.refetch()}
            >
              <RefreshCw className='me-1.5 size-3.5' aria-hidden='true' />
              {t('common.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Loading Skeleton */}
      {workspacesQuery.isLoading ? (
        <Card>
          <CardContent className='space-y-3 p-4'>
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className='flex items-center justify-between gap-4 py-2'
              >
                <div className='flex items-center gap-3'>
                  <Skeleton className='size-10 rounded-md' />
                  <div className='space-y-2'>
                    <Skeleton className='h-4 w-40' />
                    <Skeleton className='h-3 w-28' />
                  </div>
                </div>
                <Skeleton className='hidden h-8 w-44 sm:block' />
              </div>
            ))}
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        /* Empty States */
        <Card>
          <CardContent className='flex flex-col items-center justify-center gap-3 px-6 py-12 text-center'>
            <div className='flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground'>
              {hasFilters ? (
                <FolderOpen className='size-6' aria-hidden='true' />
              ) : (
                <Layers className='size-6' aria-hidden='true' />
              )}
            </div>
            <div className='max-w-md space-y-1'>
              <h2 className='text-base font-semibold'>
                {hasFilters
                  ? t('workspaces.empty.filteredTitle')
                  : t('workspaces.empty.noneTitle')}
              </h2>
              <p className='text-sm text-muted-foreground'>
                {hasFilters
                  ? t('workspaces.empty.filteredDesc')
                  : t('workspaces.empty.noneDesc')}
              </p>
            </div>
            <div className='mt-2 flex flex-wrap justify-center gap-2'>
              {hasFilters ? (
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-11'
                  onClick={() => {
                    setKeywordInput('')
                    updateSearch({
                      keyword: undefined,
                      include_archived: undefined,
                      page: 1,
                    })
                  }}
                >
                  {t('workspaces.empty.resetFilters')}
                </Button>
              ) : (
                <Button
                  type='button'
                  className='min-h-11'
                  onClick={() =>
                    setFormState({ open: true, mode: 'create', workspace: null })
                  }
                >
                  <Plus className='me-1.5 size-4' aria-hidden='true' />
                  {t('workspaces.create')}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Table (>= md) */}
          <Card
            className={`hidden md:block ${workspacesQuery.isPlaceholderData ? 'opacity-70 transition-opacity' : ''}`}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('workspaces.col.workspace')}</TableHead>
                  <TableHead>{t('workspaces.col.status')}</TableHead>
                  <TableHead>{t('workspaces.col.myRole')}</TableHead>
                  <TableHead>{t('workspaces.col.stats')}</TableHead>
                  <TableHead>{t('workspaces.col.updatedAt')}</TableHead>
                  <TableHead className='text-end'>
                    {t('workspaces.col.actions')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((ws) => {
                  const isCurrent = ws.id === activeWorkspaceId
                  const editable = canEditWorkspace(ws)
                  const archivable = canArchiveWorkspace(ws)
                  const restorable = canRestoreWorkspace(ws)
                  return (
                    <TableRow key={ws.id}>
                      <TableCell className='max-w-xs whitespace-normal'>
                        <div className='flex items-start gap-3 py-1'>
                          <div className='flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/50 text-foreground'>
                            <MenuIcon
                              name={ws.icon ?? 'lucide:layers'}
                              className='size-4'
                            />
                          </div>
                          <div className='min-w-0 flex-1'>
                            <div className='flex flex-wrap items-center gap-1.5'>
                              <span className='truncate font-medium'>
                                {ws.name}
                              </span>
                              {ws.is_default && (
                                <Badge
                                  variant='secondary'
                                  className='inline-flex items-center gap-0.5 text-[10px]'
                                >
                                  <Star
                                    className='size-2.5 fill-amber-400 text-amber-500'
                                    aria-hidden='true'
                                  />
                                  {t('common.default')}
                                </Badge>
                              )}
                              {isCurrent && (
                                <Badge variant='outline' className='text-[10px]'>
                                  {t('workspaces.badge.current')}
                                </Badge>
                              )}
                            </div>
                            <p className='truncate font-mono text-xs text-muted-foreground'>
                              {ws.slug}
                            </p>
                            {ws.description && (
                              <p className='mt-0.5 line-clamp-1 text-xs text-muted-foreground'>
                                {ws.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <StatusBadge status={ws.status} />
                      </TableCell>

                      <TableCell>
                        <RoleBadge role={ws.my_role} />
                      </TableCell>

                      <TableCell>
                        <div className='flex flex-col gap-1 text-xs'>
                          <Link
                            to='/workspaces/$workspaceId/members'
                            params={{ workspaceId: ws.id }}
                            className='inline-flex items-center gap-1 font-medium text-primary hover:underline'
                          >
                            <Users className='size-3.5' aria-hidden='true' />
                            <span>
                              {t('workspaces.stats.members', {
                                count: ws.member_count ?? 0,
                              })}
                            </span>
                          </Link>
                          {ws.item_count !== null &&
                            ws.item_count !== undefined && (
                              <span className='text-muted-foreground'>
                                {t('workspaces.stats.items', {
                                  count: ws.item_count,
                                })}
                              </span>
                            )}
                        </div>
                      </TableCell>

                      <TableCell className='text-xs text-muted-foreground'>
                        {formatWorkspaceTimestamp(ws.updated_at, locale)}
                      </TableCell>

                      <TableCell className='text-end'>
                        <div className='flex flex-wrap items-center justify-end gap-1.5'>
                          <Button
                            type='button'
                            size='sm'
                            variant={
                              ws.status === 'archived' ? 'outline' : 'default'
                            }
                            onClick={() => void handleEnterWorkspace(ws)}
                          >
                            <span>{getEnterLabel(ws)}</span>
                            <ArrowRight
                              className='ms-1 size-3.5'
                              aria-hidden='true'
                            />
                          </Button>

                          <Button asChild size='sm' variant='outline'>
                            <Link
                              to='/workspaces/$workspaceId/members'
                              params={{ workspaceId: ws.id }}
                            >
                              <Users
                                className='me-1 size-3.5'
                                aria-hidden='true'
                              />
                              {t('workspaces.action.members')}
                            </Link>
                          </Button>

                          {editable && (
                            <Button
                              type='button'
                              size='sm'
                              variant='ghost'
                              onClick={() =>
                                setFormState({
                                  open: true,
                                  mode: 'edit',
                                  workspace: ws,
                                })
                              }
                            >
                              <Pencil
                                className='me-1 size-3.5'
                                aria-hidden='true'
                              />
                              {t('workspaces.action.edit')}
                            </Button>
                          )}

                          {archivable && (
                            <Button
                              type='button'
                              size='sm'
                              variant='ghost'
                              className='text-amber-700 hover:text-amber-800 dark:text-amber-400'
                              onClick={() =>
                                setArchiveState({
                                  open: true,
                                  mode: 'archive',
                                  workspace: ws,
                                })
                              }
                            >
                              <Archive
                                className='me-1 size-3.5'
                                aria-hidden='true'
                              />
                              {t('workspaces.action.archive')}
                            </Button>
                          )}

                          {restorable && (
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              onClick={() =>
                                setArchiveState({
                                  open: true,
                                  mode: 'restore',
                                  workspace: ws,
                                })
                              }
                            >
                              <RotateCcw
                                className='me-1 size-3.5'
                                aria-hidden='true'
                              />
                              {t('workspaces.action.restore')}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile Stacked Cards (< md, zero horizontal overflow at 390px, >= 44px touch targets) */}
          <div
            className={`space-y-3 md:hidden ${workspacesQuery.isPlaceholderData ? 'opacity-70 transition-opacity' : ''}`}
          >
            {items.map((ws) => {
              const isCurrent = ws.id === activeWorkspaceId
              const editable = canEditWorkspace(ws)
              const archivable = canArchiveWorkspace(ws)
              const restorable = canRestoreWorkspace(ws)
              return (
                <Card key={ws.id} className='overflow-hidden'>
                  <CardContent className='space-y-3 p-4'>
                    <div className='flex items-start gap-3'>
                      <div className='flex size-10 shrink-0 items-center justify-center rounded-md border bg-muted/50'>
                        <MenuIcon
                          name={ws.icon ?? 'lucide:layers'}
                          className='size-5'
                        />
                      </div>
                      <div className='min-w-0 flex-1'>
                        <div className='flex flex-wrap items-center gap-1.5'>
                          <h2 className='truncate text-base font-semibold'>
                            {ws.name}
                          </h2>
                          {ws.is_default && (
                            <Badge
                              variant='secondary'
                              className='inline-flex items-center gap-0.5 text-[10px]'
                            >
                              <Star
                                className='size-2.5 fill-amber-400 text-amber-500'
                                aria-hidden='true'
                              />
                              {t('common.default')}
                            </Badge>
                          )}
                          {isCurrent && (
                            <Badge variant='outline' className='text-[10px]'>
                              {t('workspaces.badge.current')}
                            </Badge>
                          )}
                        </div>
                        <p className='truncate font-mono text-xs text-muted-foreground'>
                          {ws.slug}
                        </p>
                      </div>
                    </div>

                    {ws.description && (
                      <p className='line-clamp-2 text-xs text-muted-foreground'>
                        {ws.description}
                      </p>
                    )}

                    <div className='flex flex-wrap items-center gap-2'>
                      <StatusBadge status={ws.status} />
                      <RoleBadge role={ws.my_role} />
                    </div>

                    <div className='flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground'>
                      <div className='flex flex-wrap items-center gap-3'>
                        <Link
                          to='/workspaces/$workspaceId/members'
                          params={{ workspaceId: ws.id }}
                          className='inline-flex items-center gap-1 font-medium text-primary hover:underline'
                        >
                          <Users className='size-3.5' aria-hidden='true' />
                          <span>
                            {t('workspaces.stats.members', {
                              count: ws.member_count ?? 0,
                            })}
                          </span>
                        </Link>
                        {ws.item_count !== null &&
                          ws.item_count !== undefined && (
                            <span>
                              {t('workspaces.stats.items', {
                                count: ws.item_count,
                              })}
                            </span>
                          )}
                      </div>
                      <span>
                        {formatWorkspaceTimestamp(ws.updated_at, locale)}
                      </span>
                    </div>

                    <div className='grid grid-cols-2 gap-2 pt-1'>
                      <Button
                        type='button'
                        variant={
                          ws.status === 'archived' ? 'outline' : 'default'
                        }
                        className='min-h-11 w-full'
                        onClick={() => void handleEnterWorkspace(ws)}
                      >
                        <span className='truncate'>{getEnterLabel(ws)}</span>
                        <ArrowRight
                          className='ms-1 size-4 shrink-0'
                          aria-hidden='true'
                        />
                      </Button>

                      <Button
                        asChild
                        variant='outline'
                        className='min-h-11 w-full'
                      >
                        <Link
                          to='/workspaces/$workspaceId/members'
                          params={{ workspaceId: ws.id }}
                        >
                          <Users
                            className='me-1.5 size-4 shrink-0'
                            aria-hidden='true'
                          />
                          <span className='truncate'>
                            {t('workspaces.action.members')}
                          </span>
                        </Link>
                      </Button>

                      {editable && (
                        <Button
                          type='button'
                          variant='outline'
                          className='min-h-11 w-full'
                          onClick={() =>
                            setFormState({
                              open: true,
                              mode: 'edit',
                              workspace: ws,
                            })
                          }
                        >
                          <Pencil
                            className='me-1.5 size-4 shrink-0'
                            aria-hidden='true'
                          />
                          <span className='truncate'>
                            {t('workspaces.action.edit')}
                          </span>
                        </Button>
                      )}

                      {archivable && (
                        <Button
                          type='button'
                          variant='outline'
                          className='min-h-11 w-full text-amber-700 dark:text-amber-400'
                          onClick={() =>
                            setArchiveState({
                              open: true,
                              mode: 'archive',
                              workspace: ws,
                            })
                          }
                        >
                          <Archive
                            className='me-1.5 size-4 shrink-0'
                            aria-hidden='true'
                          />
                          <span className='truncate'>
                            {t('workspaces.action.archive')}
                          </span>
                        </Button>
                      )}

                      {restorable && (
                        <Button
                          type='button'
                          variant='outline'
                          className='col-span-2 min-h-11 w-full'
                          onClick={() =>
                            setArchiveState({
                              open: true,
                              mode: 'restore',
                              workspace: ws,
                            })
                          }
                        >
                          <RotateCcw
                            className='me-1.5 size-4 shrink-0'
                            aria-hidden='true'
                          />
                          <span>{t('workspaces.action.restore')}</span>
                        </Button>
                      )}
                    </div>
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

      {/* Dialogs */}
      <WorkspaceFormDialog
        open={formState.open}
        mode={formState.mode}
        workspace={formState.workspace}
        onOpenChange={(open) => setFormState((prev) => ({ ...prev, open }))}
        onEnterWorkspace={(created) => void handleEnterWorkspace(created)}
      />

      <WorkspaceArchiveDialog
        open={archiveState.open}
        mode={archiveState.mode}
        workspace={archiveState.workspace}
        onOpenChange={(open) => setArchiveState((prev) => ({ ...prev, open }))}
      />
    </div>
  )
}
