/**
 * Adapted from AgentScope Web UI Demo (`web_ui/frontend/src/components/chat/tool-renderers/BashRenderer.tsx`),
 * originally built on `@agentscope-ai/agentscope` (Apache License 2.0, Copyright 2026 Alibaba).
 */
import {
  defaultGetDisplayName,
  defaultRenderCallArgs,
  defaultRenderGroup,
  defaultRenderResult,
} from './default-renderer'
import {
  parseToolInputJson,
  resolveToolDisplayState,
  type ToolRenderer,
} from './types'

export const BashRenderer: ToolRenderer = {
  getDisplayName: () => 'Bash',

  renderCallArgs: (block) => {
    const { command } = parseToolInputJson(block.argumentsText) as {
      command?: string
    }
    return command || block.argumentsText.trim() || null
  },

  renderResult: (block) => {
    const state = resolveToolDisplayState(block)
    if (state === 'running') return <span className='text-muted-foreground'>运行中…</span>
    if (state === 'interrupted') {
      return <span className='text-amber-600 dark:text-amber-400'>已中断</span>
    }
    return defaultRenderResult(block)
  },

  renderGroup: (blocks) =>
    defaultRenderGroup(blocks, {
      getDisplayName: (block) =>
        BashRenderer.getDisplayName?.(block) ?? defaultGetDisplayName(block),
      renderCallArgs: (block) =>
        BashRenderer.renderCallArgs?.(block) ?? defaultRenderCallArgs(block),
      renderResult: (block) =>
        BashRenderer.renderResult?.(block) ?? defaultRenderResult(block),
    }),
}
