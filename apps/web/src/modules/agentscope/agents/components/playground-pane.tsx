import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  RotateCcw,
  Send,
  Target,
  XCircle,
} from 'lucide-react'
import { executeGoalPipeline, type GoalRunResponse } from '../../api/extensions'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
  const [goalOpen, setGoalOpen] = useState(false)
  const [goalPrompt, setGoalPrompt] = useState('')
  const [goalRunning, setGoalRunning] = useState(false)
  const [goalResult, setGoalResult] = useState<GoalRunResponse | null>(null)
  const [goalError, setGoalError] = useState<string | null>(null)

  const capabilityBadges = [
    draft.behavior.plan_tools_enabled ? '任务规划' : null,
    draft.behavior.reme?.enabled
      ? `记忆·${draft.behavior.reme.engine === 'agentic' ? 'Agentic' : draft.behavior.reme.engine === 'mem0' ? 'Mem0' : 'ReMe'}`
      : null,
    (draft.behavior.tool_groups?.length ?? 0) > 0
      ? `工具组 ${draft.behavior.tool_groups?.length}`
      : null,
    draft.behavior.goal_pipeline?.enabled ? '验收闭环' : null,
    draft.behavior.a2a_config?.enabled ? 'A2A' : null,
    draft.behavior.injection_config?.enabled ? '环境感知' : null,
    draft.behavior.offload_enabled ? '上下文卸载' : null,
  ].filter(Boolean) as string[]

  const runGoal = async () => {
    if (!agentId || !goalPrompt.trim()) return
    setGoalRunning(true)
    setGoalError(null)
    setGoalResult(null)
    try {
      const res = await executeGoalPipeline({
        workspaceId,
        agentId,
        prompt: goalPrompt.trim(),
        credential_id: draft.defaultCredentialId || null,
        model: draft.defaultModel || null,
      })
      setGoalResult(res)
    } catch (err) {
      setGoalError(err instanceof Error ? err.message : '执行验收闭环失败')
    } finally {
      setGoalRunning(false)
    }
  }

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
    <div className='flex h-full min-h-[28rem] flex-col rounded-lg border bg-card'>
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
          {agentId && canExecute && draft.behavior.goal_pipeline?.enabled && (
            <Button
              type='button'
              variant='secondary'
              size='sm'
              className='h-8 gap-1 text-xs'
              onClick={() => setGoalOpen(true)}
            >
              <Target className='size-3' aria-hidden='true' />
              <span>运行闭环</span>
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
            <div className='flex flex-wrap justify-center gap-1.5'>
              {capabilityBadges.map((label) => (
                <Badge key={label} variant='secondary' className='text-[10px] font-normal'>
                  {label}
                </Badge>
              ))}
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

      <Dialog open={goalOpen} onOpenChange={setGoalOpen}>
        <DialogContent className='max-w-2xl'>
          <DialogHeader>
            <DialogTitle>运行目标验收闭环（Goal Pipeline）</DialogTitle>
            <DialogDescription>
              将调用真实模型执行「执行智能体 → 验收智能体」循环，未通过时自动带着反馈返工。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-3'>
            <Textarea
              rows={3}
              value={goalPrompt}
              onChange={(e) => setGoalPrompt(e.target.value)}
              placeholder='输入需要通过验收闭环完成的任务目标…'
            />
            {goalError && (
              <p className='text-xs text-destructive'>{goalError}</p>
            )}
            {goalResult && (
              <div className='max-h-80 space-y-2.5 overflow-y-auto rounded-lg border bg-muted/20 p-3'>
                <div className='flex items-center gap-2 text-sm font-medium'>
                  {goalResult.status === 'completed' ? (
                    <CheckCircle2 className='size-4 text-emerald-600' aria-hidden='true' />
                  ) : (
                    <XCircle className='size-4 text-amber-600' aria-hidden='true' />
                  )}
                  <span>
                    状态：
                    {goalResult.status === 'completed'
                      ? '验收通过'
                      : goalResult.status === 'max_iters_reached'
                        ? '已达最大轮数'
                        : `失败：${goalResult.error ?? ''}`}
                  </span>
                </div>
                {goalResult.rounds.map((r) => (
                  <div key={r.round} className='space-y-1.5 rounded-md border bg-background p-2.5 text-xs'>
                    <div className='flex items-center justify-between'>
                      <span className='font-semibold'>第 {r.round} 轮</span>
                      <Badge variant={r.approved ? 'secondary' : 'outline'}>
                        {r.approved ? 'PASS 通过' : 'REJECT 退回'}
                      </Badge>
                    </div>
                    <p className='line-clamp-4 whitespace-pre-wrap text-foreground'>
                      {r.executor_output}
                    </p>
                    <p className='border-t pt-1 text-muted-foreground whitespace-pre-wrap'>
                      验收意见：{r.verifier_output}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type='button' variant='outline' onClick={() => setGoalOpen(false)}>
              关闭
            </Button>
            <Button
              type='button'
              disabled={goalRunning || !goalPrompt.trim()}
              onClick={() => void runGoal()}
              className='gap-1.5'
            >
              {goalRunning && <Loader2 className='size-3.5 animate-spin' aria-hidden='true' />}
              <span>开始执行</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
