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
