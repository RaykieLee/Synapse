import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type {
  MailCondition,
  MailRuleConfig,
  ReplyPreview,
  RuleView,
  RunView,
  TrialResult,
  WorkspaceMailbox,
} from '@/modules/agentscope/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { apiRequest } from '@/lib/api-client'
import { synapseQueryKey } from '@/lib/query-keys'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

const fields = {
  sender: '发件人',
  recipient: '收件人',
  subject: '主题',
  body: '正文',
  attachment: '附件名称',
} as const
const blankCondition: MailCondition = {
  field: 'sender',
  operator: 'contains',
  value: '',
}
const emptyRule: MailRuleConfig = {
  name: '',
  account_id: '',
  conditions: [blankCondition],
  instruction: '',
  match_mode: 'all',
  session_mode: 'per_message',
  daily_limit: 20,
}

const runLabels: Record<string, string> = {
  queued: '等待执行',
  running: '正在执行',
  awaiting_runtime: '等待会话结果',
  runtime_unknown: '会话结果待核对',
  awaiting_approval: '待审批',
  approved: '已批准，等待发送',
  rejected: '已拒绝',
  sending: '正在发送',
  smtp_accepted: 'SMTP 已接收',
  send_unknown: '发送结果待核对',
  limited: '已达每日上限',
  revoked: '规则或权限已失效',
  blocked: '邮件发送受阻',
  failed: '执行失败',
}

export function MailRulesTab({
  agentId,
  workspaceId,
  readOnly,
}: {
  agentId: string
  workspaceId: string
  readOnly: boolean
}) {
  const user = useAuthStore((state) => state.user?.id)
  const tenant = useAuthStore((state) => state.tenantId)
  const root = synapseQueryKey(
    user,
    tenant,
    workspaceId,
    'agentscope-mail-rules',
    agentId
  )
  const client = useQueryClient()
  const api = '/ai/mail-rules'
  const target = `${api}/${agentId}`
  const rules = useQuery({
    queryKey: [...root, 'rules', target, workspaceId],
    queryFn: () => apiRequest<RuleView[]>(target, { workspaceId }),
  })
  const mailboxes = useQuery({
    queryKey: [...root, 'mailboxes', api, workspaceId],
    queryFn: () =>
      apiRequest<WorkspaceMailbox[]>(`${api}/mailboxes`, { workspaceId }),
    enabled: !readOnly,
  })
  const runs = useQuery({
    queryKey: [...root, 'runs', target, workspaceId],
    queryFn: () => apiRequest<RunView[]>(`${target}/runs`, { workspaceId }),
    refetchInterval: 5000,
  })
  const [editing, setEditing] = useState<RuleView>()
  const [review, setReview] = useState<RunView>()
  const reviewTrigger = useRef<HTMLButtonElement>(null)
  const runsHeading = useRef<HTMLHeadingElement>(null)
  const [draft, setDraft] = useState(emptyRule)
  const [trialVisible, setTrialVisible] = useState(false)
  const [sample, setSample] = useState({
    sender: '',
    recipients: '',
    subject: '',
    body: '',
    attachments: '',
  })
  const save = useMutation({
    mutationFn: ({
      record,
      config,
      enabled,
    }: {
      record?: RuleView
      config: MailRuleConfig
      enabled?: boolean
    }) =>
      record
        ? apiRequest<RuleView>(`${target}/${record.id}`, {
            workspaceId,
            method: 'PUT',
            body: {
              version: record.version,
              config,
              enabled: enabled ?? record.enabled,
            },
          })
        : apiRequest<RuleView>(target, {
            workspaceId,
            method: 'POST',
            body: config,
          }),
    onSuccess: async (saved) => {
      setEditing(saved)
      setDraft(saved.config)
      await client.invalidateQueries({ queryKey: root })
    },
  })
  const trial = useMutation({
    mutationFn: () =>
      apiRequest<TrialResult>(`${api}/trial`, {
        workspaceId,
        method: 'POST',
        body: {
          config: draft,
          sender: sample.sender,
          recipients: sample.recipients,
          subject: sample.subject,
          body: sample.body,
          attachment_names: sample.attachments
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean),
        },
      }),
  })

  function setCondition(index: number, patch: Partial<MailCondition>) {
    trial.reset()
    setDraft({
      ...draft,
      conditions: draft.conditions.map((condition, position) =>
        index === position ? { ...condition, ...patch } : condition
      ),
    })
  }

  return (
    <div className='space-y-4'>
      <h2 className='text-lg font-medium'>邮件触发规则</h2>
      {rules.isPending && <p>正在加载规则…</p>}
      {rules.isError && (
        <Button onClick={() => void rules.refetch()}>加载规则失败，重试</Button>
      )}
      {rules.isSuccess && !rules.data.length && <p>暂无规则。</p>}
      {rules.data?.map((rule) => (
        <div
          key={rule.id}
          className='flex flex-wrap items-center justify-between gap-2 rounded border p-3'
        >
          <div>
            {rule.config.name} · {rule.enabled ? '已启用' : '已停用'} · 版本{' '}
            {rule.version}
          </div>
          {!readOnly && (
            <div className='flex flex-wrap gap-2'>
              <Button
                variant='outline'
                onClick={() => {
                  setEditing(rule)
                  setDraft(rule.config)
                  trial.reset()
                }}
              >
                编辑规则
              </Button>
              <Button
                variant='outline'
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({
                    record: rule,
                    config: rule.config,
                    enabled: !rule.enabled,
                  })
                }
              >
                {rule.enabled ? '停用规则' : '启用规则'}
              </Button>
            </div>
          )}
        </div>
      ))}
      {!readOnly && (
        <form
          className='space-y-3 rounded border p-3'
          onSubmit={(event) => {
            event.preventDefault()
            save.mutate({ record: editing, config: draft })
          }}
        >
          <div className='flex items-center justify-between gap-2'>
            <h3 className='font-medium'>
              {editing ? '编辑邮件规则' : '新建邮件规则'}
            </h3>
            {editing && (
              <Button
                type='button'
                variant='outline'
                onClick={() => {
                  setEditing(undefined)
                  setDraft(emptyRule)
                  trial.reset()
                }}
              >
                新建规则
              </Button>
            )}
          </div>
          <label className='block space-y-1'>
            规则名称
            <Input
              required
              maxLength={120}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label className='block space-y-1'>
            授权邮箱
            <select
              aria-label='授权邮箱'
              required
              value={draft.account_id}
              className='block w-full rounded border bg-background p-2'
              onChange={(e) => {
                setDraft({ ...draft, account_id: e.target.value })
                trial.reset()
              }}
            >
              <option value=''>选择邮箱</option>
              {mailboxes.data?.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name} · {item.email}
                </option>
              ))}
            </select>
          </label>
          {mailboxes.isSuccess && !mailboxes.data.length && (
            <p>请联系租户管理员授权可用邮箱。</p>
          )}
          {mailboxes.isError && (
            <Button type='button' onClick={() => void mailboxes.refetch()}>
              邮箱加载失败，重试
            </Button>
          )}
          <label className='block space-y-1'>
            匹配方式
            <select
              aria-label='匹配方式'
              className='block w-full rounded border bg-background p-2'
              value={draft.match_mode}
              onChange={(e) => {
                setDraft({
                  ...draft,
                  match_mode: e.target.value === 'any' ? 'any' : 'all',
                })
                trial.reset()
              }}
            >
              <option value='all'>满足全部条件</option>
              <option value='any'>满足任意条件</option>
            </select>
          </label>
          <fieldset className='space-y-2'>
            <legend className='font-medium'>匹配条件</legend>
            {draft.conditions.map((condition, index) => (
              <div
                className='grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto]'
                key={index}
              >
                <select
                  aria-label={`条件 ${index + 1} 字段`}
                  className='rounded border bg-background p-2'
                  value={condition.field}
                  onChange={(e) =>
                    setCondition(index, {
                      field: e.target.value as MailCondition['field'],
                    })
                  }
                >
                  {Object.entries(fields).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`条件 ${index + 1} 运算符`}
                  className='rounded border bg-background p-2'
                  value={condition.operator}
                  onChange={(e) =>
                    setCondition(index, {
                      operator:
                        e.target.value === 'equals' ? 'equals' : 'contains',
                    })
                  }
                >
                  <option value='contains'>包含</option>
                  <option value='equals'>等于</option>
                </select>
                <Input
                  aria-label={`条件 ${index + 1} 值`}
                  required
                  maxLength={240}
                  value={condition.value}
                  onChange={(e) =>
                    setCondition(index, { value: e.target.value })
                  }
                />
                <Button
                  aria-label={`删除条件 ${index + 1}`}
                  type='button'
                  variant='outline'
                  disabled={draft.conditions.length === 1}
                  onClick={() => {
                    trial.reset()
                    setDraft({
                      ...draft,
                      conditions: draft.conditions.filter(
                        (_, position) => position !== index
                      ),
                    })
                  }}
                >
                  删除
                </Button>
              </div>
            ))}
            <Button
              type='button'
              variant='outline'
              disabled={draft.conditions.length >= 20}
              onClick={() =>
                setDraft({
                  ...draft,
                  conditions: [...draft.conditions, blankCondition],
                })
              }
            >
              添加条件
            </Button>
          </fieldset>
          <label className='block space-y-1'>
            执行指令
            <Textarea
              required
              maxLength={4000}
              rows={3}
              value={draft.instruction}
              onChange={(e) =>
                setDraft({ ...draft, instruction: e.target.value })
              }
            />
          </label>
          <label className='block space-y-1'>
            会话方式
            <select
              aria-label='会话方式'
              className='block w-full rounded border bg-background p-2'
              value={draft.session_mode}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  session_mode:
                    e.target.value === 'per_thread'
                      ? 'per_thread'
                      : 'per_message',
                })
              }
            >
              <option value='per_message'>每封邮件建新会话</option>
              <option value='per_thread'>按邮件线程复用会话</option>
            </select>
          </label>
          <label className='block space-y-1'>
            每日执行上限
            <Input
              type='number'
              required
              min={1}
              max={100}
              value={draft.daily_limit}
              onChange={(e) =>
                setDraft({ ...draft, daily_limit: Number(e.target.value) })
              }
            />
          </label>
          <div className='flex flex-wrap gap-2'>
            <Button type='submit' disabled={save.isPending}>
              保存规则
            </Button>
            <Button
              type='button'
              variant='outline'
              onClick={() => setTrialVisible(!trialVisible)}
            >
              试跑规则
            </Button>
          </div>
          {save.isError && <p role='alert'>保存失败，请检查授权与规则版本。</p>}
          {save.isSuccess && <p role='status'>规则已保存。</p>}
          {trialVisible && (
            <fieldset className='space-y-2 rounded border p-3'>
              <legend className='font-medium'>样例邮件</legend>
              {Object.entries({
                sender: '样例发件人',
                recipients: '样例收件人',
                subject: '样例主题',
                body: '样例正文',
                attachments: '样例附件名称（逗号分隔）',
              }).map(([key, label]) => (
                <label className='block space-y-1' key={key}>
                  {label}
                  <Input
                    value={sample[key as keyof typeof sample]}
                    onChange={(e) => {
                      setSample({ ...sample, [key]: e.target.value })
                      trial.reset()
                    }}
                  />
                </label>
              ))}
              <Button
                type='button'
                variant='outline'
                disabled={trial.isPending}
                onClick={() => trial.mutate()}
              >
                检查匹配
              </Button>
              {trial.isError && (
                <p role='alert'>试跑失败，请核对邮箱和条件。</p>
              )}
              {trial.data && (
                <p role='status'>
                  {trial.data.matched ? '匹配规则' : '未匹配规则'} ·{' '}
                  {trial.data.conditions.filter(Boolean).length}/
                  {trial.data.conditions.length} 项条件匹配
                </p>
              )}
            </fieldset>
          )}
        </form>
      )}
      <h3 ref={runsHeading} tabIndex={-1} className='font-medium'>
        邮件触发记录
      </h3>
      {runs.isError && (
        <Button onClick={() => void runs.refetch()}>
          运行记录加载失败，重试
        </Button>
      )}
      {runs.isSuccess && !runs.data.length && <p>暂无邮件触发记录。</p>}
      <ul className='space-y-2'>
        {runs.data?.map((run) => (
          <li
            key={run.id}
            className='flex flex-wrap items-center gap-2 rounded border p-3'
          >
            <span>
              规则版本 {run.rule_version} ·{' '}
              {runLabels[run.status] ?? run.status}
            </span>
            {run.status === 'send_unknown' && run.outgoing_message_id && (
              <span className='text-sm break-all text-muted-foreground'>
                {run.outgoing_message_id}
              </span>
            )}
            {run.session_id && (
              <Button asChild variant='outline' size='sm'>
                <Link
                  to='/w/$workspaceId/chat'
                  params={{ workspaceId }}
                  search={{ sessionId: run.session_id }}
                >
                  查看会话
                </Link>
              </Button>
            )}
            {run.status === 'awaiting_approval' && !readOnly && (
              <Button
                size='sm'
                onClick={(event) => {
                  reviewTrigger.current = event.currentTarget
                  setReview(run)
                }}
              >
                审核回复
              </Button>
            )}
          </li>
        ))}
      </ul>
      {review && (
        <ReplyReview
          key={review.id}
          workspaceId={workspaceId}
          url={`${target}/runs/${review.id}/reply`}
          queryKey={[...root, 'review', review.id]}
          onClose={() => setReview(undefined)}
          onRestoreFocus={() => {
            const trigger = reviewTrigger.current
            if (trigger?.isConnected) trigger.focus()
            else runsHeading.current?.focus()
          }}
          onDecided={() => {
            setReview(undefined)
            void runs.refetch()
          }}
        />
      )}
    </div>
  )
}

function ReplyReview({
  workspaceId,
  url,
  queryKey,
  onClose,
  onRestoreFocus,
  onDecided,
}: {
  workspaceId: string
  url: string
  queryKey: readonly unknown[]
  onClose: () => void
  onRestoreFocus: () => void
  onDecided: () => void
}) {
  const [draft, setDraft] = useState<string>()
  const preview = useQuery({
    queryKey: [...queryKey, url, workspaceId],
    queryFn: () => apiRequest<ReplyPreview>(url, { workspaceId }),
    gcTime: 0,
  })
  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject') =>
      apiRequest<RunView>(url, {
        method: 'POST',
        workspaceId,
        body:
          decision === 'approve'
            ? { decision, draft: draft ?? preview.data?.draft }
            : { decision },
      }),
    onSuccess: onDecided,
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !decide.isPending) onClose()
      }}
    >
      <DialogContent
        className='max-h-[90vh] overflow-y-auto sm:max-w-2xl'
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onRestoreFocus()
        }}
      >
        <DialogTitle>审核邮件回复</DialogTitle>
        <DialogDescription>核对原邮件、收件人和回复草稿后决定是否发送。</DialogDescription>
        {preview.isPending && <p role='status'>正在读取草稿…</p>}
        {preview.isError && (
          <Button variant='outline' onClick={() => void preview.refetch()}>
            草稿加载失败，重试
          </Button>
        )}
        {preview.isSuccess && (
          <>
            <p className='break-all'>回复至 {preview.data.sender}</p>
            <p className='break-words'>{preview.data.subject}</p>
            <details className='rounded border p-2'>
              <summary>查看原邮件</summary>
              <pre className='mt-2 font-sans break-words whitespace-pre-wrap'>
                {preview.data.original_text}
              </pre>
            </details>
            <label className='space-y-1'>
              回复草稿
              <Textarea
                rows={7}
                maxLength={20000}
                value={draft ?? preview.data.draft}
                onChange={(event) => setDraft(event.target.value)}
              />
            </label>
            {decide.isError && (
              <p role='alert'>提交失败，请确认规则仍启用且邮箱授权有效。</p>
            )}
            <div className='flex flex-wrap justify-end gap-2'>
              <Button
                variant='outline'
                disabled={decide.isPending}
                onClick={() => decide.mutate('reject')}
              >
                拒绝回复
              </Button>
              <Button
                disabled={
                  decide.isPending || !(draft ?? preview.data.draft).trim()
                }
                onClick={() => decide.mutate('approve')}
              >
                批准并发送
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
