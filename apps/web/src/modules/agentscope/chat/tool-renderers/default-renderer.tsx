/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/tool-renderers/DefaultRenderer.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Modified for Synapse with expandable full argument/output inspection and zero extra MIME dependencies.
 */
import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { ToolCallContentBlock } from '../stream-reducer'
import { CornerLine, ToolStateIcon } from './shared'
import { resolveToolDisplayState } from './types'

function formatCompactArgs(input: string): string {
  if (!input) return ''
  try {
    const obj = JSON.parse(input) as unknown
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const entries = Object.entries(obj as Record<string, unknown>).map(
        ([k, v]) => `${k}: ${typeof v === 'string' ? `"${v}"` : JSON.stringify(v)}`,
      )
      return entries.join(', ')
    }
    return input
  } catch {
    return input
  }
}

export function defaultGetDisplayName(block: ToolCallContentBlock): string {
  return block.name
}

export function defaultRenderCallArgs(block: ToolCallContentBlock): ReactNode {
  const trimmed = block.argumentsText.trim()
  if (trimmed.length <= 2) return null
  return formatCompactArgs(trimmed)
}

export function defaultRenderResult(
  block: ToolCallContentBlock,
  maxLines = 7,
): ReactNode {
  const state = resolveToolDisplayState(block)
  if (state === 'running') {
    return <span className='text-muted-foreground'>运行中…</span>
  }
  if (state === 'interrupted') {
    return <span className='text-amber-600 dark:text-amber-400'>已中断</span>
  }
  if (state === 'denied') {
    return <span className='text-destructive'>已拒绝</span>
  }
  if (!block.resultText) return null

  const allLines = block.resultText.split('\n')
  const truncated = allLines.length > maxLines
  const previewLines = truncated ? allLines.slice(0, maxLines) : allLines

  return (
    <div className='flex min-w-0 flex-1 flex-col text-xs text-muted-foreground'>
      {previewLines.map((line, i) => (
        <div key={i} className='truncate font-mono'>
          {line}
        </div>
      ))}
      {truncated && (
        <div className='text-[11px] text-muted-foreground/80'>
          … 还有 {allLines.length - maxLines} 行
        </div>
      )}
    </div>
  )
}

function DefaultToolCallItem({
  block,
  displayName,
  args,
  resultContent,
}: {
  block: ToolCallContentBlock
  displayName: string
  args: ReactNode
  resultContent: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const hasDetails = Boolean(block.argumentsText.trim() || block.resultText.trim())

  return (
    <div className='flex w-full max-w-full flex-col text-xs'>
      <button
        type='button'
        aria-expanded={hasDetails ? expanded : undefined}
        onClick={() => hasDetails && setExpanded((prev) => !prev)}
        className='flex w-full max-w-full flex-row items-center gap-x-2 rounded px-1 py-0.5 text-left transition-colors hover:bg-muted/50'
      >
        <ToolStateIcon states={[resolveToolDisplayState(block)]} />
        <span className='min-w-0 flex-1 truncate'>
          <strong className='font-medium text-foreground'>{displayName}</strong>
          {args && (
            <span className='ml-1 font-mono text-muted-foreground'>({args})</span>
          )}
        </span>
        {hasDetails &&
          (expanded ? (
            <ChevronDown className='size-3.5 shrink-0 text-muted-foreground' aria-hidden='true' />
          ) : (
            <ChevronRight className='size-3.5 shrink-0 text-muted-foreground' aria-hidden='true' />
          ))}
      </button>

      {!expanded && resultContent && (
        <div className='flex max-w-full flex-row gap-x-2 pl-5 pt-0.5'>
          <CornerLine />
          {resultContent}
        </div>
      )}

      {expanded && hasDetails && (
        <div className='mt-1.5 ml-5 space-y-2 rounded-md border bg-muted/30 p-2.5 text-xs'>
          {block.argumentsText.trim() && (
            <div>
              <p className='mb-1 text-[11px] font-medium text-muted-foreground'>参数</p>
              <pre className='max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground'>
                {block.argumentsText}
              </pre>
            </div>
          )}
          {block.resultText.trim() && (
            <div>
              <p className='mb-1 text-[11px] font-medium text-muted-foreground'>输出</p>
              <pre className='max-h-56 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground'>
                {block.resultText}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function defaultRenderGroup(
  blocks: ToolCallContentBlock[],
  resolvers: {
    getDisplayName: (block: ToolCallContentBlock) => string
    renderCallArgs: (block: ToolCallContentBlock) => ReactNode
    renderResult: (block: ToolCallContentBlock) => ReactNode
  },
): ReactNode {
  return (
    <div className='flex flex-col gap-y-1.5'>
      {blocks.map((block) => (
        <DefaultToolCallItem
          key={block.blockId}
          block={block}
          displayName={resolvers.getDisplayName(block)}
          args={resolvers.renderCallArgs(block)}
          resultContent={resolvers.renderResult(block)}
        />
      ))}
    </div>
  )
}
