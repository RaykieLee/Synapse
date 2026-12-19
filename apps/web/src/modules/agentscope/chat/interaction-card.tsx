import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { submitAskUser } from '../api/chat-interactions'
import type { AskUserAnswerItem, ToolApprovalRequest } from '../api/generated'
import { formatApiErrorMessage } from '../api/request-meta'
import { submitToolApproval } from '../api/sessions'
import type { NativeInteraction } from './stream-reducer'

type Decision = NonNullable<ToolApprovalRequest['decision']>
type Question = {
  question: string
  context?: string
  multi_select?: boolean
  options: { label: string; description?: string; preview?: string }[]
}

export function parseQuestions(input: string): Question[] {
  try {
    const questions: unknown = JSON.parse(input).questions
    if (
      !Array.isArray(questions) ||
      questions.length < 1 ||
      questions.length > 4
    )
      return []
    if (
      questions.some(
        (q) =>
          !q ||
          typeof q.question !== 'string' ||
          !Array.isArray(q.options) ||
          q.options.length < 2 ||
          q.options.length > 4 ||
          q.options.some(
            (option: unknown) =>
              !option ||
              typeof option !== 'object' ||
              !('label' in option) ||
              typeof option.label !== 'string'
          )
      )
    )
      return []
    return questions
  } catch {
    return []
  }
}

export function InteractionCard({
  item,
  workspaceId,
  sessionId,
  canExecute,
}: {
  item: NativeInteraction
  workspaceId: string
  sessionId: string
  canExecute: boolean
}) {
  const heading = useId()
  const [decision, setDecision] = useState<Decision | null>(null)
  const mutation = useMutation({
    mutationFn: (value: Decision) =>
      submitToolApproval({
        workspaceId,
        sessionId,
        approvalId: item.id,
        body: {
          approved: value !== 'reject',
          decision: value,
          reply_id: item.replyId,
          tool_calls: item.calls,
        },
      }),
    onSuccess: (_, value) => setDecision(value),
  })
  const canSave = item.calls.every((call) =>
    (call.suggested_rules ?? []).some((rule) => rule.behavior === 'allow')
  )
  return (
    <section
      aria-labelledby={heading}
      className='max-w-2xl min-w-0 space-y-3 rounded-lg border bg-card p-3 text-sm sm:p-4'
    >
      <h2 id={heading} className='font-semibold'>
        {item.kind === 'approval' ? '工具执行审批' : '智能体有问题需要您回答'}
      </h2>
      {!canExecute && (
        <p className='text-muted-foreground'>当前权限仅允许查看。</p>
      )}
      {item.kind === 'external' ? (
        item.calls.map((call) =>
          call.name === 'AskUser' ? (
            <AskUserForm
              key={call.id}
              input={call.input ?? ''}
              canExecute={canExecute}
              submit={(answers) =>
                submitAskUser(workspaceId, sessionId, {
                  reply_id: item.replyId,
                  tool_call_id: call.id,
                  answers,
                })
              }
            />
          ) : (
            <p key={call.id} role='alert'>
              此客户端无法处理工具 {call.name}。您可以停止生成。
            </p>
          )
        )
      ) : (
        <>
          {item.calls.map((call) => (
            <div key={call.id} className='space-y-1'>
              <p className='font-medium break-all'>{call.name}</p>
              <pre className='max-h-36 overflow-auto rounded bg-muted p-2 text-xs break-all whitespace-pre-wrap'>
                {call.input}
              </pre>
              {Boolean(call.suggested_rules?.length) && (
                <details className='text-muted-foreground'>
                  <summary>建议规则</summary>
                  <ul className='space-y-1 text-xs'>
                    {call.suggested_rules?.map((rule, i) => (
                      <li key={i} className='break-all'>
                        {String(rule.behavior ?? '')} ·{' '}
                        {String(rule.tool_name ?? call.name)} ·{' '}
                        {String(rule.rule_content ?? '全部参数')}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ))}
          {decision ? (
            <p role='status'>
              {decision === 'reject' ? '已提交拒绝' : '已提交允许'}
              ，等待回复继续。
            </p>
          ) : (
            <div className='flex flex-wrap gap-2'>
              <Button
                type='button'
                disabled={!canExecute || mutation.isPending}
                onClick={() => mutation.mutate('approve')}
              >
                允许一次
              </Button>
              <Button
                type='button'
                variant='outline'
                disabled={!canExecute || mutation.isPending}
                onClick={() => mutation.mutate('reject')}
              >
                拒绝
              </Button>
              {canSave && (
                <Button
                  type='button'
                  variant='outline'
                  disabled={!canExecute || mutation.isPending}
                  onClick={() => mutation.mutate('allow_always')}
                >
                  始终允许建议规则
                </Button>
              )}
            </div>
          )}
          {canSave && !decision && (
            <p className='text-xs text-muted-foreground'>
              始终允许只适用于列出的原生建议规则，仍受工作空间策略约束。
            </p>
          )}
          {mutation.error && (
            <p role='alert'>
              {formatApiErrorMessage(mutation.error, '未能提交审批，请重试。')}
            </p>
          )}
        </>
      )}
    </section>
  )
}

function AskUserForm({
  input,
  canExecute,
  submit,
}: {
  input: string
  canExecute: boolean
  submit: (answers: AskUserAnswerItem[]) => Promise<unknown>
}) {
  const group = useId()
  const questions = parseQuestions(input)
  const [answers, setAnswers] = useState<Record<number, AskUserAnswerItem>>({})
  const mutation = useMutation({ mutationFn: submit })
  const allAnswered = questions.every((_, index) =>
    Boolean(answers[index]?.selected?.length || answers[index]?.other?.trim())
  )
  if (!questions.length)
    return <p role='alert'>此问题格式无法显示。您可以停止生成。</p>
  if (mutation.isSuccess) return <p role='status'>已提交回答，等待回复继续。</p>
  return (
    <form
      aria-label='回答智能体的问题'
      className='space-y-3'
      onSubmit={(event) => {
        event.preventDefault()
        if (canExecute && allAnswered && !mutation.isPending)
          mutation.mutate(
            questions.map((_, i) => ({
              ...answers[i],
              other: answers[i].other?.trim() || null,
            }))
          )
      }}
    >
      {questions.map((q, i) => {
        const answer = answers[i] ?? {
          question: q.question,
          selected: [],
          other: '',
        }
        const selected = answer.selected ?? []
        const update = (patch: Partial<AskUserAnswerItem>) =>
          setAnswers((current) => ({
            ...current,
            [i]: { ...answer, ...patch },
          }))
        return (
          <fieldset
            key={q.question}
            disabled={!canExecute || mutation.isPending}
            className='min-w-0 space-y-1 rounded border px-2 pb-2'
          >
            <legend className='max-w-full px-1 font-medium break-words'>
              {q.question}
            </legend>
            {typeof q.context === 'string' && (
              <p className='break-words text-muted-foreground'>{q.context}</p>
            )}
            {q.options.map((option) => (
              <label
                key={option.label}
                className='flex min-h-10 items-center gap-2 rounded px-1 hover:bg-muted'
              >
                <input
                  name={group + '-' + i}
                  type={q.multi_select ? 'checkbox' : 'radio'}
                  checked={selected.includes(option.label)}
                  onChange={(event) => {
                    update(
                      q.multi_select
                        ? {
                            selected: event.target.checked
                              ? [...selected, option.label]
                              : selected.filter(
                                  (label) => label !== option.label
                                ),
                          }
                        : { selected: [option.label], other: '' }
                    )
                  }}
                />
                <span className='min-w-0 break-words'>
                  {option.label}
                  {typeof option.description === 'string' && (
                    <span className='block text-xs text-muted-foreground'>
                      {option.description}
                    </span>
                  )}
                  {selected.includes(option.label) &&
                    typeof option.preview === 'string' && (
                      <span className='block text-xs whitespace-pre-wrap'>
                        {option.preview}
                      </span>
                    )}
                </span>
              </label>
            ))}
            <label className='block space-y-1' htmlFor={group + i}>
              <span>其他（自行填写）</span>
              <Input
                id={group + i}
                maxLength={4000}
                value={answer.other ?? ''}
                onChange={(event) =>
                  update({
                    other: event.target.value,
                    ...(!q.multi_select &&
                      event.target.value && { selected: [] }),
                  })
                }
              />
            </label>
          </fieldset>
        )
      })}
      {mutation.error && (
        <p role='alert'>
          {formatApiErrorMessage(mutation.error, '未能提交回答，请重试。')}
        </p>
      )}
      <Button
        type='submit'
        disabled={!canExecute || !allAnswered || mutation.isPending}
      >
        提交回答
      </Button>
    </form>
  )
}
