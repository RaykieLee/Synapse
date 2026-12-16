import { useEffect, useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  listGatewayModels,
  type CredentialPublic,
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
}: ModelSelectorProps) {
  const user = useAuthStore((s) => s.user)
  const tenantId = useAuthStore((s) => s.tenantId)
  const queryClient = useQueryClient()
  const credSelectId = useId()
  const modelSelectId = useId()
  const [clearedInvalidModel, setClearedInvalidModel] = useState<string | null>(
    null,
  )

  const modelsQuery = useQuery({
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
    enabled: Boolean(workspaceId && credentialId),
    retry: false,
  })

  const isNotFound =
    modelsQuery.isError &&
    modelsQuery.error instanceof ApiError &&
    modelsQuery.error.status === 404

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

  const models = modelsQuery.data?.models ?? []
  const modelStillAvailable =
    !model ||
    !modelsQuery.isSuccess ||
    models.some((item) => item.id === model)

  useEffect(() => {
    if (!credentialId || !modelsQuery.isSuccess || !model || modelStillAvailable) {
      return
    }
    const staleName = model
    queueMicrotask(() => {
      setClearedInvalidModel(staleName)
      onModelChange('')
    })
  }, [
    credentialId,
    modelsQuery.isSuccess,
    model,
    modelStillAvailable,
    onModelChange,
  ])

  if (credentials.length === 0) {
    return (
      <div className='space-y-3'>
        <div className='grid gap-3 sm:grid-cols-2'>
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
          <AlertTitle>暂无可用模型凭据</AlertTitle>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              {canConfigureCredentials
                ? '当前工作空间尚无可用 Gateway 凭据，请先添加并通过网关验证。'
                : '当前工作空间暂无可用模型凭据，请联系管理员配置空间共享凭据。'}
            </span>
            {canConfigureCredentials && (
              <Button variant='outline' size='sm' asChild className='min-h-11'>
                <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
                  前往配置模型凭据
                </Link>
              </Button>
            )}
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  const effectiveModelValue = modelStillAvailable ? model : ''
  const isModelDisabled =
    disabled ||
    !credentialId ||
    modelsQuery.isFetching ||
    modelsQuery.isError ||
    models.length === 0

  return (
    <div className='space-y-3'>
      <div className='grid gap-3 sm:grid-cols-2'>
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
            disabled={isModelDisabled}
            value={effectiveModelValue}
            onChange={(event) => {
              setClearedInvalidModel(null)
              onModelChange(event.target.value)
            }}
            aria-invalid={Boolean(credentialId && modelsQuery.isError)}
            className='border-input bg-background ring-offset-background focus-visible:ring-ring flex min-h-11 w-full min-w-0 rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60'
          >
            {!credentialId ? (
              <option value=''>请先选择凭据</option>
            ) : modelsQuery.isFetching ? (
              <option value=''>正在从模型网关获取可用模型…</option>
            ) : modelsQuery.isError ? (
              <option value=''>模型列表获取失败</option>
            ) : models.length === 0 ? (
              <option value=''>当前凭据下暂无授权模型</option>
            ) : (
              <>
                <option value=''>请选择模型</option>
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

      {helperNote && (
        <p className='text-xs text-muted-foreground'>{helperNote}</p>
      )}

      {!credentialId && (
        <p className='text-xs text-muted-foreground'>
          选择凭据后将自动从模型网关加载可用模型列表。
        </p>
      )}

      {credentialId &&
        modelsQuery.isSuccess &&
        ((!modelStillAvailable && model) || (clearedInvalidModel && !model)) && (
          <Alert role='status'>
            <AlertCircle className='size-4' aria-hidden='true' />
            <AlertTitle>原绑定模型不可用</AlertTitle>
            <AlertDescription>
              原绑定模型「{(!modelStillAvailable && model) || clearedInvalidModel}」不在当前凭据的模型网关授权列表中，已重置选择，请重新挑选可用模型。
            </AlertDescription>
          </Alert>
        )}

      {credentialId && modelsQuery.isSuccess && models.length === 0 && (
        <Alert role='status'>
          <AlertTitle>暂无授权模型</AlertTitle>
          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
            <span>
              该凭据已连接模型网关，但当前未授权任何可用模型或路由组为空。
            </span>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => void modelsQuery.refetch()}
                className='min-h-11 gap-1.5'
              >
                <RefreshCw className='size-3.5' aria-hidden='true' />
                <span>刷新</span>
              </Button>
              <Button variant='outline' size='sm' asChild className='min-h-11'>
                <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
                  前往模型与凭据
                </Link>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {credentialId && modelsQuery.isError && (
        <Alert variant='destructive' role='alert'>
          <AlertCircle className='size-4' aria-hidden='true' />
          <AlertTitle>
            {isNotFound ? '所选凭据已失效或不可访问' : '模型网关读取失败'}
          </AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>
              {isNotFound
                ? '该凭据不存在、已被删除，或不属于当前账号与工作空间。请清空选择后重新选择其他凭据。'
                : formatApiErrorMessage(
                    modelsQuery.error,
                    '无法从模型网关加载可用模型列表，请检查凭据或稍后重试。',
                  )}
            </p>
            <RequestIdCopyLine
              requestId={extractErrorRequestId(modelsQuery.error)}
            />
            <div className='flex flex-wrap items-center gap-2 pt-1'>
              {isNotFound ? (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    onCredentialChange('')
                    onModelChange('')
                  }}
                  className='min-h-11'
                >
                  清除失效凭据选中态
                </Button>
              ) : (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => void modelsQuery.refetch()}
                  className='min-h-11 gap-1.5'
                >
                  <RefreshCw className='size-3.5' aria-hidden='true' />
                  <span>重试加载模型</span>
                </Button>
              )}
              <Button variant='outline' size='sm' asChild className='min-h-11'>
                <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
                  前往检查凭据
                </Link>
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
