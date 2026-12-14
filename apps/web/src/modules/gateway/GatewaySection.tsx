import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { gatewayApi } from '@/modules/gateway/api/gateway'
import { useI18n } from '@/modules/gateway/lib/i18n'
import { AlertsPage } from '@/modules/gateway/pages/AlertsPage'
import { GatewayPage } from '@/modules/gateway/pages/GatewayPage'
import { MaskingPage } from '@/modules/gateway/pages/MaskingPage'
import { ProvidersPage } from '@/modules/gateway/pages/ProvidersPage'
import { RoutingGroupsPage } from '@/modules/gateway/pages/RoutingGroupsPage'
import { UsagePage } from '@/modules/gateway/pages/UsagePage'
import { listWorkspaces } from '@/modules/platform/api/workspaces'
import { useAuthStore } from '@/stores/auth-store'

export type GatewaySectionKind =
  | 'providers'
  | 'groups'
  | 'keys'
  | 'usage'
  | 'masking'
  | 'alerts'

export function GatewaySection({ section }: { section: GatewaySectionKind }) {
  const { locale } = useI18n()
  const zh = locale === 'zh'
  const queryClient = useQueryClient()
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const actorUserId = user?.id ?? 'anonymous'
  const keyPrefix = ['synapse', actorUserId, tenantId ?? 'global', 'tenant', 'gateway'] as const

  const overviewQuery = useQuery({
    queryKey: [...keyPrefix, 'overview'],
    queryFn: () => gatewayApi.getOverview(),
    retry: 1,
  })

  const providersQuery = useQuery({
    queryKey: [...keyPrefix, 'providers'],
    queryFn: () => gatewayApi.listProviders(),
    enabled: section === 'providers' || section === 'groups' || section === 'usage',
    retry: 1,
  })

  const vendorCatalogQuery = useQuery({
    queryKey: [...keyPrefix, 'vendor-catalog'],
    queryFn: () => gatewayApi.getVendorCatalog(),
    enabled: section === 'providers',
    retry: 1,
    staleTime: 5 * 60 * 1000,
  })

  const groupsQuery = useQuery({
    queryKey: [...keyPrefix, 'groups'],
    queryFn: () => gatewayApi.listGroups(),
    enabled: section === 'groups' || section === 'keys',
    retry: 1,
  })

  const keysQuery = useQuery({
    queryKey: [...keyPrefix, 'keys'],
    queryFn: () => gatewayApi.listKeys(),
    enabled: section === 'keys',
    retry: 1,
  })

  const workspacesQuery = useQuery({
    queryKey: ['synapse', actorUserId, tenantId ?? 'global', 'tenant', 'workspaces', 'gateway-picker'],
    queryFn: () => listWorkspaces({ page: 1, page_size: 100 }),
    enabled: section === 'keys',
    retry: 1,
  })

  const maskingConfigQuery = useQuery({
    queryKey: [...keyPrefix, 'masking-config'],
    queryFn: () => gatewayApi.getMaskingConfig(),
    enabled: section === 'masking',
    retry: 1,
  })

  const maskingRulesQuery = useQuery({
    queryKey: [...keyPrefix, 'masking-rules'],
    queryFn: () => gatewayApi.listMaskingRules(),
    enabled: section === 'masking',
    retry: 1,
  })

  const alertConfigQuery = useQuery({
    queryKey: [...keyPrefix, 'alert-config'],
    queryFn: () => gatewayApi.getAlertConfig(),
    enabled: section === 'alerts',
    retry: 1,
  })

  const alertLogsQuery = useQuery({
    queryKey: [...keyPrefix, 'alert-logs'],
    queryFn: () => gatewayApi.listAlertLogs(50),
    enabled: section === 'alerts',
    retry: 1,
  })

  async function refreshAll() {
    await queryClient.invalidateQueries({ queryKey: keyPrefix })
  }

  const activeError =
    (section === 'providers' && providersQuery.error) ||
    (section === 'groups' && (groupsQuery.error || providersQuery.error)) ||
    (section === 'keys' && (keysQuery.error || groupsQuery.error)) ||
    (section === 'usage' && providersQuery.error) ||
    (section === 'masking' && (maskingConfigQuery.error || maskingRulesQuery.error)) ||
    (section === 'alerts' && (alertConfigQuery.error || alertLogsQuery.error)) ||
    overviewQuery.error

  const isLoading =
    (section === 'providers' && providersQuery.isLoading) ||
    (section === 'groups' && (groupsQuery.isLoading || providersQuery.isLoading)) ||
    (section === 'keys' && (keysQuery.isLoading || groupsQuery.isLoading)) ||
    (section === 'masking' && (maskingConfigQuery.isLoading || maskingRulesQuery.isLoading)) ||
    (section === 'alerts' && (alertConfigQuery.isLoading || alertLogsQuery.isLoading))

  const overview = overviewQuery.data
  const workspaceOptions = (workspacesQuery.data?.items ?? []).map((ws) => ({
    id: ws.id,
    name: ws.name,
  }))

  return (
    <div className="@container/gateway mx-auto w-full max-w-[1400px] space-y-4">
      {overview && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/60 px-3.5 py-2 text-[12px]">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: 'var(--status-green)' }}
            />
            <span className="font-medium text-foreground">
              {zh ? '模型网关在线' : 'Model Gateway Online'}
            </span>
            <Badge variant="outline" className="font-mono text-[11px]">
              {overview.gateway_mode === 'proxy'
                ? zh
                  ? '独立微服务代理模式 (proxy)'
                  : 'Standalone Proxy Mode'
                : zh
                  ? '内嵌模式 (embedded)'
                  : 'Embedded Mode'}
            </Badge>
            <code className="hidden max-w-full rounded bg-secondary px-1.5 py-0.5 font-mono text-xs wrap-anywhere text-muted-foreground sm:inline">
              {overview.gateway_data_plane_url}
            </code>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span>
              {zh ? '供应商' : 'Providers'}:{' '}
              <strong className="text-foreground">{overview.providers_enabled}</strong>/
              {overview.providers_total}
            </span>
            <span>
              {zh ? '路由组' : 'Groups'}:{' '}
              <strong className="text-foreground">{overview.groups_total}</strong>
            </span>
            <span>
              {zh ? '总请求' : 'Requests'}:{' '}
              <strong className="text-foreground">{overview.requests_total}</strong>
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[12px]"
              onClick={() => void refreshAll()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {zh ? '刷新' : 'Refresh'}
            </Button>
          </div>
        </div>
      )}

      {activeError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-[13px] text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>
              {activeError instanceof Error
                ? activeError.message
                : zh
                  ? '无法连接模型网关服务，请确认独立网关进程已启动。'
                  : 'Unable to reach Model Gateway service.'}
            </span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void refreshAll()}>
            <RefreshCw className="h-3.5 w-3.5" />
            {zh ? '重试' : 'Retry'}
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <>
          {section === 'providers' && (
            <ProvidersPage
              providers={providersQuery.data ?? []}
              vendorCatalog={vendorCatalogQuery.data}
              catalogFallbackActive={vendorCatalogQuery.isError}
              onRefresh={refreshAll}
            />
          )}
          {section === 'groups' && (
            <RoutingGroupsPage
              groups={groupsQuery.data ?? []}
              providers={providersQuery.data ?? []}
              onRefresh={refreshAll}
            />
          )}
          {section === 'keys' && (
            <GatewayPage
              apiKeys={keysQuery.data ?? []}
              groups={groupsQuery.data ?? []}
              dataPlaneUrl={overview?.gateway_data_plane_url}
              workspaces={workspaceOptions}
              onRefresh={refreshAll}
            />
          )}
          {section === 'usage' && (
            <UsagePage
              providers={providersQuery.data ?? []}
              onRefreshGlobal={refreshAll}
            />
          )}
          {section === 'masking' && (
            <MaskingPage
              config={maskingConfigQuery.data ?? null}
              rules={maskingRulesQuery.data ?? []}
              onRefresh={refreshAll}
            />
          )}
          {section === 'alerts' && (
            <AlertsPage
              config={alertConfigQuery.data ?? null}
              logs={alertLogsQuery.data ?? []}
              onRefresh={refreshAll}
            />
          )}
        </>
      )}
    </div>
  )
}
