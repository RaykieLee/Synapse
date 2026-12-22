/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/tool-renderers/index.ts`
 * and `groupToolCalls` from `MessageBubble.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Modified to integrate Synapse's `ChatMessageBlock` union and `search_knowledge` renderer.
 */
import type { ReactNode } from 'react'
import type {
  ChatMessageBlock,
  ToolCallContentBlock,
} from '../stream-reducer'
import { BashRenderer } from './bash-renderer'
import {
  defaultGetDisplayName,
  defaultRenderCallArgs,
  defaultRenderGroup,
  defaultRenderResult,
} from './default-renderer'
import {
  EditRenderer,
  GlobRenderer,
  GrepRenderer,
  ReadRenderer,
  WriteRenderer,
} from './file-renderers'
import { KnowledgeSearchRenderer } from './knowledge-renderer'
import { TaskCreateRenderer } from './task-create-renderer'
import type { ToolRenderer } from './types'

export interface ToolCallGroupBlock {
  type: 'tool_call_group'
  id: string
  toolName: string
  calls: ToolCallContentBlock[]
}

export type GroupedChatBlock =
  | Exclude<ChatMessageBlock, ToolCallContentBlock>
  | ToolCallGroupBlock

const renderers: Record<string, ToolRenderer> = {
  bash: BashRenderer,
  execute_shell_command: BashRenderer,
  read: ReadRenderer,
  read_file: ReadRenderer,
  write: WriteRenderer,
  write_file: WriteRenderer,
  edit: EditRenderer,
  edit_file: EditRenderer,
  glob: GlobRenderer,
  grep: GrepRenderer,
  taskcreate: TaskCreateRenderer,
  search_knowledge: KnowledgeSearchRenderer,
}

function getRenderer(toolName: string): ToolRenderer {
  return renderers[toolName.toLowerCase()] ?? {}
}

export function groupChatBlocks(
  blocks: readonly ChatMessageBlock[],
): GroupedChatBlock[] {
  const result: GroupedChatBlock[] = []
  let currentGroup: ToolCallContentBlock[] = []
  let currentToolName: string | null = null

  const flush = () => {
    if (currentGroup.length > 0 && currentToolName) {
      result.push({
        type: 'tool_call_group',
        id: `tool-group-${currentGroup[0].blockId}`,
        toolName: currentToolName,
        calls: currentGroup,
      })
      currentGroup = []
      currentToolName = null
    }
  }

  for (const block of blocks) {
    if (block.type !== 'tool_call') {
      flush()
      result.push(block)
      continue
    }
    if (currentToolName !== null && currentToolName !== block.name) {
      flush()
    }
    currentToolName = block.name
    currentGroup.push(block)
  }
  flush()

  return result
}

export function renderToolGroup(
  toolName: string,
  calls: ToolCallContentBlock[],
): ReactNode {
  const renderer = getRenderer(toolName)
  if (renderer.renderGroup) {
    return renderer.renderGroup(calls)
  }
  return defaultRenderGroup(calls, {
    getDisplayName: (block) =>
      renderer.getDisplayName?.(block) ?? defaultGetDisplayName(block),
    renderCallArgs: (block) =>
      renderer.renderCallArgs?.(block) ?? defaultRenderCallArgs(block),
    renderResult: (block) =>
      renderer.renderResult?.(block) ?? defaultRenderResult(block),
  })
}
