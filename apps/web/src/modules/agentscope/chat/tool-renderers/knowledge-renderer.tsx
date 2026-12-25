/**
 * Synapse knowledge retrieval renderer integrated into AgentScope Demo's tool-renderer pattern.
 */
import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  readKnowledgeReferences,
  type ToolCallContentBlock,
} from '../stream-reducer'
import { ToolStateIcon } from './shared'
import {
  parseToolInputJson,
  resolveToolDisplayState,
  type ToolRenderer,
} from './types'

export function KnowledgeReferences({
  references,
}: {
  references: { source: string; text: string }[]
}) {
  return (
    <ol className='space-y-2 p-2 text-xs'>
      {references.map((reference, index) => (
        <li key={index} className='space-y-1 border-l pl-2'>
          <p className='font-medium break-all text-foreground'>
            {reference.source}
          </p>
          <p className='break-words whitespace-pre-wrap text-muted-foreground'>
            {reference.text}
          </p>
        </li>
      ))}
    </ol>
  )
}

function KnowledgeSearchGroup({ blocks }: { blocks: ToolCallContentBlock[] }) {
  const [open, setOpen] = useState(false)

  return (
    <div className='flex flex-col gap-y-1.5'>
      {blocks.map((block) => {
        const parsed = parseToolInputJson(block.argumentsText) as {
          query?: string
        }
        const references = readKnowledgeReferences(block.resultText)
        const queryLabel = parsed.query ? `“${parsed.query}”` : ''

        return (
          <Collapsible
            key={block.blockId}
            open={open}
            onOpenChange={setOpen}
            className='flex w-full flex-col text-xs'
          >
            <CollapsibleTrigger className='flex w-full max-w-full cursor-pointer flex-row items-center gap-x-2 rounded px-1 py-0.5 text-left transition-colors hover:bg-muted/50'>
              <ToolStateIcon states={[resolveToolDisplayState(block)]} />
              <span className='min-w-0 flex-1 truncate'>
                <strong className='font-medium text-foreground'>知识库检索</strong>
                {queryLabel && (
                  <span className='ml-1 text-muted-foreground'>{queryLabel}</span>
                )}
                {references.length > 0 && (
                  <span className='ml-1 text-muted-foreground'>
                    · 命中 {references.length} 条
                  </span>
                )}
              </span>
              {open ? (
                <ChevronDown
                  className='size-3.5 shrink-0 text-muted-foreground'
                  aria-hidden='true'
                />
              ) : (
                <ChevronRight
                  className='size-3.5 shrink-0 text-muted-foreground'
                  aria-hidden='true'
                />
              )}
            </CollapsibleTrigger>
            <CollapsibleContent className='mt-1.5 ml-5 space-y-2 rounded-md border bg-muted/30 p-2.5'>
              {block.argumentsText.trim() && (
                <div>
                  <p className='mb-1 text-[11px] font-medium text-muted-foreground'>
                    检索参数
                  </p>
                  <pre className='max-h-40 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground'>
                    {block.argumentsText}
                  </pre>
                </div>
              )}
              {references.length > 0 ? (
                <div>
                  <p className='text-[11px] font-medium text-muted-foreground'>
                    检索命中
                  </p>
                  <KnowledgeReferences references={references} />
                </div>
              ) : block.resultText.trim() ? (
                <div>
                  <p className='mb-1 text-[11px] font-medium text-muted-foreground'>
                    输出
                  </p>
                  <pre className='max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px] whitespace-pre-wrap break-all text-foreground'>
                    {block.resultText}
                  </pre>
                </div>
              ) : (
                <p className='text-muted-foreground'>
                  {block.status === 'running' ? '检索中…' : '暂无命中结果'}
                </p>
              )}
            </CollapsibleContent>
          </Collapsible>
        )
      })}
    </div>
  )
}

export const KnowledgeSearchRenderer: ToolRenderer = {
  getDisplayName: () => '知识库检索',
  renderGroup: (blocks) => <KnowledgeSearchGroup blocks={blocks} />,
}
