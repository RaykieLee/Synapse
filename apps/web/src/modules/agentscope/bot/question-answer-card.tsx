import { useId, useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { CheckCircle2, HelpCircle, Loader2, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  RadioGroup,
  RadioGroupItem,
} from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { createUuid } from '@/lib/uuid'
import {
  answerBotQuestion,
  type BotQuestion,
  type BotQuestionAnswer,
  type BotQuestionAnswerRequest,
  type BotQuestionOption,
  type BotQuestionSpec,
} from '../api/bots'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { RequestIdCopyLine } from '../shared-badges'
import { formatBotDateTime } from './keys'

function questionSpecLabel(spec: BotQuestionSpec, index: number): string {
  for (const key of ['question', 'header', 'prompt'] as const) {
    const value = spec[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return `问题 ${index + 1}`
}

function optionLabel(option: BotQuestionOption | string): string {
  if (typeof option === 'string') return option.trim()
  const value = option.label ?? option.value ?? ''
  return String(value).trim()
}

function optionDescription(option: BotQuestionOption | string): string | null {
  if (typeof option === 'string') return null
  const value = option.description
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function specOptions(spec: BotQuestionSpec): string[] {
  const raw = Array.isArray(spec.options) ? spec.options : []
  return raw.map(optionLabel).filter(Boolean)
}

function specIsMulti(spec: BotQuestionSpec): boolean {
  return Boolean(spec.multi_select || spec.multiSelect || spec.multiple)
}

export interface QuestionAnswerCardProps {
  workspaceId: string
  botId: string
  itemId: string | null
  question: BotQuestion
  canExecute: boolean
  onAnswered?: () => void
  className?: string
}

export function QuestionAnswerCard({
  workspaceId,
  botId,
  itemId,
  question,
  canExecute,
  onAnswered,
  className,
}: QuestionAnswerCardProps) {
  const baseId = useId()
  const [selections, setSelections] = useState<Record<number, string[]>>({})
  const [otherTexts, setOtherTexts] = useState<Record<number, string>>({})
  const [textFallback, setTextFallback] = useState('')
  const [formError, setFormError] = useState<string | null>(null)

  const specs = useMemo(
    () => (Array.isArray(question.questions) ? question.questions : []),
    [question.questions],
  )
  const isOpen = question.status === 'open'
  const answered = question.status === 'answered' || question.status === 'closed'

  const mutation = useMutation({
    mutationFn: (payload: BotQuestionAnswerRequest) => {
      if (!itemId) {
        return Promise.reject(new Error('该提问未关联任务，请在任务中继续处理'))
      }
      return answerBotQuestion({
        workspaceId,
        botId,
        itemId,
        questionId: question.id,
        body: payload,
        requestId: createUuid(),
      })
    },
    onSuccess: () => {
      setFormError(null)
      toast.success('答复已提交，Bot 将继续执行')
      onAnswered?.()
    },
    onError: (error) => {
      setFormError(formatApiErrorMessage(error, '提交答复失败，请重试'))
    },
  })

  const setSingle = (index: number, value: string) => {
    setSelections((prev) => ({ ...prev, [index]: [value] }))
    setFormError(null)
  }

  const toggleMulti = (index: number, value: string, checked: boolean) => {
    setSelections((prev) => {
      const current = new Set(prev[index] ?? [])
      if (checked) current.add(value)
      else current.delete(value)
      return { ...prev, [index]: Array.from(current) }
    })
    setFormError(null)
  }

  const setOther = (index: number, value: string) => {
    setOtherTexts((prev) => ({ ...prev, [index]: value }))
    setFormError(null)
  }

  const handleSubmit = () => {
    if (!isOpen || !canExecute || mutation.isPending || !itemId) return
    if (specs.length === 0) {
      const cleaned = textFallback.trim()
      if (!cleaned) {
        setFormError('请输入答复内容')
        return
      }
      mutation.mutate({ answer_text: cleaned })
      return
    }
    const answers: BotQuestionAnswer[] = []
    for (let index = 0; index < specs.length; index += 1) {
      const spec = specs[index]
      const selected = selections[index] ?? []
      const other = (otherTexts[index] ?? '').trim()
      if (!selected.length && !other) {
        setFormError(`请回答“${questionSpecLabel(spec, index)}”`)
        return
      }
      answers.push({
        question: questionSpecLabel(spec, index),
        selected,
        other: other || null,
      })
    }
    mutation.mutate({ answers })
  }

  if (!isOpen) {
    return (
      <Card className={cn('border-emerald-500/25', className)}>
        <CardHeader className='pb-2'>
          <div className='flex flex-wrap items-center gap-2'>
            {answered ? (
              <CheckCircle2
                className='size-4 text-emerald-600 dark:text-emerald-400'
                aria-hidden='true'
              />
            ) : (
              <HelpCircle
                className='text-muted-foreground size-4'
                aria-hidden='true'
              />
            )}
            <CardTitle className='text-sm font-medium'>已答复并恢复执行</CardTitle>
            <Badge variant='outline' className='font-normal'>
              {question.status}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className='space-y-2 text-sm'>
          <p className='text-muted-foreground whitespace-pre-wrap'>
            {question.prompt}
          </p>
          <div className='bg-muted/50 rounded-md border p-2.5 whitespace-pre-wrap'>
            {question.answer_text?.trim() ||
              JSON.stringify(question.answers ?? [], null, 2)}
          </div>
          {question.answered_at && (
            <p className='text-muted-foreground text-xs'>
              答复时间：{formatBotDateTime(question.answered_at)}
            </p>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card
      className={cn('border-orange-500/35', className)}
      aria-label='Bot 人工提问'
    >
      <CardHeader className='space-y-2 pb-3'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='flex size-7 items-center justify-center rounded-full bg-orange-500/15 text-orange-700 dark:text-orange-300'>
            <HelpCircle className='size-4' aria-hidden='true' />
          </span>
          <CardTitle className='text-base'>Bot 需要你的决定</CardTitle>
          <Badge variant='outline' className='font-normal'>
            等待答复
          </Badge>
        </div>
        <p className='text-muted-foreground text-sm whitespace-pre-wrap'>
          {question.prompt || 'Bot 已暂停并等待你的答复后再继续执行。'}
        </p>
      </CardHeader>
      <CardContent className='space-y-4'>
        {specs.length === 0 ? (
          <div className='space-y-1.5'>
            <Label htmlFor={`${baseId}-fallback`}>答复内容</Label>
            <Textarea
              id={`${baseId}-fallback`}
              value={textFallback}
              onChange={(event) => {
                setTextFallback(event.target.value)
                setFormError(null)
              }}
              placeholder='请输入你的决定或补充说明'
              rows={3}
              disabled={!canExecute || mutation.isPending}
            />
          </div>
        ) : (
          specs.map((spec, index) => {
            const label = questionSpecLabel(spec, index)
            const options = specOptions(spec)
            const multi = specIsMulti(spec)
            const selected = selections[index] ?? []
            const header =
              typeof spec.header === 'string' && spec.header.trim()
                ? spec.header.trim()
                : null
            return (
              <fieldset
                key={`${label}-${index}`}
                className='space-y-2 rounded-lg border p-3'
              >
                <legend className='px-1 text-sm font-medium'>
                  {label}
                </legend>
                {header && header !== label && (
                  <p className='text-muted-foreground text-xs'>{header}</p>
                )}
                {options.length > 0 &&
                  (multi ? (
                    <div className='space-y-2'>
                      {options.map((option, optionIndex) => {
                        const id = `${baseId}-${index}-${optionIndex}`
                        const opt = spec.options?.[optionIndex]
                        const description = opt
                          ? optionDescription(opt)
                          : null
                        return (
                          <div
                            key={id}
                            className='flex items-start gap-2 rounded-md p-1.5 hover:bg-muted/50'
                          >
                            <Checkbox
                              id={id}
                              checked={selected.includes(option)}
                              onCheckedChange={(checked) =>
                                toggleMulti(index, option, checked === true)
                              }
                              disabled={!canExecute || mutation.isPending}
                            />
                            <div className='space-y-0.5'>
                              <Label htmlFor={id} className='font-normal'>
                                {option}
                              </Label>
                              {description && (
                                <p className='text-muted-foreground text-xs'>
                                  {description}
                                </p>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <RadioGroup
                      value={selected[0] ?? ''}
                      onValueChange={(value) => setSingle(index, value)}
                      disabled={!canExecute || mutation.isPending}
                      className='space-y-1'
                    >
                      {options.map((option, optionIndex) => {
                        const id = `${baseId}-${index}-${optionIndex}`
                        const opt = spec.options?.[optionIndex]
                        const description = opt
                          ? optionDescription(opt)
                          : null
                        return (
                          <div
                            key={id}
                            className='flex items-start gap-2 rounded-md p-1.5 hover:bg-muted/50'
                          >
                            <RadioGroupItem id={id} value={option} />
                            <div className='space-y-0.5'>
                              <Label htmlFor={id} className='font-normal'>
                                {option}
                              </Label>
                              {description && (
                                <p className='text-muted-foreground text-xs'>
                                  {description}
                                </p>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </RadioGroup>
                  ))}
                <div className='space-y-1'>
                  <Label
                    htmlFor={`${baseId}-other-${index}`}
                    className='text-muted-foreground text-xs font-normal'
                  >
                    {options.length > 0
                      ? '其他说明（可选）'
                      : '你的答复（必填）'}
                  </Label>
                  <Input
                    id={`${baseId}-other-${index}`}
                    value={otherTexts[index] ?? ''}
                    onChange={(event) => setOther(index, event.target.value)}
                    placeholder={
                      options.length > 0
                        ? '补充说明或自定义选项'
                        : '请输入答复'
                    }
                    disabled={!canExecute || mutation.isPending}
                  />
                </div>
              </fieldset>
            )
          })
        )}

        {formError && (
          <Alert variant='destructive' role='alert'>
            <AlertTitle>无法提交答复</AlertTitle>
            <AlertDescription>{formError}</AlertDescription>
          </Alert>
        )}
        {mutation.isError && (
          <Alert variant='destructive' role='alert'>
            <AlertTitle>提交答复失败</AlertTitle>
            <AlertDescription>
              {formatApiErrorMessage(mutation.error, '请稍后重试')}
              <RequestIdCopyLine
                requestId={extractErrorRequestId(mutation.error)}
              />
            </AlertDescription>
          </Alert>
        )}
        <div className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
          <p className='text-muted-foreground text-xs'>
            提交后 Bot 将从暂停点继续执行；同一答复重复提交不会重复启动执行。
          </p>
          <Button
            type='button'
            onClick={handleSubmit}
            disabled={
              !canExecute ||
              mutation.isPending ||
              mutation.isSuccess ||
              !itemId
            }
            className='min-h-11 shrink-0 gap-1.5 sm:min-h-9'
          >
            {mutation.isPending ? (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            ) : (
              <Send className='size-4' aria-hidden='true' />
            )}
            <span>
              {mutation.isPending
                ? '提交中…'
                : mutation.isSuccess
                  ? '已提交'
                  : '提交答复并继续'}
            </span>
          </Button>
        </div>
        {!canExecute && (
          <p className='text-muted-foreground text-xs'>
            当前账号缺少 agent:execute 权限，仅可查看该提问。
          </p>
        )}
      </CardContent>
    </Card>
  )
}
