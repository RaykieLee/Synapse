import { useQuery } from '@tanstack/react-query'
import { Radio, RefreshCw } from 'lucide-react'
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
import { Skeleton } from '@/components/ui/skeleton'
import emptyChannels from '@/assets/empty/empty-channels.webp'
import { AgentPagesNav } from './agent-pages-nav'
import { channelApi, type ChannelFilters } from './api/channels'

export function ChannelsPage({
  workspaceId,
  filters = {},
  setFilters,
}: {
  workspaceId: string
  filters?: ChannelFilters
  setFilters?: (search: ChannelFilters) => void
}) {
  const api = channelApi(workspaceId)
  const channels = useQuery({
    queryKey: ['agentscope', workspaceId, 'channels', filters],
    queryFn: () => api.list(filters),
  })
  const items = channels.data?.items ?? []

  return (
    <div className='mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 md:p-6'>
      <AgentPagesNav workspaceId={workspaceId} />

      <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
        <div className='min-w-0 space-y-1'>
          <div className='flex flex-wrap items-center gap-2'>
            <h1 className='text-2xl font-semibold tracking-tight'>外部渠道</h1>
            <Badge variant='outline' className='font-normal'>
              已接入 {items.length}
            </Badge>
          </div>
          <p className='text-sm text-muted-foreground'>
            管理已签名的外部 IM 集成渠道与消息路由规则。
          </p>
        </div>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
          onClick={() => void channels.refetch()}
          disabled={channels.isFetching}
        >
          <RefreshCw
            className={`size-3.5 ${channels.isFetching ? 'animate-spin' : ''}`}
            aria-hidden='true'
          />
          <span>刷新</span>
        </Button>
      </div>

      {setFilters && (
        <div className='flex flex-wrap items-center gap-2'>
          <div
            className='bg-muted/60 inline-flex flex-wrap items-center gap-1 rounded-lg p-1'
            role='group'
            aria-label='按平台筛选渠道'
          >
            {(
              [
                { key: undefined, label: '全部平台' },
                { key: 'feishu', label: '飞书' },
                { key: 'dingtalk', label: '钉钉' },
                { key: 'discord', label: 'Discord' },
              ] as const
            ).map(({ key, label }) => (
              <Button
                key={label}
                type='button'
                size='sm'
                variant={filters.platform === key ? 'secondary' : 'ghost'}
                onClick={() => setFilters({ ...filters, platform: key, page: undefined })}
                className={`min-h-8 ${filters.platform === key ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
              >
                {label}
              </Button>
            ))}
          </div>
          <div
            className='bg-muted/60 inline-flex flex-wrap items-center gap-1 rounded-lg p-1'
            role='group'
            aria-label='按状态筛选渠道'
          >
            {(
              [
                { key: undefined, label: '全部状态' },
                { key: 'enabled', label: '已启用' },
                { key: 'disabled', label: '已停用' },
                { key: 'failed', label: '异常' },
              ] as const
            ).map(({ key, label }) => (
              <Button
                key={label}
                type='button'
                size='sm'
                variant={filters.status === key ? 'secondary' : 'ghost'}
                onClick={() => setFilters({ ...filters, status: key, page: undefined })}
                className={`min-h-8 ${filters.status === key ? 'bg-background shadow-xs hover:bg-background' : 'text-muted-foreground'}`}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}

      {channels.isPending ? (
        <div className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
          {[0, 1, 2].map((idx) => (
            <Card key={idx}>
              <CardContent className='space-y-2 p-4'>
                <Skeleton className='h-5 w-36' />
                <Skeleton className='h-4 w-48' />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : channels.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>无法加载外部渠道</AlertTitle>
          <AlertDescription className='space-y-2'>
            <p>读取当前工作空间的外部渠道列表失败，请稍后重试。</p>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => void channels.refetch()}
              className='gap-1.5'
            >
              <RefreshCw className='size-3.5' aria-hidden='true' />
              <span>重试</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className='flex flex-col items-center gap-3 p-8 text-center'>
            <img
              src={emptyChannels}
              alt=''
              aria-hidden='true'
              className='h-32 w-auto rounded-xl border border-border/50 bg-white object-contain p-2'
            />
            <p className='text-sm text-muted-foreground'>当前工作空间暂未配置外部 IM 渠道。</p>
          </CardContent>
        </Card>
      ) : (
        <section className='grid gap-4 md:grid-cols-2 lg:grid-cols-3'>
          {items.map((channel) => (
            <Card key={channel.id} className='flex flex-col justify-between'>
              <CardHeader className='space-y-2 pb-3'>
                <div className='flex items-start justify-between gap-2'>
                  <div className='flex min-w-0 items-center gap-2.5'>
                    <div className='bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md'>
                      <Radio className='size-4' aria-hidden='true' />
                    </div>
                    <CardTitle className='truncate text-base'>
                      {channel.name}
                    </CardTitle>
                  </div>
                  <Badge variant={channel.enabled ? 'secondary' : 'outline'}>
                    {channel.enabled ? '已启用' : '已停用'}
                  </Badge>
                </div>
                <CardDescription className='text-xs'>
                  平台：{channel.platform}
                </CardDescription>
              </CardHeader>
              <CardContent className='flex items-center justify-end border-t border-border/60 pt-3'>
                <Button variant='outline' size='sm' disabled>
                  配置
                </Button>
              </CardContent>
            </Card>
          ))}
        </section>
      )}
    </div>
  )
}
