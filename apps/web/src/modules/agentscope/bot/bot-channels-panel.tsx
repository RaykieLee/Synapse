import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Cable,
  ExternalLink,
  Loader2,
  PlugZap,
  Radio,
  RefreshCw,
  Unplug,
} from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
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
import { synapseQueryKey } from '@/lib/query-keys'
import { channelApi } from '../api/channels'
import {
  bindBotChannel,
  listBotChannels,
  unbindBotChannel,
  type BotPublic,
} from '../api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { RequestIdCopyLine } from '../shared-badges'
import { botQueryKey, type BotQueryScope } from './keys'

const PLATFORM_LABELS: Record<string, string> = {
  feishu: '飞书',
  dingtalk: '钉钉',
  discord: 'Discord',
}

export interface BotChannelsPanelProps {
  workspaceId: string
  bot: BotPublic
  scope: BotQueryScope
  canConfigure: boolean
}

interface PageError {
  message: string
  requestId: string | null
}

function toPageError(error: unknown, fallback: string): PageError {
  return {
    message: formatApiErrorMessage(error, fallback),
    requestId: extractErrorRequestId(error) ?? null,
  }
}

export function BotChannelsPanel({
  workspaceId,
  bot,
  scope,
  canConfigure,
}: BotChannelsPanelProps) {
  const queryClient = useQueryClient()
  const [selectedChannelId, setSelectedChannelId] = useState('')
  const [sourceLabel, setSourceLabel] = useState('')
  const [pageError, setPageError] = useState<PageError | null>(null)

  const bindingsKey = botQueryKey(scope, bot.id, workspaceId, 'channels')
  const catalogKey = synapseQueryKey(
    scope.userId,
    scope.tenantId,
    workspaceId,
    'agentscope',
    'channels',
    'bot-binding-catalog',
  )

  const bindingsQuery = useQuery({
    queryKey: bindingsKey,
    queryFn: () => listBotChannels({ workspaceId, botId: bot.id }),
  })

  const catalogQuery = useQuery({
    queryKey: catalogKey,
    queryFn: () => channelApi(workspaceId).listForBinding(),
  })

  const bindings = bindingsQuery.data?.items ?? []
  const boundChannelIds = new Set(bindings.map((item) => item.channel_id))
  const availableChannels = (catalogQuery.data?.items ?? []).filter(
    (channel) => !boundChannelIds.has(channel.id),
  )

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: bindingsKey }),
      queryClient.invalidateQueries({ queryKey: catalogKey }),
    ])
  }

  const bindMutation = useMutation({
    mutationFn: () => {
      if (!selectedChannelId) {
        return Promise.reject(new Error('请选择要绑定的渠道'))
      }
      const channel = availableChannels.find(
        (item) => item.id === selectedChannelId,
      )
      return bindBotChannel({
        workspaceId,
        botId: bot.id,
        channelId: selectedChannelId,
        sourceLabel: sourceLabel.trim() || channel?.name || '',
      })
    },
    onSuccess: async () => {
      setPageError(null)
      setSelectedChannelId('')
      setSourceLabel('')
      toast.success('渠道已绑定到当前 Bot')
      await invalidate()
    },
    onError: (error) => {
      setPageError(toPageError(error, '绑定渠道失败'))
    },
  })

  const unbindMutation = useMutation({
    mutationFn: (channelId: string) =>
      unbindBotChannel({
        workspaceId,
        botId: bot.id,
        channelId,
      }),
    onSuccess: async () => {
      setPageError(null)
      toast.success('已解除渠道绑定，历史会话与执行记录仍保留')
      await invalidate()
    },
    onError: (error) => {
      setPageError(toPageError(error, '解除渠道绑定失败'))
    },
  })

  const handleChannelChange = (channelId: string) => {
    setSelectedChannelId(channelId)
    const channel = availableChannels.find((item) => item.id === channelId)
    if (channel) setSourceLabel(channel.name)
    setPageError(null)
  }

  return (
    <div className='space-y-4'>
      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='space-y-1'>
          <h2 className='flex items-center gap-2 text-lg font-semibold'>
            <Cable className='size-5' aria-hidden='true' />
            <span>渠道绑定</span>
          </h2>
          <p className='text-muted-foreground text-sm'>
            将现有外部渠道的入站消息交给当前 Bot 接管，并保留渠道来源与执行记录。
          </p>
        </div>
        <div className='flex shrink-0 flex-wrap items-center gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => {
              void bindingsQuery.refetch()
              void catalogQuery.refetch()
            }}
            disabled={bindingsQuery.isFetching || catalogQuery.isFetching}
            className='min-h-11 gap-1.5 sm:min-h-8'
          >
            <RefreshCw
              className={
                bindingsQuery.isFetching || catalogQuery.isFetching
                  ? 'size-3.5 animate-spin'
                  : 'size-3.5'
              }
              aria-hidden='true'
            />
            刷新
          </Button>
          <Button
            type='button'
            variant='outline'
            size='sm'
            asChild
            className='min-h-11 gap-1.5 sm:min-h-8'
          >
            <Link to='/w/$workspaceId/channel' params={{ workspaceId }}>
              <Radio className='size-3.5' aria-hidden='true' />
              管理外部渠道
              <ExternalLink className='size-3' aria-hidden='true' />
            </Link>
          </Button>
        </div>
      </div>

      <Alert role='status'>
        <Cable className='size-4' aria-hidden='true' />
        <AlertTitle>绑定约束</AlertTitle>
        <AlertDescription className='space-y-1'>
          <p>
            仅可绑定当前账号创建的外部渠道；Bot 需使用工作空间共享智能体，并使用工作空间共享凭据或网关默认模型。
          </p>
          <p>
            同一渠道只能绑定一个 Bot。渠道触发人工提问时，当前版本会提示到 Bot
            Home 完成答复，不会在 IM 内直接续跑。
          </p>
        </AlertDescription>
      </Alert>

      {!canConfigure && (
        <Alert>
          <AlertTitle>只读模式</AlertTitle>
          <AlertDescription>
            当前账号缺少 agent:configure 权限，无法绑定或解除渠道。
          </AlertDescription>
        </Alert>
      )}

      {pageError && (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>渠道绑定操作失败</AlertTitle>
          <AlertDescription>
            {pageError.message}
            <RequestIdCopyLine requestId={pageError.requestId} />
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='flex items-center gap-2 text-base'>
            <PlugZap className='size-4' aria-hidden='true' />
            已绑定渠道
            <Badge variant='outline' className='font-normal'>
              {bindings.length}
            </Badge>
          </CardTitle>
          <CardDescription>
            渠道消息会以当前 Bot 的私有会话与记忆上下文执行。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {bindingsQuery.isLoading ? (
            <div className='space-y-2'>
              <Skeleton className='h-16 w-full' />
              <Skeleton className='h-16 w-full' />
            </div>
          ) : bindingsQuery.isError ? (
            <Alert variant='destructive' role='alert'>
              <AlertTitle>加载已绑定渠道失败</AlertTitle>
              <AlertDescription className='space-y-2'>
                {formatApiErrorMessage(
                  bindingsQuery.error,
                  '无法读取 Bot 渠道绑定',
                )}
                <RequestIdCopyLine
                  requestId={extractErrorRequestId(bindingsQuery.error)}
                />
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => void bindingsQuery.refetch()}
                >
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          ) : bindings.length === 0 ? (
            <p className='text-muted-foreground py-6 text-center text-sm'>
              当前 Bot 尚未绑定任何外部渠道。
            </p>
          ) : (
            <ul className='space-y-2'>
              {bindings.map((binding) => {
                const unbinding =
                  unbindMutation.isPending &&
                  unbindMutation.variables === binding.channel_id
                return (
                  <li
                    key={binding.channel_id}
                    className='flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3'
                  >
                    <div className='min-w-0 space-y-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='font-medium break-words'>
                          {binding.name}
                        </span>
                        <Badge variant='outline' className='font-normal'>
                          {PLATFORM_LABELS[binding.platform] ??
                            binding.platform}
                        </Badge>
                        <Badge variant='outline' className='font-normal'>
                          {binding.enabled ? '已启用' : '已停用'}
                        </Badge>
                      </div>
                      <p className='text-muted-foreground text-xs'>
                        来源标签：{binding.source_label}
                      </p>
                    </div>
                    {canConfigure && (
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        onClick={() =>
                          unbindMutation.mutate(binding.channel_id)
                        }
                        disabled={unbinding}
                        className='min-h-10 gap-1.5 text-destructive'
                      >
                        {unbinding ? (
                          <Loader2
                            className='size-3.5 animate-spin'
                            aria-hidden='true'
                          />
                        ) : (
                          <Unplug
                            className='size-3.5'
                            aria-hidden='true'
                          />
                        )}
                        解除绑定
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='text-base'>绑定现有渠道</CardTitle>
          <CardDescription>
            从当前工作空间已有渠道中选择一个绑定到此 Bot。绑定成功后，新入站消息会路由到 Bot。
          </CardDescription>
        </CardHeader>
        <CardContent>
          {catalogQuery.isLoading ? (
            <div className='space-y-2'>
              <Skeleton className='h-10 w-full' />
              <Skeleton className='h-10 w-full' />
            </div>
          ) : catalogQuery.isError ? (
            <Alert variant='destructive' role='alert'>
              <AlertTitle>加载渠道列表失败</AlertTitle>
              <AlertDescription className='space-y-2'>
                {formatApiErrorMessage(
                  catalogQuery.error,
                  '无法读取工作空间渠道',
                )}
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  onClick={() => void catalogQuery.refetch()}
                >
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          ) : availableChannels.length === 0 ? (
            <Alert role='status'>
              <AlertTitle>没有可绑定的渠道</AlertTitle>
              <AlertDescription className='space-y-3'>
                <p>
                  当前工作空间没有未绑定的渠道。请先到“外部渠道”创建渠道，或解除已被其他
                  Bot 占用的渠道。
                </p>
                <Button
                  variant='outline'
                  size='sm'
                  asChild
                  className='min-h-10'
                >
                  <Link
                    to='/w/$workspaceId/channel'
                    params={{ workspaceId }}
                  >
                    前往外部渠道
                  </Link>
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <form
              className='space-y-4'
              onSubmit={(event) => {
                event.preventDefault()
                if (!canConfigure || bindMutation.isPending) return
                if (!selectedChannelId) {
                  setPageError({
                    message: '请选择要绑定的渠道',
                    requestId: null,
                  })
                  return
                }
                bindMutation.mutate()
              }}
            >
              <div className='grid gap-4 sm:grid-cols-2'>
                <div className='space-y-1.5'>
                  <Label htmlFor='bot-channel-select'>选择渠道</Label>
                  <Select
                    value={selectedChannelId}
                    onValueChange={handleChannelChange}
                    disabled={!canConfigure || bindMutation.isPending}
                  >
                    <SelectTrigger id='bot-channel-select'>
                      <SelectValue placeholder='选择未绑定的渠道' />
                    </SelectTrigger>
                    <SelectContent>
                      {availableChannels.map((channel) => (
                        <SelectItem key={channel.id} value={channel.id}>
                          {channel.name}（
                          {PLATFORM_LABELS[channel.platform] ??
                            channel.platform}
                          ）
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className='space-y-1.5'>
                  <Label htmlFor='bot-channel-source-label'>
                    来源标签（可选）
                  </Label>
                  <Input
                    id='bot-channel-source-label'
                    value={sourceLabel}
                    onChange={(event) => setSourceLabel(event.target.value)}
                    placeholder='例如：产品群助手'
                    maxLength={200}
                    disabled={!canConfigure || bindMutation.isPending}
                  />
                </div>
              </div>
              <div className='flex justify-end'>
                <Button
                  type='submit'
                  disabled={
                    !canConfigure ||
                    !selectedChannelId ||
                    bindMutation.isPending
                  }
                  className='min-h-11 gap-1.5 sm:min-h-9'
                >
                  {bindMutation.isPending ? (
                    <Loader2
                      className='size-4 animate-spin'
                      aria-hidden='true'
                    />
                  ) : (
                    <PlugZap className='size-4' aria-hidden='true' />
                  )}
                  {bindMutation.isPending ? '绑定中…' : '绑定到 Bot'}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
