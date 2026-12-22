/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/Empty.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Streamlined for Synapse personal workspace chat empty state.
 */
import { MessagesSquare } from 'lucide-react'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'

export function EmptyMessage({
  title = '暂无消息',
  description = '发送消息开始对话',
}: {
  title?: string
  description?: string
}) {
  return (
    <Empty className='size-full min-h-[14rem]'>
      <EmptyHeader>
        <EmptyMedia variant='icon'>
          <MessagesSquare aria-hidden='true' />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
