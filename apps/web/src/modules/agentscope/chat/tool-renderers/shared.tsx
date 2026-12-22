/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/tool-renderers/_shared.tsx`
 * and `assets/images/line-corner.svg`, `line-vertical.svg`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Modified to use inline currentColor SVG connectors for light/dark theme compatibility.
 */
import type { ReactNode } from 'react'
import { Circle } from 'lucide-react'
import type { ToolCallContentBlock } from '../stream-reducer'
import { resolveToolDisplayState, type ToolDisplayState } from './types'

function LineCornerSvg({ className }: { className?: string }) {
  return (
    <svg
      viewBox='0 0 12 16'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
      stroke='currentColor'
      aria-hidden='true'
      className={className}
    >
      <path
        d='M2 0 L2 11 L9 11'
        strokeWidth='1.1'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function LineVerticalSvg({ className }: { className?: string }) {
  return (
    <svg
      viewBox='0 0 12 16'
      fill='none'
      xmlns='http://www.w3.org/2000/svg'
      stroke='currentColor'
      aria-hidden='true'
      className={className}
    >
      <path d='M2 0 L2 16' strokeWidth='1.1' strokeLinecap='round' />
    </svg>
  )
}

export function TreeLine({
  index,
  total,
  className = 'h-4 w-3 text-muted-foreground/60',
}: {
  index: number
  total: number
  className?: string
}) {
  return (
    <div className='flex shrink-0 items-center'>
      {index === total - 1 ? (
        <LineCornerSvg className={className} />
      ) : (
        <LineVerticalSvg className={className} />
      )}
    </div>
  )
}

export function CornerLine({
  className = 'h-4 w-3 text-muted-foreground/60',
}: {
  className?: string
}) {
  return (
    <div className='shrink-0'>
      <LineCornerSvg className={className} />
    </div>
  )
}

export function ToolStateIcon({ states }: { states: ToolDisplayState[] }) {
  if (states.includes('running')) {
    return (
      <Circle
        aria-hidden='true'
        className='size-2.5 shrink-0 animate-pulse fill-muted-foreground text-muted-foreground'
      />
    )
  }
  if (states.every((state) => state === 'success')) {
    return (
      <Circle
        aria-hidden='true'
        className='size-2.5 shrink-0 fill-emerald-500 text-emerald-500'
      />
    )
  }
  if (states.some((state) => state === 'error' || state === 'denied')) {
    return (
      <Circle
        aria-hidden='true'
        className='size-2.5 shrink-0 fill-destructive text-destructive'
      />
    )
  }
  if (states.some((state) => state === 'interrupted')) {
    return (
      <Circle
        aria-hidden='true'
        className='size-2.5 shrink-0 fill-amber-500 text-amber-500'
      />
    )
  }
  return (
    <Circle
      aria-hidden='true'
      className='size-2.5 shrink-0 fill-muted-foreground text-muted-foreground'
    />
  )
}

export function ToolCallGroupList({
  blocks,
  label,
  renderItem,
  inline,
}: {
  blocks: ToolCallContentBlock[]
  label: ReactNode
  renderItem: (block: ToolCallContentBlock) => ReactNode
  inline?: boolean
}) {
  return (
    <div className='flex w-full flex-col'>
      <div className='flex w-full max-w-full flex-row items-center gap-x-2'>
        <ToolStateIcon states={blocks.map(resolveToolDisplayState)} />
        {label}
      </div>
      <div
        className={`flex max-w-full gap-x-2 pl-5 ${inline ? 'flex-row flex-wrap' : 'flex-col'}`}
      >
        {blocks.map((block, index) => (
          <div
            key={block.blockId}
            className='flex max-w-full flex-row items-center gap-x-2'
          >
            <TreeLine index={index} total={blocks.length} />
            <div className='min-w-0 flex-1 truncate text-xs text-muted-foreground'>
              {renderItem(block)}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
