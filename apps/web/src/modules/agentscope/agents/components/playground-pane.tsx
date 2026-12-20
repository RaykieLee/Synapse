import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ExternalLink,
  RotateCcw,
  Send,
} from 'lucide-react'
import { DigitalEmployeeAvatar, inferEmployeeRole } from './digital-employee-avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { AgentDraftState } from '../schema'

interface PlaygroundPaneProps {
  workspaceId: string
  agentId?: string
  draft: AgentDraftState
  isDirty: boolean
  canExecute: boolean
}

const STARTER_PROMPTS = [
  '请介绍一下你的核心能力与擅长场景',
  '帮我总结一下接下来讨论的步骤框架',
  '给出一个你典型输出格式的示例',
]

export function PlaygroundPane({
  workspaceId,
  agentId,
  draft,
  isDirty,
  canExecute,
}: PlaygroundPaneProps) {
  const [input, setInput] = useState('')
  const [previewMessages, setPreviewMessages] = useState<
    { role: 'user' | 'assistant'; text: string }[]
  >([])

  const sendPreviewPrompt = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed) return
    setPreviewMessages((prev) => [
      ...prev,
      { role: 'user', text: trimmed },
      {
        role: 'assistant',
        text: agentId
          ? `当前为草稿预览模式。点击右上角「在对话中调试」即可使用真实 SSE 流测试「${draft.name || '当前智能体'}」${draft.defaultModel ? `（模型：${draft.defaultModel}）` : ''}。`
          : '请先保存智能体，保存后即可直接连接真实模型网关进行流式对话测试。',
      },
    ])
    setInput('')
  }

  return (
    <div className='flex h-full min-h-[28rem] flex-col rounded-xl border bg-card'>
      {/* Header */}
      <div className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3'>
        <div className='flex min-w-0 items-center gap-2.5'>
          <DigitalEmployeeAvatar
            name={draft.name}
            description={draft.description}
            size='sm'
            status={draft.defaultModel ? 'ready' : 'idle'}
          />
          <div className='min-w-0'>
            <p className='truncate text-sm font-semibold'>工位实时预览</p>
            <p className='truncate text-[11px] text-muted-foreground'>
              {inferEmployeeRole(draft.name, draft.description).label}
              {draft.defaultModel ? ` · ${draft.defaultModel}` : ' · 对话时选模型'}
            </p>
          </div>
        </div>

        <div className='flex shrink-0 items-center gap-1.5'>
          {isDirty && (
            <Badge variant='outline' className='text-[10px] font-normal text-amber-600 dark:text-amber-400'>
              草稿未保存
            </Badge>
          )}
          {previewMessages.length > 0 && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-8 gap-1 px-2 text-xs'
              onClick={() => setPreviewMessages([])}
            >
              <RotateCcw className='size-3.5' aria-hidden='true' />
              <span>清空</span>
            </Button>
          )}
          {agentId && canExecute && (
            <Button variant='outline' size='sm' asChild className='h-8 gap-1 text-xs'>
              <Link
                to='/w/$workspaceId/chat'
                params={{ workspaceId }}
                search={{ agentId }}
              >
                <span>在对话中调试</span>
                <ExternalLink className='size-3' aria-hidden='true' />
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* Live Preview Body */}
      <div className='flex-1 overflow-y-auto p-4'>
        {previewMessages.length === 0 ? (
          <div className='flex h-full flex-col items-center justify-center gap-4 text-center'>
            <DigitalEmployeeAvatar
              name={draft.name}
              description={draft.description}
              size='xl'
              status={draft.defaultModel ? 'ready' : 'idle'}
            />
            <div className='max-w-sm space-y-1.5'>
              <p className='text-[11px] font-medium text-muted-foreground'>
                {inferEmployeeRole(draft.name, draft.description).label}
              </p>
              <h3 className='text-base font-semibold'>
                {draft.name.trim() ? `你好，我是「${draft.name.trim()}」` : '未命名数字员工'}
              </h3>
              <p className='text-xs leading-relaxed text-muted-foreground'>
                {draft.description.trim() ||
                  '在左侧调整人设、系统提示词、知识库与权限模式后，可随时在此预览开场效果或进入对话页发起真实流式调试。'}
              </p>
            </div>
            <div className='flex flex-wrap justify-center gap-2 pt-1'>
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type='button'
                  onClick={() => sendPreviewPrompt(prompt)}
                  className='rounded-full border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-muted hover:text-foreground'
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className='space-y-3'>
            {previewMessages.map((msg, idx) => (
              <div
                key={idx}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-primary text-primary-foreground'
                      : 'border bg-muted/40 text-foreground'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          sendPreviewPrompt(input)
        }}
        className='border-t p-3'
      >
        <div className='flex items-end gap-2 rounded-lg border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/20'>
          <Textarea
            value={input}
            rows={2}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                sendPreviewPrompt(input)
              }
            }}
            placeholder='输入调试消息测试开场体验…（Enter 发送）'
            className='min-h-[44px] flex-1 resize-none border-0 bg-transparent p-1 text-sm shadow-none focus-visible:ring-0'
          />
          <Button
            type='submit'
            size='sm'
            disabled={!input.trim()}
            className='h-9 shrink-0 gap-1.5'
          >
            <Send className='size-3.5' aria-hidden='true' />
            <span>发送</span>
          </Button>
        </div>
      </form>
    </div>
  )
}
