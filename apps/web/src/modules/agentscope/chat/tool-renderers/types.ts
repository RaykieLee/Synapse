/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/tool-renderers/types.ts`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 * Adapted to Synapse's `ToolCallContentBlock` schema.
 */
import type { ReactNode } from 'react'
import type { ToolCallContentBlock } from '../stream-reducer'

export type ToolDisplayState =
  | 'running'
  | 'success'
  | 'error'
  | 'interrupted'
  | 'denied'

export interface ToolRenderer {
  getDisplayName?: (block: ToolCallContentBlock) => string
  renderCallArgs?: (block: ToolCallContentBlock) => ReactNode
  renderResult?: (block: ToolCallContentBlock) => ReactNode
  renderGroup?: (blocks: ToolCallContentBlock[]) => ReactNode
}

export function resolveToolDisplayState(
  block: ToolCallContentBlock,
): ToolDisplayState {
  if (block.resultState) return block.resultState
  if (block.status === 'running') return 'running'
  if (block.status === 'failed') return 'error'
  return 'success'
}

export function parseToolInputJson(input: string): Record<string, unknown> {
  if (!input) return {}
  try {
    const parsed = JSON.parse(input) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  } catch {
    return {}
  }
}
