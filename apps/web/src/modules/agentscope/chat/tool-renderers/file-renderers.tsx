/**
 * Adapted from AgentScope Web UI Demo
 * (`ReadRenderer.tsx`, `WriteRenderer.tsx`, `EditRenderer.tsx`, `GlobRenderer.tsx`, `GrepRenderer.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 */
import { useState } from 'react'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { formatNumber } from '../format-utils'
import type { ToolCallContentBlock } from '../stream-reducer'
import {
  defaultGetDisplayName,
  defaultRenderCallArgs,
  defaultRenderGroup,
  defaultRenderResult,
} from './default-renderer'
import { CornerLine, ToolCallGroupList, ToolStateIcon } from './shared'
import {
  parseToolInputJson,
  resolveToolDisplayState,
  type ToolRenderer,
} from './types'

function getFilePath(input: string): string {
  const parsed = parseToolInputJson(input) as {
    file_path?: string
    path?: string
  }
  return parsed.file_path || parsed.path || input.trim()
}

function getPattern(input: string): string {
  const parsed = parseToolInputJson(input) as {
    pattern?: string
    query?: string
  }
  return parsed.pattern || parsed.query || input.trim()
}

function countResultLines(block: ToolCallContentBlock): number {
  if (!block.resultText) return 0
  return block.resultText.split('\n').length
}

function groupByConsecutivePath(
  blocks: ToolCallContentBlock[],
): Array<{ path: string; blocks: ToolCallContentBlock[] }> {
  const groups: Array<{ path: string; blocks: ToolCallContentBlock[] }> = []
  for (const block of blocks) {
    const path = getFilePath(block.argumentsText)
    const last = groups[groups.length - 1]
    if (last && last.path === path) {
      last.blocks.push(block)
    } else {
      groups.push({ path, blocks: [block] })
    }
  }
  return groups
}

function ReadGroup({ blocks }: { blocks: ToolCallContentBlock[] }) {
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
          <strong className='font-medium text-foreground'>读取</strong>{' '}
          <span className='text-muted-foreground'>{blocks.length} 个文件</span>
          {!open && <span className='text-muted-foreground'> …</span>}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className='flex flex-col gap-y-2 pt-1.5 pl-5 text-xs'>
        {groupByConsecutivePath(blocks).map((group, gIdx) => (
          <div key={gIdx} className='flex min-w-0 flex-col'>
            <span className='font-mono text-xs break-all text-foreground'>
              {group.path}
            </span>
            {group.blocks.map((block) => {
              const lines = countResultLines(block)
              if (!lines && block.status !== 'running') return null
              return (
                <div
                  key={block.blockId}
                  className='flex flex-row items-center gap-x-2 pl-2 text-xs'
                >
                  <CornerLine />
                  <span className='text-muted-foreground'>
                    {block.status === 'running'
                      ? '读取中…'
                      : `读取 ${formatNumber(lines)} 行`}
                  </span>
                </div>
              )
            })}
          </div>
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

export const ReadRenderer: ToolRenderer = {
  getDisplayName: () => '读取',
  renderCallArgs: (block) => getFilePath(block.argumentsText),
  renderGroup: (blocks) => <ReadGroup blocks={blocks} />,
}

export const WriteRenderer: ToolRenderer = {
  getDisplayName: (block) => block.name,
  renderCallArgs: (block) => getFilePath(block.argumentsText),
  renderGroup: (blocks) =>
    defaultRenderGroup(blocks, {
      getDisplayName: (block) =>
        WriteRenderer.getDisplayName?.(block) ?? defaultGetDisplayName(block),
      renderCallArgs: (block) =>
        WriteRenderer.renderCallArgs?.(block) ?? defaultRenderCallArgs(block),
      renderResult: (block) => defaultRenderResult(block),
    }),
}

export const EditRenderer: ToolRenderer = {
  getDisplayName: (block) => block.name,
  renderCallArgs: (block) => getFilePath(block.argumentsText),
  renderGroup: (blocks) =>
    defaultRenderGroup(blocks, {
      getDisplayName: (block) =>
        EditRenderer.getDisplayName?.(block) ?? defaultGetDisplayName(block),
      renderCallArgs: (block) =>
        EditRenderer.renderCallArgs?.(block) ?? defaultRenderCallArgs(block),
      renderResult: (block) => defaultRenderResult(block),
    }),
}

export const GlobRenderer: ToolRenderer = {
  getDisplayName: () => 'Glob',
  renderCallArgs: (block) => getPattern(block.argumentsText),
  renderGroup: (blocks) => (
    <ToolCallGroupList
      blocks={blocks}
      inline
      label={<strong className='truncate text-xs font-medium text-foreground'>Glob</strong>}
      renderItem={(block) => (
        <span className='font-mono'>{getPattern(block.argumentsText)}</span>
      )}
    />
  ),
}

export const GrepRenderer: ToolRenderer = {
  getDisplayName: () => 'Grep',
  renderCallArgs: (block) => getPattern(block.argumentsText),
  renderGroup: (blocks) => (
    <ToolCallGroupList
      blocks={blocks}
      inline
      label={<strong className='truncate text-xs font-medium text-foreground'>Grep</strong>}
      renderItem={(block) => (
        <span className='font-mono'>{getPattern(block.argumentsText)}</span>
      )}
    />
  ),
}
