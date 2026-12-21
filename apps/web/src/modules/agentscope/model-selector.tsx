import { useEffect, useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, KeyRound, RefreshCw, Route } from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  listGatewayModels,
  type CredentialPublic,
  type GatewayModelPublic,
} from './api/credentials'
import { extractErrorRequestId, formatApiErrorMessage } from './api/request-meta'
import { RequestIdCopyLine } from './shared-badges'

export interface ModelSelectorProps {
  workspaceId: string
  credentials: CredentialPublic[]
  credentialId: string
  model: string
  onCredentialChange: (nextCredentialId: string) => void
  onModelChange: (nextModel: string) => void
  canConfigureCredentials?: boolean
  disabled?: boolean
  allowEmpty?: boolean
  helperNote?: string
  stacked?: boolean
}

type BindingMode = 'route' | 'credential'

const STRATEGY_LABEL: Record<string, string> = {
  priority: '优先级',
  weighted: '加权',
  round_robin: '轮询',
  least_latency: '低延迟',
}

function formatRouteOptionLabel(item: GatewayModelPublic): string {
  const title = item.name && item.name !== item.id ? `${item.name} (${item.id})` : item.id
  const parts: string[] = []
  if (item.strategy) {
    parts.push(STRATEGY_LABEL[item.strategy] ?? item.strategy)
  }
  if (typeof item.member_count === 'number' && item.member_count > 0) {
    parts.push(`${item.member_count} 个模型`)
  }
  return parts.length > 0 ? `${title} · ${parts.join(' · ')}` : title
}

export function ModelSelector({
  workspaceId,
  credentials,
  credentialId,
  model,
  onCredentialChange,
  onModelChange,
  canConfigureCredentials = false,
  disabled = false,
  allowEmpty = false,
  helperNote,
  stacked = false,
}: ModelSelectorProps) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const queryClient = useQueryClient()
  const routeSelectId = useId()
  const credSelectId = useId()
  const modelSelectId = useId()

  const [mode, setMode] = useState<BindingMode>(() =>
    credentialId ? 'credential' : 'route',
  )
  const [clearedInvalidModel, setClearedInvalidModel] = useState<string | null>(
    null,
  )

  const effectiveMode: BindingMode = credentialId ? 'credential' : mode

  const routeGroupsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'models',
      { source: 'route_group' },
    ),
    queryFn: ({ signal }) => listGatewayModels({ workspaceId, signal }),
    enabled: Boolean(workspaceId && effectiveMode === 'route'),
    retry: false,
  })

  const credModelsQuery = useQuery({
    queryKey: synapseQueryKey(
      user?.id,
      tenantId,
      workspaceId,
      'agentscope',
      'models',
      { credentialId },
    ),
    queryFn: ({ signal }) =>
      listGatewayModels({ workspaceId, credentialId, signal }),
    enabled: Boolean(
      workspaceId && effectiveMode === 'credential' && credentialId,
    ),
    retry: false,
  })

  const isNotFound =
    effectiveMode === 'credential' &&
    credModelsQuery.isError &&
    credModelsQuery.error instanceof ApiError &&
    credModelsQuery.error.status === 404

  useEffect(() => {
    if (!isNotFound) return
    void queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        user?.id,
        tenantId,
        workspaceId,
        'agentscope',
        'credentials',
      ),
    })
  }, [isNotFound, queryClient, user?.id, tenantId, workspaceId])

  const activeQuery =
    effectiveMode === 'route' ? routeGroupsQuery : credModelsQuery
  const models = activeQuery.data?.models ?? []
  const isQueryActive =
    effectiveMode === 'route' ? true : Boolean(credentialId)
  const modelStillAvailable =
    !model ||
    !activeQuery.isSuccess ||
    models.some((item) => item.id === model)

  useEffect(() => {
    if (!isQueryActive || !activeQuery.isSuccess || !model || modelStillAvailable) {
      queueMicrotask(() => setClearedInvalidModel(null))
    }
  }, [isQueryActive, activeQuery.isSuccess, model, modelStillAvailable])

  const handleSwitchMode = (nextMode: BindingMode) => {
    if (nextMode === effectiveMode || disabled) return
    setClearedInvalidModel(null)
    setMode(nextMode)
    if (nextMode === 'route') {
      if (credentialId) {
        onCredentialChange('')
      }
      onModelChange('')
    } else {
      onModelChange('')
    }
  }

  const effectiveModelValue = model

  return (
    <div className='space-y-3'>
      {/* Binding mode switcher */}
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div
          role='tablist'
          aria-label='模型接入方式'
          className={`inline-flex rounded-md border bg-muted/40 p-0.5 text-xs ${stacked ? 'w-full grid grid-cols-2' : ''}`}
        >
          <button
            type='button'
            role='tab'
            aria-selected={effectiveMode === 'route'}
            disabled={disabled}
            onClick={() => handleSwitchMode('route')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-sm px-2.5 py-1 font-medium transition-colors ${
              effectiveMode === 'route'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Route className='size-3.5 shrink-0' aria-hidden='true' />
            <span className='truncate'>{stacked ? '网关路由' : '网关路由组（免密钥）'}</span>
          </button>
          <button
            type='button'
            role='tab'
            aria-selected={effectiveMode === 'credential'}
            disabled={disabled}
            onClick={() => handleSwitchMode('credential')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-sm px-2.5 py-1 font-medium transition-colors ${
              effectiveMode === 'credential'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <KeyRound className='size-3.5 shrink-0' aria-hidden='true' />
            <span className='truncate'>{stacked ? '自定义凭据' : '自定义凭据密钥'}</span>
          </button>
        </div>

        <Button
          type='button'
          variant='ghost'
          size='sm'
          disabled={disabled || activeQuery.isFetching}
          onClick={() => void activeQuery.refetch()}
          className='h-7 gap-1 px-2 text-xs text-muted-foreground'
        >
          <RefreshCw
            className={`size-3 ${activeQuery.isFetching ? 'animate-spin' : ''}`}
            aria-hidden='true'
          />
          <span>刷新</span>
        </Button>
      </div>

      {effectiveMode === 'route' ? (
        <div className='space-y-3'>
          <div className='space-y-1.5 min-w-0'>
            <Label htmlFor={routeSelectId}>模型路由</Label>
            <select
              id={routeSelectId}
              disabled={
                disabled ||
                routeGroupsQuery.isFetching ||
                routeGroupsQuery.isError ||
                models.length === 0
              }
              value={effectiveModelValue}
              onChange={(event) => {
                setClearedInvalidModel(null)
                if (credentialId) {
                  onCredentialChange('')
                }
                onModelChange(event.target.value)
              }}
              aria-invalid={routeGroupsQuery.isError}
              className='border-input bg-background ring-offset-background focus-visible:ring-ring flex min-h-11 w-full min-w-0 rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60'
            >
              {routeGroupsQuery.isFetching ? (
                <option value=''>正在加载模型网关路由组…</option>
              ) : routeGroupsQuery.isError ? (
                <option value=''>模型路由组加载失败</option>
              ) : models.length === 0 ? (
                <option value=''>暂无已启用的模型路由组</option>
              ) : (
                <>
                  <option value=''>
                    {allowEmpty
                      ? '不预设默认路由（对话时选择）'
                      : '请选择模型路由组'}
                  </option>
                  {models.map((item) => (
                    <option key={item.id} value={item.id}>
                      {formatRouteOptionLabel(item)}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          {routeGroupsQuery.isSuccess && models.length === 0 && (
            <Alert role='status'>
              <AlertTitle>模型网关中暂无可用路由组</AlertTitle>
              <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                <span>
                  请先在模型网关创建并启用路由组，智能体即可免密钥直接调用。
                </span>
                <Button variant='outline' size='sm' asChild className='min-h-10'>
                  <Link to='/gateway/groups'>前往创建路由组</Link>
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </div>
      ) : credentials.length === 0 ? (
        <div className='space-y-3'>
          <div className={`grid gap-3 ${stacked ? '' : 'sm:grid-cols-2'}`}>
            <div className='space-y-1.5'>
              <Label htmlFor={credSelectId}>模型凭据</Label>
              <select
                id={credSelectId}
                disabled
                value=''
                className='border-input bg-muted/40 text-muted-foreground flex min-h-11 w-full rounded-md border px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60'
              >
                <option value=''>暂无可用模型凭据</option>
              </select>
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor={modelSelectId}>可用模型</Label>
              <select
                id={modelSelectId}
                disabled
                value=''
                className='border-input bg-muted/40 text-muted-foreground flex min-h-11 w-full rounded-md border px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60'
              >
                <option value=''>请先配置凭据</option>
              </select>
            </div>
          </div>
          <Alert role='status'>
            <AlertTitle>暂无自定义模型凭据</AlertTitle>
            <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
              <span>
                推荐直接切换至「网关路由组（免密钥）」使用网关已配置的模型路由，或添加自定义 Gateway 凭据。
              </span>
              {canConfigureCredentials && (
                <Button variant='outline' size='sm' asChild className='min-h-10'>
                  <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
                    前往配置模型凭据
                  </Link>
                </Button>
              )}
            </AlertDescription>
          </Alert>
        </div>
      ) : (
        <div className={`grid gap-3 ${stacked ? '' : 'sm:grid-cols-2'}`}>
          <div className='space-y-1.5 min-w-0'>
            <Label htmlFor={credSelectId}>模型凭据</Label>
            <select
              id={credSelectId}
              disabled={disabled}
              value={credentialId}
              onChange={(event) => {
                const nextId = event.target.value
                setClearedInvalidModel(null)
                onCredentialChange(nextId)
                onModelChange('')
              }}
              className='border-input bg-background ring-offset-background focus-visible:ring-ring flex min-h-11 w-full min-w-0 rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60'
            >
              <option value=''>
                {allowEmpty ? '不预设默认凭据（对话时选择）' : '请选择模型凭据'}
              </option>
              {credentials.map((cred) => (
                <option key={cred.id} value={cred.id}>
                  {cred.name}（{cred.scope === 'workspace' ? '空间共享' : '个人私有'} · {cred.key_prefix_masked}）
                </option>
              ))}
            </select>
          </div>

          <div className='space-y-1.5 min-w-0'>
            <Label htmlFor={modelSelectId}>模型选择</Label>
            <select
              id={modelSelectId}
              disabled={
                disabled ||
                !credentialId ||
                credModelsQuery.isFetching ||
                credModelsQuery.isError ||
                models.length === 0
              }
              value={effectiveModelValue}
              onChange={(event) => {
                setClearedInvalidModel(null)
                onModelChange(event.target.value)
              }}
              aria-invalid={Boolean(credentialId && credModelsQuery.isError)}
              className='border-input bg-background ring-offset-background focus-visible:ring-ring flex min-h-11 w-full min-w-0 rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60'
            >
              {!credentialId ? (
                <option value=''>请先选择凭据</option>
              ) : credModelsQuery.isFetching ? (
                <option value=''>正在从模型网关获取可用模型…</option>
              ) : credModelsQuery.isError ? (
                <option value=''>模型列表获取失败</option>
              ) : models.length === 0 ? (
                <option value=''>当前凭据下暂无授权模型</option>
              ) : (
                <>
                  <option value=''>请选择模型</option>
                  {!modelStillAvailable && model && (
                    <option value={model}>{model}（当前绑定）</option>
                  )}
                  {models.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.id}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>
        </div>
      )}

      {helperNote && (
        <p className='text-xs text-muted-foreground'>{helperNote}</p>
      )}

      {isQueryActive &&
        activeQuery.isSuccess &&
        ((!modelStillAvailable && model) || (clearedInvalidModel && !model)) && (
          <Alert role='status'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertTitle>原绑定模型路由不可用</AlertTitle>
            <AlertDescription>
              原绑定项「{(!modelStillAvailable && model) || clearedInvalidModel}」已停用或不在当前可用列表中，已重置选择，请重新挑选。
            </AlertDescription>
          </Alert>
        )}

      {isQueryActive && activeQuery.isError && (
        <Alert variant='destructive' role='alert'>
          <AlertCircle className='size-4' aria-hidden='true' />
          <AlertTitle>
            {effectiveMode === 'route'
              ? '获取模型路由组失败'
              : '获取可用模型失败'}
          </AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {formatApiErrorMessage(
                activeQuery.error,
                '无法连接模型网关，请稍后重试。',
              )}
            </p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(activeQuery.error)}
            />
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void activeQuery.refetch()}
              className='min-h-10 gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
