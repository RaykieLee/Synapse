import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatComposer } from '../chat/chat-composer'
import { EmptyMessage } from '../chat/empty-message'
import { formatNumber, formatTime, parseIsoTimestampMs } from '../chat/format-utils'
import { DEFAULT_MEDIA_SETTINGS } from '../chat/media'
import { ChatMessageBubble } from '../chat/message-bubble'
import {
  chatStreamReducer,
  createInitialChatStreamState,
  type ChatTimelineMessage,
} from '../chat/stream-reducer'
import { groupChatBlocks, renderToolGroup } from '../chat/tool-renderers'

describe('AgentScope Demo adapted chat stream & components', () => {
  it('handles thinking blocks, token usage, non-knowledge hints, and reply timestamps across SSE and history', () => {
    let state = createInitialChatStreamState()
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't1',
        event: 'REPLY_START',
        data: { reply_id: 'r-think', created_at: '2026-12-22T00:00:00Z' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't2',
        event: 'THINKING_BLOCK_START',
        data: { reply_id: 'r-think', block_id: 'th-1' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't3',
        event: 'THINKING_BLOCK_DELTA',
        data: { reply_id: 'r-think', block_id: 'th-1', delta: '先检查配置，' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't4',
        event: 'THINKING_BLOCK_DELTA',
        data: { reply_id: 'r-think', block_id: 'th-1', delta: '再输出结论。' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't5',
        event: 'THINKING_BLOCK_END',
        data: { reply_id: 'r-think', block_id: 'th-1' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't6',
        event: 'HINT_BLOCK',
        data: {
          reply_id: 'r-think',
          block_id: 'h-1',
          source: JSON.stringify({ label: 'schedule', sublabel: 'daily' }),
          hint: '由定时任务触发',
        },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't7',
        event: 'TEXT_BLOCK_DELTA',
        data: { reply_id: 'r-think', block_id: 'txt-1', delta: '## 结果\n\n- 正常' },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't8',
        event: 'MODEL_CALL_END',
        data: { reply_id: 'r-think', input_tokens: 1200, output_tokens: 340 },
      },
    })
    state = chatStreamReducer(state, {
      type: 'SSE_EVENT',
      envelope: {
        id: 't9',
        event: 'REPLY_END',
        data: { reply_id: 'r-think', created_at: '2026-12-22T00:00:05Z' },
      },
    })

    const msg = state.messages[0]
    expect(msg.status).toBe('completed')
    expect(msg.usage).toEqual({ inputTokens: 1200, outputTokens: 340 })
    expect(msg.finishedAt).toBe('2026-12-22T00:00:05Z')
    expect(msg.blocks).toEqual([
      {
        type: 'thinking',
        blockId: 'th-1',
        thinking: '先检查配置，再输出结论。',
        status: 'done',
      },
      {
        type: 'hint',
        blockId: 'h-1',
        source: JSON.stringify({ label: 'schedule', sublabel: 'daily' }),
        text: '由定时任务触发',
      },
      {
        type: 'text',
        blockId: 'txt-1',
        text: '## 结果\n\n- 正常',
        status: 'done',
      },
    ])

    const history = chatStreamReducer(createInitialChatStreamState(), {
      type: 'LOAD_HISTORY',
      messages: [
        {
          id: 'h-msg',
          role: 'assistant',
          created_at: '2026-12-22T00:00:00Z',
          content: [
            { type: 'thinking', id: 'th-1', thinking: '历史思考内容' },
            { type: 'text', text: '历史回复' },
          ],
          metadata: {
            finished_at: '2026-12-22T00:00:04Z',
            usage: { input_tokens: 500, output_tokens: 120 },
          },
        },
      ],
    })
    expect(history.messages[0].blocks[0]).toMatchObject({
      type: 'thinking',
      thinking: '历史思考内容',
      status: 'done',
    })
    expect(history.messages[0].usage).toEqual({
      inputTokens: 500,
      outputTokens: 120,
    })
  })

  it('groups consecutive same-name tool calls and renders specialized renderers', () => {
    const grouped = groupChatBlocks([
      {
        type: 'tool_call',
        blockId: 'r1',
        toolCallId: 'r1',
        name: 'Read',
        argumentsText: '{"file_path":"src/a.ts"}',
        resultText: 'line1\nline2',
        status: 'completed',
        resultState: 'success',
      },
      {
        type: 'tool_call',
        blockId: 'r2',
        toolCallId: 'r2',
        name: 'Read',
        argumentsText: '{"file_path":"src/b.ts"}',
        resultText: 'line1',
        status: 'completed',
        resultState: 'success',
      },
      {
        type: 'tool_call',
        blockId: 'b1',
        toolCallId: 'b1',
        name: 'Bash',
        argumentsText: '{"command":"ls -la"}',
        resultText: 'total 4',
        status: 'completed',
        resultState: 'success',
      },
    ])

    expect(grouped).toHaveLength(2)
    expect(grouped[0].type).toBe('tool_call_group')
    if (grouped[0].type === 'tool_call_group') {
      expect(grouped[0].calls).toHaveLength(2)
      const readHtml = renderToStaticMarkup(
        <>{renderToolGroup(grouped[0].toolName, grouped[0].calls)}</>,
      )
      expect(readHtml).toContain('读取')
      expect(readHtml).toContain('2 个文件')
    }
    if (grouped[1].type === 'tool_call_group') {
      const bashHtml = renderToStaticMarkup(
        <>{renderToolGroup(grouped[1].toolName, grouped[1].calls)}</>,
      )
      expect(bashHtml).toContain('Bash')
      expect(bashHtml).toContain('ls -la')
    }
  })

  it('renders ChatMessageBubble with markdown, thinking, usage badge, EmptyMessage, and ChatComposer', () => {
    expect(formatNumber(1250)).toBe('1.25k')
    expect(formatTime(125)).toBe('2m5s')
    expect(parseIsoTimestampMs('2026-12-22T02:27:19')).toBe(
      Date.parse('2026-12-22T02:27:19Z'),
    )

    const message: ChatTimelineMessage = {
      id: 'm1',
      role: 'assistant',
      createdAt: '2026-12-22T00:00:00Z',
      finishedAt: '2026-12-22T00:00:08Z',
      usage: { inputTokens: 1200, outputTokens: 340 },
      status: 'completed',
      blocks: [
        {
          type: 'thinking',
          blockId: 'th-1',
          thinking: '分步分析',
          status: 'done',
        },
        {
          type: 'text',
          blockId: 'txt-1',
          text: '**粗体回答**\n\n```ts\nconst x = 1\n```',
          status: 'done',
        },
      ],
    }

    const bubbleHtml = renderToStaticMarkup(
      <ChatMessageBubble
        message={message}
        workspaceId='ws-1'
        sessionId='s-1'
        readOnlyReason={null}
      />,
    )
    expect(bubbleHtml).toContain('思考过程')
    expect(bubbleHtml).toContain('<strong>粗体回答</strong>')
    expect(bubbleHtml).toContain('复制代码')
    expect(bubbleHtml).toContain('8s')
    expect(bubbleHtml).toContain('1.20k')

    const emptyHtml = renderToStaticMarkup(<EmptyMessage />)
    expect(emptyHtml).toContain('暂无消息')

    const composerHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ChatComposer
          value='hello'
          onChange={() => undefined}
          onSend={() => undefined}
          onInterrupt={() => undefined}
          canSend={true}
          isStreaming={false}
          isInterrupting={false}
          attachments={[
            {
              name: 'diagram.png',
              media_type: 'image/png',
              data: 'AA==',
            },
          ]}
          onAddImages={() => undefined}
          onRemoveImage={() => undefined}
          onAddAudio={() => undefined}
          readingImages={false}
          transcribing={false}
          mediaBusy={false}
          mediaError=''
          mediaSettings={DEFAULT_MEDIA_SETTINGS}
          onMediaSettingsChange={() => undefined}
        />
      </TooltipProvider>,
    )
    expect(composerHtml).toContain('diagram.png')
    expect(composerHtml).toContain('aria-label="上传图片/附件"')
    expect(composerHtml).toContain('aria-label="语音转文字 (ASR)"')
    expect(composerHtml).toContain('aria-label="音频模型设置"')
    expect(composerHtml).toContain('aria-label="发送"')
  })
})
