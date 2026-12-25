import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Building2,
  Files,
  Layers,
  LogIn,
  RefreshCw,
  Shield,
  Users,
} from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { useI18n } from '@/lib/i18n'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { hasPermission, useContextStore } from '@/stores/context-store'
import { isModuleEnabled } from '@/modules/registry'
import { getDashboardAnalytics } from '@/modules/platform/api/dashboard'
import { getWorkspace } from '@/modules/platform/api/workspaces'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

export function DashboardPage() {
  const { t } = useI18n()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const tenants = useContextStore((s) => s.tenants)
  const activeWorkspaceId = useContextStore((s) => s.workspaceId)
  const permissions = useContextStore((s) => s.permissions)

  const currentTenant =
    tenants.find((item) => item.is_current) ??
    tenants.find((item) => item.tenant.id === tenantId)

  const canViewAnalytics = hasPermission(
    permissions,
    'dashboard:view',
    Boolean(user?.is_superuser),
  )
  // Query A: Active Workspace Summary (independent failure domain)
  const workspaceSummaryQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      activeWorkspaceId,
      'dashboard-workspace-summary',
    ),
    queryFn: () => getWorkspace(activeWorkspaceId!, { sendHeader: true }),
    enabled: Boolean(user?.id && activeWorkspaceId),
    retry: false,
  })

  const hasItemsEntitlement =
    workspaceSummaryQuery.data?.item_count !== null &&
    workspaceSummaryQuery.data?.item_count !== undefined
  const canOpenItems =
    isModuleEnabled('items') &&
    hasPermission(
      permissions,
      'business:item:list',
      Boolean(user?.is_superuser),
    ) &&
    hasItemsEntitlement

  // Query B: Tenant Analytics (independent failure domain, gated by dashboard:view)
  const analyticsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      null,
      'dashboard-analytics',
    ),
    queryFn: getDashboardAnalytics,
    enabled: Boolean(user?.id && tenantId && canViewAnalytics),
    retry: false,
  })

  const analytics = analyticsQuery.data
  const hourlyMax = Math.max(
    0,
    ...(analytics?.hourly_trends ?? []).map((row) =>
      Math.max(row.login_count, row.operation_count),
    ),
  )
  const monthlyMax = Math.max(
    0,
    ...(analytics?.monthly_visits ?? []).map((row) => row.count),
  )

  return (
    <div className='space-y-6'>
      {/* Context Header */}
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='space-y-1'>
          <h1 className='text-2xl font-semibold tracking-tight'>
            {t('dashboard.title')}
          </h1>
          <div className='flex flex-wrap items-center gap-2 text-sm text-muted-foreground'>
            {currentTenant && (
              <span className='inline-flex items-center gap-1'>
                <Building2 className='size-4' aria-hidden='true' />
                {currentTenant.tenant.name}
              </span>
            )}
            {workspaceSummaryQuery.data && (
              <>
                <span aria-hidden='true'>·</span>
                <span className='inline-flex items-center gap-1'>
                  <Layers className='size-4' aria-hidden='true' />
                  {workspaceSummaryQuery.data.name}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Section A: Active Workspace Summary */}
      <section aria-labelledby='workspace-summary-heading' className='space-y-3'>
        <h2
          id='workspace-summary-heading'
          className='text-sm font-medium text-muted-foreground'
        >
          {t('dashboard.workspaceSummary')}
        </h2>

        {!activeWorkspaceId ? (
          <Card>
            <CardHeader>
              <CardTitle className='text-base'>
                {t('dashboard.noWorkspaceTitle')}
              </CardTitle>
              <CardDescription>{t('dashboard.noWorkspaceDesc')}</CardDescription>
            </CardHeader>
          </Card>
        ) : workspaceSummaryQuery.isLoading ? (
          <Card>
            <CardContent className='grid grid-cols-2 gap-4 pt-6'>
              <Skeleton className='h-14 w-full' />
              <Skeleton className='h-14 w-full' />
            </CardContent>
          </Card>
        ) : workspaceSummaryQuery.isError ? (
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
              <span>
                {workspaceSummaryQuery.error instanceof ApiError
                  ? workspaceSummaryQuery.error.message
                  : t('common.retry')}
              </span>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => void workspaceSummaryQuery.refetch()}
              >
                <RefreshCw className='me-1.5 size-3.5' aria-hidden='true' />
                {t('common.retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : workspaceSummaryQuery.data ? (
          <Card>
            <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-3'>
              <div className='space-y-1'>
                <div className='flex flex-wrap items-center gap-2'>
                  <CardTitle className='text-lg'>
                    {workspaceSummaryQuery.data.name}
                  </CardTitle>
                  <Badge
                    variant={
                      workspaceSummaryQuery.data.status === 'archived'
                        ? 'destructive'
                        : 'secondary'
                    }
                  >
                    {workspaceSummaryQuery.data.status === 'archived'
                      ? t('common.archived')
                      : t('common.active')}
                  </Badge>
                  <Badge variant='outline'>
                    {t(`role.${workspaceSummaryQuery.data.my_role}`)}
                  </Badge>
                </div>
                <CardDescription>
                  {workspaceSummaryQuery.data.description ||
                    workspaceSummaryQuery.data.slug}
                </CardDescription>
              </div>

              {canOpenItems && (
                <Button asChild className='h-10'>
                  <Link
                    to='/w/$workspaceId/items'
                    params={{ workspaceId: workspaceSummaryQuery.data.id }}
                  >
                    {t('dashboard.openItems')}
                    <ArrowRight className='ms-1.5 size-4' aria-hidden='true' />
                  </Link>
                </Button>
              )}
            </CardHeader>

            <CardContent className='grid grid-cols-2 gap-3 px-4 sm:gap-4 sm:px-6'>
              <div className='rounded-lg border p-3.5'>
                <p className='text-xs text-muted-foreground'>
                  {t('dashboard.members')}
                </p>
                <p className='mt-1 text-2xl font-semibold'>
                  {workspaceSummaryQuery.data.member_count ?? 0}
                </p>
              </div>

              {workspaceSummaryQuery.data.item_count !== null &&
                workspaceSummaryQuery.data.item_count !== undefined && (
                  <div className='rounded-lg border p-3.5'>
                    <p className='text-xs text-muted-foreground'>
                      {t('dashboard.items')}
                    </p>
                    <p className='mt-1 text-2xl font-semibold'>
                      {workspaceSummaryQuery.data.item_count}
                    </p>
                  </div>
                )}
            </CardContent>
          </Card>
        ) : null}
      </section>

      {/* Section B: Tenant Analytics (gated by dashboard:view) */}
      <section aria-labelledby='tenant-analytics-heading' className='space-y-3'>
        <h2
          id='tenant-analytics-heading'
          className='text-sm font-medium text-muted-foreground'
        >
          {t('dashboard.analyticsTitle')}
        </h2>

        {!canViewAnalytics ? (
          <Card>
            <CardContent className='flex items-center gap-3 pt-6 text-sm text-muted-foreground'>
              <Shield className='size-4 shrink-0' aria-hidden='true' />
              <span>{t('dashboard.analyticsNoPerm')}</span>
            </CardContent>
          </Card>
        ) : analyticsQuery.isLoading ? (
          <div className='grid grid-cols-2 gap-3 @3xl/content:grid-cols-4'>
            <Skeleton className='h-28 w-full' />
            <Skeleton className='h-28 w-full' />
            <Skeleton className='h-28 w-full' />
            <Skeleton className='h-28 w-full' />
          </div>
        ) : analyticsQuery.isError ? (
          <Alert variant='destructive' role='alert'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
              <span>
                {analyticsQuery.error instanceof ApiError
                  ? analyticsQuery.error.message
                  : t('common.retry')}
              </span>
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => void analyticsQuery.refetch()}
              >
                <RefreshCw className='me-1.5 size-3.5' aria-hidden='true' />
                {t('common.retry')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : analytics ? (
          <div className='space-y-4'>
            {/* 4 Responsive KPI Cards */}
            <div className='grid grid-cols-2 gap-3 @3xl/content:grid-cols-4 [&_[data-slot=card]]:gap-2 [&_[data-slot=card]]:py-4 [&_[data-slot=card-content]]:px-4 [&_[data-slot=card-header]]:px-4'>
              <Card>
                <CardHeader className='flex flex-row items-center justify-between pb-2'>
                  <CardTitle className='text-sm font-medium'>
                    {t('dashboard.kpi.users')}
                  </CardTitle>
                  <Users
                    className='size-4 text-muted-foreground'
                    aria-hidden='true'
                  />
                </CardHeader>
                <CardContent>
                  <div className='text-2xl font-bold'>
                    {analytics.overview.user_total}
                  </div>
                  <p className='text-xs text-muted-foreground'>
                    {t('dashboard.kpi.usersSub', {
                      count: analytics.overview.user_count,
                    })}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className='flex flex-row items-center justify-between pb-2'>
                  <CardTitle className='text-sm font-medium'>
                    {t('dashboard.kpi.logins')}
                  </CardTitle>
                  <LogIn
                    className='size-4 text-muted-foreground'
                    aria-hidden='true'
                  />
                </CardHeader>
                <CardContent>
                  <div className='text-2xl font-bold'>
                    {analytics.overview.login_total}
                  </div>
                  <p className='text-xs text-muted-foreground'>
                    {t('dashboard.kpi.loginsSub', {
                      count: analytics.overview.login_count,
                    })}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className='flex flex-row items-center justify-between pb-2'>
                  <CardTitle className='text-sm font-medium'>
                    {t('dashboard.kpi.files')}
                  </CardTitle>
                  <Files
                    className='size-4 text-muted-foreground'
                    aria-hidden='true'
                  />
                </CardHeader>
                <CardContent>
                  <div className='text-2xl font-bold'>
                    {analytics.overview.file_total}
                  </div>
                  <p className='text-xs text-muted-foreground'>
                    {t('dashboard.kpi.filesSub', {
                      count: analytics.overview.file_count,
                    })}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className='flex flex-row items-center justify-between pb-2'>
                  <CardTitle className='text-sm font-medium'>
                    {t('dashboard.kpi.operations')}
                  </CardTitle>
                  <Activity
                    className='size-4 text-muted-foreground'
                    aria-hidden='true'
                  />
                </CardHeader>
                <CardContent>
                  <div className='text-2xl font-bold'>
                    {analytics.overview.operation_total}
                  </div>
                  <p className='text-xs text-muted-foreground'>
                    {t('dashboard.kpi.operationsSub', {
                      count: analytics.overview.operation_count,
                    })}
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Real-Data Charts (explicit empty state when all values are 0) */}
            <div className='grid gap-4 lg:grid-cols-2'>
              <Card>
                <CardHeader>
                  <CardTitle className='text-base'>
                    {t('dashboard.chart.hourly')}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {hourlyMax === 0 ? (
                    <p className='py-10 text-center text-sm text-muted-foreground'>
                      {t('dashboard.chart.empty')}
                    </p>
                  ) : (
                    <div className='flex h-44 items-end gap-1 pt-4'>
                      {analytics.hourly_trends.map((point, index) => (
                        <div
                          key={point.hour}
                          className='flex min-w-0 flex-1 flex-col items-center gap-1'
                          title={`${point.hour}: ${point.login_count} / ${point.operation_count}`}
                        >
                          <div className='flex h-32 w-full items-end justify-center gap-0.5'>
                            <div
                              className='w-1/2 rounded-t bg-primary'
                              style={{
                                height: `${Math.max(
                                  point.login_count > 0 ? 6 : 0,
                                  (point.login_count / hourlyMax) * 100,
                                )}%`,
                              }}
                            />
                            <div
                              className='w-1/2 rounded-t bg-primary/40'
                              style={{
                                height: `${Math.max(
                                  point.operation_count > 0 ? 6 : 0,
                                  (point.operation_count / hourlyMax) * 100,
                                )}%`,
                              }}
                            />
                          </div>
                          <span
                            className={`truncate text-xs text-muted-foreground ${
                              index % 3 === 0 ? '' : 'invisible @4xl/content:visible'
                            }`}
                          >
                            {point.hour.replace(':00', '')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className='text-base'>
                    {t('dashboard.chart.monthly')}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {monthlyMax === 0 ? (
                    <p className='py-10 text-center text-sm text-muted-foreground'>
                      {t('dashboard.chart.empty')}
                    </p>
                  ) : (
                    <div className='flex h-44 items-end gap-1.5 pt-4'>
                      {analytics.monthly_visits.map((point) => (
                        <div
                          key={point.month}
                          className='flex min-w-0 flex-1 flex-col items-center gap-1'
                          title={`${point.month}: ${point.count}`}
                        >
                          <div className='flex h-32 w-full items-end justify-center'>
                            <div
                              className='w-full max-w-6 rounded-t bg-primary'
                              style={{
                                height: `${Math.max(
                                  point.count > 0 ? 6 : 0,
                                  (point.count / monthlyMax) * 100,
                                )}%`,
                              }}
                            />
                          </div>
                          <span className='truncate text-[10px] text-muted-foreground'>
                            {point.month}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className='text-base'>
                    {t('dashboard.chart.sources')}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {analytics.login_sources.length === 0 ? (
                    <p className='py-6 text-center text-sm text-muted-foreground'>
                      {t('dashboard.chart.empty')}
                    </p>
                  ) : (
                    <ul className='space-y-2.5'>
                      {analytics.login_sources.map((row) => (
                        <li
                          key={row.name}
                          className='flex items-center justify-between text-sm'
                        >
                          <span>{row.name}</span>
                          <Badge variant='secondary'>{row.value}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className='text-base'>
                    {t('dashboard.chart.modules')}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {analytics.module_distribution.length === 0 ? (
                    <p className='py-6 text-center text-sm text-muted-foreground'>
                      {t('dashboard.chart.empty')}
                    </p>
                  ) : (
                    <ul className='space-y-2.5'>
                      {analytics.module_distribution.map((row) => (
                        <li
                          key={row.name}
                          className='flex items-center justify-between text-sm'
                        >
                          <span>{row.name}</span>
                          <Badge variant='secondary'>{row.value}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  )
}
