import { Fragment, useRef, useState } from 'react'
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { Send, Volume2 } from 'lucide-react'
import { ApiError } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  hasGatewayAuthorization,
  type GatewayAuthorization,
} from '../api/credentials'
import { getSession, listTurns, startTurn } from '../api/sessions'
import { CredentialField } from '../credential-field'
import { newAgentRequestId } from '../request-id'
import { speak } from '../resources/voice'
import { RunPanel, runStatusLabels } from '../run-panel'
import {
  ConversationResources,
  useVoiceProfile,
  type TurnResources,
} from './conversation-resources'
import { MessageBubble } from './message-bubble'
import { StreamingAnswer } from './streaming-answer'

function activeStatus(status: string) {
  return ['queued', 'running', 'awaiting'].includes(status)
}

export function ConversationThread({
  workspaceId,
  sessionId,
  queryPrefix,
  canExecute,
}: {
  workspaceId: string
  sessionId: string
  queryPrefix: readonly unknown[]
  canExecute: boolean
}) {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState('')
  const [authorization, setAuthorization] = useState<GatewayAuthorization>({
    gateway_key: '',
  })
  const [resources, setResources] = useState<TurnResources>({
    knowledge: '',
    skill: '',
    mcp: '',
    voice: '',
  })
  const voiceProfile = useVoiceProfile(
    workspaceId,
    queryPrefix,
    resources.voice
  )
  const retry = useRef<{ input: string; key: string } | null>(null)
  const session = useQuery({
    queryKey: [...queryPrefix, 'session', workspaceId, sessionId],
    queryFn: ({ signal }) => getSession(workspaceId, sessionId, signal),
    retry: false,
  })
  const turnKey = [...queryPrefix, 'turns', workspaceId, sessionId]
  const turns = useInfiniteQuery({
    queryKey: turnKey,
    queryFn: ({ pageParam, signal }) =>
      listTurns(workspaceId, sessionId, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last, _pages, lastPage) =>
      lastPage * 20 < last.total ? lastPage + 1 : undefined,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.pages[0]?.items.some((item) =>
        activeStatus(item.status)
      )
        ? 2000
        : false,
  })
  const newest = turns.data?.pages[0]?.items[0]
  const active = newest && activeStatus(newest.status) ? newest : undefined
  const ordered =
    turns.data?.pages.flatMap((page) => page.items).reverse() ?? []
  const send = useMutation({
    mutationFn: () => {
      const text = message.trim()
      const input = JSON.stringify([
        text,
        resources.knowledge,
        resources.skill,
        resources.mcp,
      ])
      if (retry.current?.input !== input)
        retry.current = { input, key: newAgentRequestId() }
      return startTurn(workspaceId, sessionId, {
        message: text,
        request_id: retry.current.key,
        knowledge_ids: resources.knowledge ? [resources.knowledge] : [],
        skill_ids: resources.skill ? [resources.skill] : [],
        mcp_ids: resources.mcp ? [resources.mcp] : [],
        ...authorization,
      })
    },
    onSuccess: async () => {
      retry.current = null
      setMessage('')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: turnKey }),
        queryClient.invalidateQueries({
          queryKey: [...queryPrefix, 'sessions'],
        }),
      ])
    },
    onError: () => void turns.refetch(),
  })

  if (session.isPending || turns.isPending)
    return <p className='p-5 text-sm text-muted-foreground'>正在加载会话…</p>
  if (session.isError || turns.isError)
    return (
      <div className='grid gap-3 p-5 text-sm' role='alert'>
        <p>无法读取会话，可能已删除或你没有访问权限。</p>
        <Button
          variant='outline'
          className='justify-self-start'
          onClick={() => {
            void session.refetch()
            void turns.refetch()
          }}
        >
          重新加载
        </Button>
      </div>
    )

  return (
    <article className='grid min-w-0 gap-4 p-4 sm:p-5'>
      <header className='flex flex-wrap items-center justify-between gap-2 border-b pb-3'>
        <h2 className='text-lg font-semibold break-words'>
          {session.data.title}
        </h2>
        {active && (
          <span className='text-sm text-muted-foreground' role='status'>
            {runStatusLabels[active.status]}
          </span>
        )}
      </header>
      {turns.hasNextPage && (
        <Button
          variant='outline'
          size='sm'
          className='justify-self-center'
          disabled={turns.isFetchingNextPage}
          onClick={() => void turns.fetchNextPage()}
        >
          {turns.isFetchingNextPage ? '正在加载…' : '加载更早的消息'}
        </Button>
      )}
      <div
        className='grid max-h-[55vh] gap-3 overflow-auto p-1'
        aria-label='会话消息'
      >
        {ordered.length === 0 && (
          <p className='py-8 text-center text-sm text-muted-foreground'>
            发送第一条消息开始对话。
          </p>
        )}
        {ordered.map((turn) => {
          const reply =
            typeof turn.result?.text === 'string' ? turn.result.text : undefined
          return (
            <Fragment key={turn.id}>
              <MessageBubble
                role='user'
                text={turn.message}
                timestamp={turn.created_at}
              />
              {reply && (
                <MessageBubble
                  role='assistant'
                  text={reply}
                  timestamp={turn.updated_at}
                />
              )}
              {reply && voiceProfile && window.speechSynthesis && (
                <Button
                  variant='ghost'
                  size='sm'
                  className='justify-self-start'
                  onClick={() => speak(reply, voiceProfile)}
                >
                  <Volume2 aria-hidden='true' />
                  朗读回复
                </Button>
              )}
              {turn.status === 'running' && (
                <StreamingAnswer workspaceId={workspaceId} turn={turn} />
              )}
              {['failed', 'cancelled'].includes(turn.status) && (
                <p className='text-sm text-muted-foreground'>
                  {runStatusLabels[turn.status]}
                  {turn.error_code ? ` · ${turn.error_code}` : ''}
                </p>
              )}
            </Fragment>
          )
        })}
      </div>
      {canExecute && (
        <ConversationResources
          workspaceId={workspaceId}
          queryPrefix={queryPrefix}
          value={resources}
          onChange={setResources}
        />
      )}
      {canExecute && (
        <CredentialField
          workspaceId={workspaceId}
          queryPrefix={queryPrefix}
          value={authorization}
          onChange={setAuthorization}
        />
      )}
      {active && (
        <RunPanel
          key={active.id}
          workspaceId={workspaceId}
          runId={active.id}
          queryPrefix={queryPrefix}
          authorization={authorization}
          canExecute={canExecute}
          embedded
          onUpdated={() => void turns.refetch()}
        />
      )}
      {canExecute && (
        <form
          className='grid gap-3 border-t pt-3'
          onSubmit={(event) => {
            event.preventDefault()
            if (
              !active &&
              message.trim() &&
              hasGatewayAuthorization(authorization)
            )
              send.mutate()
          }}
        >
          <label className='grid gap-2 text-sm'>
            消息
            <Textarea
              rows={3}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={16000}
              required
              placeholder='输入消息'
            />
          </label>
          {send.error && (
            <p className='text-sm text-destructive' role='alert'>
              {send.error instanceof ApiError && send.error.status === 409
                ? '会话已有一条待处理的消息。'
                : send.error instanceof ApiError && send.error.status === 404
                  ? '会话、凭据或选中的资源不可用，请更新选择后重试。'
                  : '消息发送失败，请检查智能体和密钥后重试。'}
            </p>
          )}
          <Button
            className='justify-self-end'
            disabled={
              Boolean(active) ||
              send.isPending ||
              !message.trim() ||
              !hasGatewayAuthorization(authorization)
            }
          >
            <Send aria-hidden='true' />
            {send.isPending ? '发送中…' : '发送消息'}
          </Button>
        </form>
      )}
    </article>
  )
}
