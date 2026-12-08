import { useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type {
  Participant,
  ProcedureStep,
  WorkflowView,
  WorkflowWrite,
} from './api/generated'

export type WorkflowKind = WorkflowWrite['workflow']['kind']

export const kindLabels: Record<WorkflowKind, string> = {
  chat: '单智能体',
  team: '团队协作',
  goal: '目标验收',
  sop: '标准作业流程',
}

export const kindHelp: Record<WorkflowKind, string> = {
  chat: '由一个智能体处理输入并给出结果。',
  team: '由负责人分派任务，成员独立处理，负责人汇总结果。',
  goal: '由执行者提交结果，验收者按标准评审并反馈。',
  sop: '按顺序运行步骤，将每一步的交接内容传给下一步。',
}

function participant(name: string, instructions = ''): Participant {
  return { name, instructions, human_confirmation: false }
}

function newStep(index: number): ProcedureStep {
  return {
    title: `步骤 ${index}`,
    instructions: '',
    executor: participant(`执行者 ${index}`),
    verifier: null,
    max_attempts: 3,
  }
}

function initialWorkflow(kind: WorkflowKind): WorkflowWrite['workflow'] {
  switch (kind) {
    case 'chat':
      return { kind, agent: participant('助手') }
    case 'team':
      return {
        kind,
        leader: participant('负责人'),
        members: [participant('成员 1')],
      }
    case 'goal':
      return {
        kind,
        executor: participant('执行者'),
        verifier: participant('验收者'),
        max_attempts: 3,
      }
    case 'sop':
      return { kind, steps: [newStep(1), newStep(2)] }
  }
}

function ParticipantEditor({
  label,
  value,
  onChange,
}: {
  label: string
  value: Participant
  onChange: (participant: Participant) => void
}) {
  return (
    <fieldset className='grid gap-3 rounded-lg border p-4'>
      <legend className='px-1 text-sm font-medium'>{label}</legend>
      <label className='grid gap-2 text-sm'>
        角色名称
        <Input
          required
          value={value.name}
          maxLength={80}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
        />
      </label>
      <label className='grid gap-2 text-sm'>
        职责和指令
        <Textarea
          required
          value={value.instructions}
          maxLength={8000}
          rows={3}
          onChange={(event) =>
            onChange({ ...value, instructions: event.target.value })
          }
        />
      </label>
      <label className='flex items-center gap-2 text-sm'>
        <input
          type='checkbox'
          checked={value.human_confirmation ?? false}
          onChange={(event) =>
            onChange({ ...value, human_confirmation: event.target.checked })
          }
        />
        可发起人工确认
      </label>
    </fieldset>
  )
}

function Attempts({
  value,
  onChange,
}: {
  value: number
  onChange: (value: number) => void
}) {
  return (
    <label className='flex items-center justify-between gap-3 text-sm'>
      最多尝试次数
      <Input
        className='w-24'
        type='number'
        required
        min={1}
        max={6}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  )
}

export function WorkflowEditor({
  initial,
  fixedKind,
  busy,
  error,
  onClose,
  onSave,
}: {
  initial?: WorkflowView
  fixedKind?: WorkflowKind
  busy: boolean
  error?: string
  onClose: () => void
  onSave: (value: WorkflowWrite) => void
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [modelRoute, setModelRoute] = useState(initial?.model_route ?? '')
  const [workflow, setWorkflow] = useState(
    initial?.workflow ?? initialWorkflow(fixedKind ?? 'team')
  )

  function submit(event: FormEvent) {
    event.preventDefault()
    onSave({ title: title.trim(), model_route: modelRoute.trim(), workflow })
  }

  function changeStep(index: number, step: ProcedureStep) {
    if (workflow.kind !== 'sop') return
    setWorkflow({
      ...workflow,
      steps: workflow.steps.map((item, itemIndex) =>
        index === itemIndex ? step : item
      ),
    })
  }

  function moveStep(index: number, offset: number) {
    if (workflow.kind !== 'sop') return
    const next = workflow.steps.slice()
    const [step] = next.splice(index, 1)
    next.splice(index + offset, 0, step)
    setWorkflow({ ...workflow, steps: next })
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent className='max-h-[90dvh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle>{initial ? '编辑流程' : '新建流程'}</DialogTitle>
          <DialogDescription>{kindHelp[workflow.kind]}</DialogDescription>
        </DialogHeader>
        <form className='grid gap-4' onSubmit={submit}>
          <div className='grid gap-3 sm:grid-cols-2'>
            <label className='grid gap-2 text-sm'>
              流程名称
              <Input
                required
                autoFocus
                maxLength={80}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className='grid gap-2 text-sm'>
              流程类型
              <select
                className='h-9 rounded-md border bg-background px-3'
                value={workflow.kind}
                disabled={Boolean(fixedKind)}
                onChange={(event) =>
                  setWorkflow(
                    initialWorkflow(event.target.value as WorkflowKind)
                  )
                }
              >
                {Object.entries(kindLabels).map(([kind, name]) => (
                  <option key={kind} value={kind}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className='grid gap-2 text-sm'>
            网关模型或路由组
            <Input
              required
              maxLength={160}
              value={modelRoute}
              onChange={(event) => setModelRoute(event.target.value)}
              placeholder='路由组标识或 供应商/模型'
            />
          </label>
          {workflow.kind === 'chat' && (
            <ParticipantEditor
              label='智能体'
              value={workflow.agent}
              onChange={(agent) => setWorkflow({ ...workflow, agent })}
            />
          )}
          {workflow.kind === 'team' && (
            <>
              <ParticipantEditor
                label='负责人'
                value={workflow.leader}
                onChange={(leader) => setWorkflow({ ...workflow, leader })}
              />
              {workflow.members.map((member, index) => (
                <div key={index} className='grid gap-2'>
                  <ParticipantEditor
                    label={`成员 ${index + 1}`}
                    value={member}
                    onChange={(value) =>
                      setWorkflow({
                        ...workflow,
                        members: workflow.members.map((item, itemIndex) =>
                          itemIndex === index ? value : item
                        ),
                      })
                    }
                  />
                  {workflow.members.length > 1 && (
                    <Button
                      type='button'
                      variant='ghost'
                      className='justify-self-end'
                      onClick={() =>
                        setWorkflow({
                          ...workflow,
                          members: workflow.members.filter(
                            (_, itemIndex) => itemIndex !== index
                          ),
                        })
                      }
                    >
                      <Trash2 aria-hidden='true' />
                      移除成员
                    </Button>
                  )}
                </div>
              ))}
              <Button
                type='button'
                variant='outline'
                disabled={workflow.members.length >= 8}
                onClick={() =>
                  setWorkflow({
                    ...workflow,
                    members: [
                      ...workflow.members,
                      participant(`成员 ${workflow.members.length + 1}`),
                    ],
                  })
                }
              >
                <Plus aria-hidden='true' />
                添加成员
              </Button>
            </>
          )}
          {workflow.kind === 'goal' && (
            <>
              <ParticipantEditor
                label='执行者'
                value={workflow.executor}
                onChange={(executor) => setWorkflow({ ...workflow, executor })}
              />
              <ParticipantEditor
                label='验收者与验收标准'
                value={workflow.verifier}
                onChange={(verifier) => setWorkflow({ ...workflow, verifier })}
              />
              <Attempts
                value={workflow.max_attempts ?? 3}
                onChange={(max_attempts) =>
                  setWorkflow({ ...workflow, max_attempts })
                }
              />
            </>
          )}
          {workflow.kind === 'sop' && (
            <>
              {workflow.steps.map((step, index) => (
                <section
                  key={index}
                  className='grid gap-3 rounded-lg border p-4'
                >
                  <div className='flex items-center justify-between gap-2'>
                    <h3 className='text-sm font-semibold'>第 {index + 1} 步</h3>
                    <div className='flex gap-1'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        aria-label='上移步骤'
                        disabled={index === 0}
                        onClick={() => moveStep(index, -1)}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        aria-label='下移步骤'
                        disabled={index === workflow.steps.length - 1}
                        onClick={() => moveStep(index, 1)}
                      >
                        <ArrowDown />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        aria-label='移除步骤'
                        disabled={workflow.steps.length === 1}
                        onClick={() =>
                          setWorkflow({
                            ...workflow,
                            steps: workflow.steps.filter(
                              (_, itemIndex) => itemIndex !== index
                            ),
                          })
                        }
                      >
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  <label className='grid gap-2 text-sm'>
                    步骤名称
                    <Input
                      required
                      maxLength={80}
                      value={step.title}
                      onChange={(event) =>
                        changeStep(index, {
                          ...step,
                          title: event.target.value,
                        })
                      }
                    />
                  </label>
                  <label className='grid gap-2 text-sm'>
                    步骤要求与交接内容
                    <Textarea
                      required
                      maxLength={8000}
                      rows={3}
                      value={step.instructions}
                      onChange={(event) =>
                        changeStep(index, {
                          ...step,
                          instructions: event.target.value,
                        })
                      }
                    />
                  </label>
                  <ParticipantEditor
                    label='步骤执行者'
                    value={step.executor}
                    onChange={(executor) =>
                      changeStep(index, { ...step, executor })
                    }
                  />
                  <label className='flex items-center gap-2 text-sm'>
                    <input
                      type='checkbox'
                      checked={Boolean(step.verifier)}
                      onChange={(event) =>
                        changeStep(index, {
                          ...step,
                          verifier: event.target.checked
                            ? participant('验收者')
                            : null,
                        })
                      }
                    />
                    添加步骤验收
                  </label>
                  {step.verifier && (
                    <ParticipantEditor
                      label='步骤验收者'
                      value={step.verifier}
                      onChange={(verifier) =>
                        changeStep(index, { ...step, verifier })
                      }
                    />
                  )}
                  <Attempts
                    value={step.max_attempts ?? 3}
                    onChange={(max_attempts) =>
                      changeStep(index, { ...step, max_attempts })
                    }
                  />
                </section>
              ))}
              <Button
                type='button'
                variant='outline'
                disabled={workflow.steps.length >= 10}
                onClick={() =>
                  setWorkflow({
                    ...workflow,
                    steps: [
                      ...workflow.steps,
                      newStep(workflow.steps.length + 1),
                    ],
                  })
                }
              >
                <Plus aria-hidden='true' />
                添加步骤
              </Button>
            </>
          )}
          {error && (
            <p className='text-sm text-destructive' role='alert'>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={onClose}
            >
              取消
            </Button>
            <Button type='submit' disabled={busy}>
              {busy ? '保存中…' : '保存流程'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
