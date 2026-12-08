import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { ResourceView } from '../api/generated'
import {
  connectChannel,
  inspectMcp,
  sendChannelMessage,
} from '../api/resources'
import { RequestError } from '../managed-page'
import { channelNames, voiceSample } from './resource-fields'
import { speak } from './voice'

export function ResourceActions({
  workspaceId,
  item,
  canEdit,
}: {
  workspaceId: string
  item: ResourceView
  canEdit: boolean
}) {
  const data = item.data
  if (data.kind === 'document' || data.kind === 'skill')
    return (
      <pre className='max-h-80 overflow-y-auto rounded-lg border bg-muted p-4 text-sm break-words whitespace-pre-wrap'>
        {data.kind === 'document' ? data.content : data.instructions}
      </pre>
    )
  if (data.kind === 'mcp')
    return <McpActions workspaceId={workspaceId} id={item.id} />
  if (data.kind === 'channel')
    return (
      <div className='grid gap-3'>
        <p className='text-sm'>
          {channelNames[data.platform]} · {data.destination}
        </p>
        <ChannelActions
          workspaceId={workspaceId}
          item={item}
          canEdit={canEdit}
        />
      </div>
    )
  if (data.kind === 'voice')
    return (
      <>
        <p className='text-sm text-muted-foreground'>
          {data.language} · {data.rate ?? 1} 倍速
        </p>
        <Button
          variant='outline'
          className='justify-self-start'
          disabled={!window.speechSynthesis}
          onClick={() => speak(voiceSample, data)}
        >
          试听语音
        </Button>
      </>
    )
  return null
}

function McpActions({ workspaceId, id }: { workspaceId: string; id: string }) {
  const inspect = useMutation({ mutationFn: () => inspectMcp(workspaceId, id) })
  return (
    <div className='grid gap-3'>
      <Button
        variant='outline'
        className='justify-self-start'
        disabled={inspect.isPending}
        onClick={() => inspect.mutate()}
      >
        {inspect.isPending ? '正在连接…' : '检查连接并查看工具'}
      </Button>
      {inspect.error && <RequestError error={inspect.error} />}
      {inspect.data && (
        <div className='space-y-2 text-sm' role='status'>
          <p>连接成功 · {inspect.data.tools.length} 个已授权工具</p>
          {inspect.data.tools.length > 0 && (
            <ul className='list-inside list-disc break-words'>
              {inspect.data.tools.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

function ChannelActions({
  workspaceId,
  item,
  canEdit,
}: {
  workspaceId: string
  item: ResourceView
  canEdit: boolean
}) {
  const [endpoint, setEndpoint] = useState('')
  const [message, setMessage] = useState('')
  const connect = useMutation({
    mutationFn: (value: string) => connectChannel(workspaceId, item.id, value),
    onSuccess: () => setEndpoint(''),
  })
  const send = useMutation({
    mutationFn: (value: string) =>
      sendChannelMessage(workspaceId, item.id, value),
    onSuccess: () => setMessage(''),
  })
  const configured = item.endpoint_configured || connect.isSuccess
  return (
    <div className='grid gap-4'>
      <p className='text-sm text-muted-foreground' role='status'>
        {configured ? '已配置机器人 Webhook' : '待配置机器人 Webhook'}
      </p>
      {canEdit && (
        <form
          className='grid gap-3'
          onSubmit={(event) => {
            event.preventDefault()
            connect.mutate(endpoint.trim())
          }}
        >
          <label className='grid gap-2 text-sm font-medium'>
            机器人 Webhook 地址
            <Input
              type='password'
              autoComplete='new-password'
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              maxLength={1024}
              required
            />
          </label>
          {connect.error && <RequestError error={connect.error} />}
          <Button
            type='submit'
            variant='outline'
            className='justify-self-start'
            disabled={!endpoint.trim() || connect.isPending}
          >
            {connect.isPending ? '正在保存…' : '保存地址'}
          </Button>
        </form>
      )}
      {canEdit && configured && (
        <form
          className='grid gap-3 border-t pt-4'
          onSubmit={(event) => {
            event.preventDefault()
            send.mutate(message.trim())
          }}
        >
          <label className='grid gap-2 text-sm font-medium'>
            将消息发送到 {item.data.kind === 'channel' && item.data.destination}
            <Textarea
              rows={3}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={1500}
              required
            />
          </label>
          {send.error && <RequestError error={send.error} />}
          {send.isSuccess && (
            <p className='text-sm' role='status'>
              平台已接收消息。
            </p>
          )}
          <Button
            type='submit'
            className='justify-self-start'
            disabled={!message.trim() || send.isPending}
          >
            {send.isPending ? '正在发送…' : '发送到群组'}
          </Button>
        </form>
      )}
    </div>
  )
}
