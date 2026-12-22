/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/tool-renderers/TaskCreateRenderer.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 */
import { useState } from 'react'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import type { ToolCallContentBlock } from '../stream-reducer'
import { CornerLine, ToolStateIcon } from './shared'
import {
  parseToolInputJson,
  resolveToolDisplayState,
  type ToolRenderer,
} from './types'

function TaskCreateGroup({ blocks }: { blocks: ToolCallContentBlock[] }) {
  const [open, setOpen] = useState(false)

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className='flex w-full flex-col'
    >
      <CollapsibleTrigger className='flex w-full max-w-full cursor-pointer flex-row items-center gap-x-2 rounded px-1 py-0.5 text-left transition-colors hover:bg-muted/50'>
        <ToolStateIcon states={blocks.map(resolveToolDisplayState)} />
        <span className='min-w-0 flex-1 truncate text-xs'>
          <strong className='font-medium text-foreground'>创建</strong>{' '}
          <span className='text-muted-foreground'>{blocks.length} 个任务</span>
          {!open && <span className='text-muted-foreground'> …</span>}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className='flex flex-col gap-y-2 pt-1.5 pl-5 text-xs'>
        {blocks.map((block) => {
          const input = parseToolInputJson(block.argumentsText)
          const subject =
            typeof input.subject === 'string' && input.subject.trim()
              ? input.subject
              : '(未命名任务)'
          const description =
            typeof input.description === 'string' ? input.description : ''
          const idMatch = block.resultText.match(/^Task \(id=(\d+)\)/)
          const taskId = idMatch ? idMatch[1] : null

          return (
            <div key={block.blockId} className='flex min-w-0 flex-col'>
              <span className='text-xs font-medium break-all text-foreground'>
                {taskId && (
                  <span className='mr-1 font-mono text-muted-foreground'>
                    #{taskId}
                  </span>
                )}
                {subject}
              </span>
              {description && (
                <div className='flex flex-row items-start gap-x-2 pl-2 text-xs'>
                  <CornerLine />
                  <span className='break-all text-muted-foreground'>
                    {description}
                  </span>
                </div>
              )}
            </div>
          )
        })}
      </CollapsibleContent>
    </Collapsible>
  )
}

export const TaskCreateRenderer: ToolRenderer = {
  getDisplayName: () => 'TaskCreate',
  renderCallArgs: (block) => {
    const input = parseToolInputJson(block.argumentsText)
    return typeof input.subject === 'string' ? input.subject : ''
  },
  renderGroup: (blocks) => <TaskCreateGroup blocks={blocks} />,
}
