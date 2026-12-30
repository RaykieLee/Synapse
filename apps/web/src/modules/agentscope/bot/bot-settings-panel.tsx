import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  Brain,
  Info,
  Loader2,
  PauseCircle,
  Save,
  Settings2,
  Share2,
  Trash2,
  UserRound,
} from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { listWorkspaceMembers } from '@/modules/platform/api/workspaces'
import { createUuid } from '@/lib/uuid'
import { synapseQueryKey } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { listAgents, type AgentPublic } from '../api/agents'
import {
  createBot,
  createBotShare,
  deleteBotShare,
  listBotShares,
  updateBot,
  type BotPublic,
} from '../api/bots'
import { listCredentials } from '../api/credentials'
import {
  extractErrorRequestId,
  formatApiErrorMessage,
} from '../api/request-meta'
import { ModelSelector } from '../model-selector'
import { RequestIdCopyLine } from '../shared-badges'
import type { BotQueryScope } from './keys'

interface BotFormState {
  name: string
  description: string
  identity: string
  agentId: string
  credentialId: string
  model: string
  memoryEnabled: boolean
  paused: boolean
}

function formFromBot(bot: BotPublic | null): BotFormState {
  return {
    name: bot?.name ?? '',
    description: bot?.description ?? '',
    identity: bot?.identity ?? '',
    agentId: bot?.agent_id ?? '',
    credentialId: bot?.credential_id ?? '',
    model: bot?.model ?? '',
    memoryEnabled: bot?.memory_enabled ?? true,
    paused: bot?.paused ?? false,
  }
}

export interface BotSettingsFormProps {
  workspaceId: string
  scope: BotQueryScope
  bot: BotPublic | null
  canConfigure: boolean
  onSaved: (bot: BotPublic, created: boolean) => void
  onCancel?: () => void
  submitLabel?: string
}

export function BotSettingsForm({
  workspaceId,
  scope,
  bot,
  canConfigure,
  onSaved,
  onCancel,
  submitLabel,
}: BotSettingsFormProps) {
  const baseId = useId()
  const [form, setForm] = useState<BotFormState>(() => formFromBot(bot))
  const [formError, setFormError] = useState<string | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)

  const agentsQuery = useQuery({
    queryKey: synapseQueryKey(
      scope.userId,
      scope.tenantId,
      workspaceId,
      'agentscope',
      'agents',
    ),
    queryFn: () => listAgents({ workspaceId }),
  })
  const credentialsQuery = useQuery({
    queryKey: synapseQueryKey(
      scope.userId,
      scope.tenantId,
      workspaceId,
      'agentscope',
      'credentials',
    ),
    queryFn: () => listCredentials({ workspaceId }),
  })

  const agents = agentsQuery.data?.items ?? []
  const credentials = credentialsQuery.data?.items ?? []

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        identity: form.identity.trim(),
        agent_id: form.agentId,
        credential_id: form.credentialId || null,
        model: form.model.trim() || null,
        memory_enabled: form.memoryEnabled,
      }
      if (bot) {
        return updateBot({
          workspaceId,
          botId: bot.id,
          body: {
            ...payload,
            paused: form.paused,
          },
        })
      }
      return createBot({
        workspaceId,
        body: payload,
      })
    },
    onSuccess: (saved) => {
      setFormError(null)
      setValidationError(null)
      toast.success(bot ? 'Bot 配置已更新' : 'Bot 已创建', { position: 'top-center' })
      onSaved(saved, !bot)
    },
    onError: (error) => {
      setFormError(formatApiErrorMessage(error, '保存 Bot 配置失败'))
    },
  })

  const handleAgentChange = (nextAgentId: string) => {
    const agent: AgentPublic | undefined = agents.find(
      (item) => item.id === nextAgentId,
    )
    const canUseDefaultCredential = Boolean(
      agent?.default_credential_available &&
        agent.default_credential_id &&
        agent.default_model,
    )
    setForm((previous) => ({
      ...previous,
      agentId: nextAgentId,
      ...(canUseDefaultCredential
        ? {
            credentialId: agent?.default_credential_id ?? '',
            model: agent?.default_model ?? '',
          }
        : {}),
    }))
    setValidationError(null)
    setFormError(null)
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (!canConfigure || saveMutation.isPending) return
    if (!form.name.trim()) {
      setValidationError('请输入 1–120 个字符的 Bot 名称')
      return
    }
    if (form.name.trim().length > 120) {
      setValidationError('Bot 名称不能超过 120 个字符')
      return
    }
    if (form.description.trim().length > 4000) {
      setValidationError('Bot 简介不能超过 4000 个字符')
      return
    }
    if (form.identity.trim().length > 16000) {
      setValidationError('Bot 身份设定不能超过 16000 个字符')
      return
    }
    if (!form.agentId) {
      setValidationError('请选择 Bot 使用的智能体')
      return
    }
    setValidationError(null)
    setFormError(null)
    saveMutation.mutate()
  }

  const disabled = !canConfigure || saveMutation.isPending

  return (
    <form className='space-y-5' onSubmit={handleSubmit}>
      {!canConfigure && (
        <Alert>
          <AlertTitle>只读模式</AlertTitle>
          <AlertDescription>
            当前账号缺少 agent:configure 权限，无法创建或修改 Bot 配置。
          </AlertDescription>
        </Alert>
      )}

      {bot && (
        <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs'>
          <span className='flex items-center gap-1'>
            <UserRound className='size-3.5' aria-hidden='true' />
            所有者：{bot.owner_display_name || '当前账号'}
          </span>
          <span>版本：v{bot.version}</span>
          <Badge variant='outline' className='font-normal'>
            {bot.paused ? '已暂停' : '运行中'}
          </Badge>
        </div>
      )}

      <section className='space-y-4'>
        <div className='space-y-1'>
          <h3 className='text-sm font-semibold'>基础信息与身份</h3>
          <p className='text-muted-foreground text-xs'>
            身份设定会用于每次执行，但不会替代智能体的系统设定。
          </p>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor={`${baseId}-name`}>Bot 名称</Label>
          <Input
            id={`${baseId}-name`}
            value={form.name}
            onChange={(event) => {
              setForm((previous) => ({
                ...previous,
                name: event.target.value,
              }))
              setValidationError(null)
            }}
            placeholder='例如：发布助手'
            maxLength={120}
            disabled={disabled}
            required
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor={`${baseId}-description`}>简介</Label>
          <Textarea
            id={`${baseId}-description`}
            value={form.description}
            onChange={(event) =>
              setForm((previous) => ({
                ...previous,
                description: event.target.value,
              }))
            }
            placeholder='说明这个 Bot 负责什么，便于在多个 Bot 之间区分'
            rows={2}
            maxLength={4000}
            disabled={disabled}
          />
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor={`${baseId}-identity`}>身份设定</Label>
          <Textarea
            id={`${baseId}-identity`}
            value={form.identity}
            onChange={(event) =>
              setForm((previous) => ({
                ...previous,
                identity: event.target.value,
              }))
            }
            placeholder='例如：你是团队发布协调员，先确认风险，再汇总结果；遇到不确定决策必须向用户提问。'
            rows={6}
            maxLength={16000}
            disabled={disabled}
          />
          <p className='text-muted-foreground text-xs'>
            建议写明角色、工作方式、边界与升级条件。可在任务中填写“完成标准”来定义业务验收。
          </p>
        </div>
      </section>

      <section className='space-y-4 rounded-xl border p-4'>
        <div className='space-y-1'>
          <h3 className='text-sm font-semibold'>智能体与运行配置</h3>
          <p className='text-muted-foreground text-xs'>
            复用已有智能体、工具、记忆与模型配置；未单独选择模型时继承智能体默认配置。
          </p>
        </div>

        {agentsQuery.isLoading ? (
          <p className='text-muted-foreground text-sm'>正在加载可用智能体…</p>
        ) : agentsQuery.isError ? (
          <Alert variant='destructive' role='alert'>
            <AlertTitle>加载智能体失败</AlertTitle>
            <AlertDescription className='space-y-2'>
              {formatApiErrorMessage(
                agentsQuery.error,
                '无法读取当前工作空间智能体',
              )}
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={() => void agentsQuery.refetch()}
              >
                重试
              </Button>
            </AlertDescription>
          </Alert>
        ) : agents.length === 0 ? (
          <Alert variant='destructive' role='alert'>
            <AlertTitle>没有可用智能体</AlertTitle>
            <AlertDescription className='space-y-3'>
              <p>Bot 必须绑定一个当前工作空间内可见的智能体。</p>
              <Button
                variant='outline'
                size='sm'
                asChild
                className='min-h-10'
              >
                <Link
                  to='/w/$workspaceId/agent-library'
                  params={{ workspaceId }}
                >
                  前往智能体列表
                </Link>
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <div className='space-y-1.5'>
            <Label htmlFor={`${baseId}-agent`}>绑定智能体</Label>
            <Select
              value={form.agentId}
              onValueChange={handleAgentChange}
              disabled={disabled}
            >
              <SelectTrigger id={`${baseId}-agent`}>
                <SelectValue placeholder='选择一个智能体' />
              </SelectTrigger>
              <SelectContent>
                {agents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    {agent.name}
                    {agent.scope === 'workspace' ? '（空间共享）' : '（个人私有）'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className='text-muted-foreground text-xs'>
              渠道绑定要求选择工作空间共享智能体；普通 Home 对话也支持个人私有智能体。
            </p>
          </div>
        )}

        <div className='space-y-2'>
          <Label>模型与网关路由</Label>
          <ModelSelector
            key={`${bot?.id ?? 'new'}-${form.credentialId ? 'cred' : 'route'}`}
            workspaceId={workspaceId}
            credentials={credentials}
            credentialId={form.credentialId}
            model={form.model}
            canConfigureCredentials={canConfigure}
            disabled={disabled}
            allowEmpty
            helperNote='留空时继承智能体默认模型；直接选择网关路由组可免密钥，选择自定义凭据时需同时选择模型。'
            onCredentialChange={(credentialId) =>
              setForm((previous) => ({ ...previous, credentialId }))
            }
            onModelChange={(model) =>
              setForm((previous) => ({ ...previous, model }))
            }
          />
          {credentialsQuery.isLoading && (
            <p className='text-muted-foreground text-xs'>
              正在加载模型凭据…
            </p>
          )}
        </div>

        <div className='flex items-start justify-between gap-4 rounded-lg border p-3'>
          <div className='space-y-1'>
            <Label
              htmlFor={`${baseId}-memory`}
              className='flex items-center gap-1.5'
            >
              <Brain className='size-4' aria-hidden='true' />
              启用私有记忆
            </Label>
            <p className='text-muted-foreground text-xs'>
              当前账号下这个 Bot 的各会话共享私有记忆，不会跨账号、跨 Bot
              或跨工作空间共享。
            </p>
          </div>
          <Switch
            id={`${baseId}-memory`}
            checked={form.memoryEnabled}
            onCheckedChange={(checked) =>
              setForm((previous) => ({
                ...previous,
                memoryEnabled: checked,
              }))
            }
            disabled={disabled}
          />
        </div>

        {bot && (
          <div className='flex items-start justify-between gap-4 rounded-lg border p-3'>
            <div className='space-y-1'>
              <Label
                htmlFor={`${baseId}-paused`}
                className='flex items-center gap-1.5'
              >
                <PauseCircle className='size-4' aria-hidden='true' />
                暂停 Bot
              </Label>
              <p className='text-muted-foreground text-xs'>
                暂停后拒绝新的 Home
                消息、人工答复续跑、失败重试、定时唤醒与渠道执行；已排队执行不会启动，恢复后继续，已有执行记录和任务仍可查看。
              </p>
            </div>
            <Switch
              id={`${baseId}-paused`}
              checked={form.paused}
              onCheckedChange={(checked) =>
                setForm((previous) => ({ ...previous, paused: checked }))
              }
              disabled={disabled}
            />
          </div>
        )}
      </section>

      {validationError && (
        <Alert variant='destructive' role='alert'>
          <AlertDescription>{validationError}</AlertDescription>
        </Alert>
      )}
      {formError && (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>保存失败</AlertTitle>
          <AlertDescription>
            {formError}
            <RequestIdCopyLine
              requestId={extractErrorRequestId(saveMutation.error)}
            />
          </AlertDescription>
        </Alert>
      )}

      <div className='flex flex-col-reverse gap-2 sm:flex-row sm:justify-end'>
        {onCancel && (
          <Button
            type='button'
            variant='outline'
            onClick={onCancel}
            disabled={saveMutation.isPending}
            className='min-h-11 sm:min-h-9'
          >
            取消
          </Button>
        )}
        <Button
          type='submit'
          disabled={disabled || agents.length === 0}
          className='min-h-11 gap-1.5 sm:min-h-9'
        >
          {saveMutation.isPending ? (
            <Loader2 className='size-4 animate-spin' aria-hidden='true' />
          ) : (
            <Save className='size-4' aria-hidden='true' />
          )}
          {saveMutation.isPending
            ? '保存中…'
            : (submitLabel ?? (bot ? '保存配置' : '创建 Bot'))}
        </Button>
      </div>
    </form>
  )
}

export interface BotSettingsPanelProps {
  workspaceId: string
  scope: BotQueryScope
  bot: BotPublic
  canConfigure: boolean
  onSaved: (bot: BotPublic) => void
}

export function BotSettingsPanel({
  workspaceId,
  scope,
  bot,
  canConfigure,
  onSaved,
}: BotSettingsPanelProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-base'>
          <Settings2 className='size-4' aria-hidden='true' />
          Bot 配置
        </CardTitle>
        <CardDescription>
          配置 Bot 身份、智能体、模型、记忆与暂停状态，并管理共享范围。
        </CardDescription>
      </CardHeader>
      <CardContent className='space-y-6'>
        <BotSettingsForm
          key={bot.id}
          workspaceId={workspaceId}
          scope={scope}
          bot={bot}
          canConfigure={canConfigure}
          onSaved={(saved) => onSaved(saved)}
        />
        <BotSharingSection
          workspaceId={workspaceId}
          scope={scope}
          bot={bot}
          canConfigure={canConfigure}
        />
      </CardContent>
    </Card>
  )
}

export interface BotCreateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  scope: BotQueryScope
  canConfigure: boolean
  onCreated: (bot: BotPublic) => void
}

export function BotCreateDialog({
  open,
  onOpenChange,
  workspaceId,
  scope,
  canConfigure,
  onCreated,
}: BotCreateDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[92vh] overflow-y-auto sm:max-w-2xl'>
        <DialogHeader>
          <DialogTitle className='flex items-center gap-2'>
            <Bot className='size-5' aria-hidden='true' />
            新建 Bot
          </DialogTitle>
          <DialogDescription>
            Bot 为当前账号私有资产。创建后会自动准备唯一 Home 主会话。
          </DialogDescription>
        </DialogHeader>
        {open && (
          <BotSettingsForm
            key='bot-create'
            workspaceId={workspaceId}
            scope={scope}
            bot={null}
            canConfigure={canConfigure}
            onSaved={(saved) => onCreated(saved)}
            onCancel={() => onOpenChange(false)}
            submitLabel='创建 Bot'
          />
        )}
        <DialogFooter className='sm:hidden'>
          <p className='flex items-start gap-1.5 text-xs text-muted-foreground'>
            <Info className='mt-0.5 size-3.5 shrink-0' aria-hidden='true' />
            创建后进入 Home，可继续创建任务、发送消息或配置定时唤醒。
          </p>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function BotSharingSection({
  workspaceId,
  scope,
  bot,
  canConfigure,
}: {
  workspaceId: string
  scope: BotQueryScope
  bot: BotPublic
  canConfigure: boolean
}) {
  const queryClient = useQueryClient()
  const currentUserId = useAuthStore((state) => state.user?.id)
  const [targetUserId, setTargetUserId] = useState('__none__')
  const [error, setError] = useState<string | null>(null)

  const sharesQuery = useQuery({
    queryKey: synapseQueryKey(
      scope.userId,
      scope.tenantId,
      workspaceId,
      'agentscope',
      'bots',
      bot.id,
      'shares',
    ),
    queryFn: () => listBotShares({ workspaceId, botId: bot.id }),
  })
  const membersQuery = useQuery({
    queryKey: synapseQueryKey(
      scope.userId,
      scope.tenantId,
      workspaceId,
      'workspace',
      'members',
    ),
    queryFn: () =>
      listWorkspaceMembers(workspaceId, { page_size: 100, status: 'active' }),
    enabled: canConfigure,
  })

  const shares = sharesQuery.data?.items ?? []
  const members = membersQuery.data?.items ?? []
  const sharedUserIds = new Set(shares.map((share) => share.shared_user_id))
  const candidates = members.filter(
    (member) =>
      member.user_id !== currentUserId &&
      member.user_id !== bot.owner_user_id &&
      !sharedUserIds.has(member.user_id),
  )
  const memberLabel = (userId: string) => {
    const member = members.find((entry) => entry.user_id === userId)
    if (!member) return userId
    const name = member.full_name?.trim() || member.email
    return member.email && name !== member.email
      ? `${name}（${member.email}）`
      : name
  }

  const invalidateShares = async () => {
    await queryClient.invalidateQueries({
      queryKey: synapseQueryKey(
        scope.userId,
        scope.tenantId,
        workspaceId,
        'agentscope',
        'bots',
        bot.id,
        'shares',
      ),
    })
  }

  const addMutation = useMutation({
    mutationFn: () => {
      if (targetUserId === '__none__') {
        return Promise.reject(new Error('请选择空间成员'))
      }
      return createBotShare({
        workspaceId,
        botId: bot.id,
        sharedUserId: targetUserId,
        requestId: createUuid(),
      })
    },
    onSuccess: async () => {
      setError(null)
      setTargetUserId('__none__')
      toast.success('已共享给所选成员')
      await invalidateShares()
    },
    onError: (caught) => {
      setError(formatApiErrorMessage(caught, '共享 Bot 失败'))
    },
  })

  const removeMutation = useMutation({
    mutationFn: (shareId: string) =>
      deleteBotShare({
        workspaceId,
        botId: bot.id,
        shareId,
        requestId: createUuid(),
      }),
    onSuccess: async () => {
      setError(null)
      toast.success('已取消共享')
      await invalidateShares()
    },
    onError: (caught) => {
      setError(formatApiErrorMessage(caught, '取消共享失败'))
    },
  })

  return (
    <section className='space-y-3 border-t pt-5' aria-label='共享 Bot'>
      <div className='space-y-1'>
        <h3 className='flex items-center gap-1.5 text-sm font-semibold'>
          <Share2 className='size-4' aria-hidden='true' />
          共享给空间成员
        </h3>
        <p className='text-muted-foreground text-xs'>
          对方可以使用这个 Bot，但每个人的会话、任务、运行记录与记忆彼此独立，不会看到你的个人内容或凭据。
          仅绑定空间共享智能体与空间凭据的 Bot 可以共享。
        </p>
      </div>

      {!canConfigure && (
        <p className='text-muted-foreground text-xs'>
          当前账号为只读，无法调整共享范围。
        </p>
      )}

      {error && (
        <Alert variant='destructive' role='alert'>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {sharesQuery.isLoading ? (
        <Skeleton className='h-16 w-full' />
      ) : sharesQuery.isError ? (
        <Alert variant='destructive' role='alert'>
          <AlertTitle>加载共享成员失败</AlertTitle>
          <AlertDescription>
            {formatApiErrorMessage(sharesQuery.error, '请稍后重试')}
          </AlertDescription>
        </Alert>
      ) : shares.length === 0 ? (
        <p className='text-muted-foreground text-xs'>
          尚未共享给其他成员。
        </p>
      ) : (
        <ul className='space-y-2'>
          {shares.map((share) => (
            <li
              key={share.id}
              className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm'
            >
              <span className='min-w-0 break-all'>
                {memberLabel(share.shared_user_id)}
              </span>
              <div className='flex items-center gap-2'>
                <Badge variant='outline' className='font-normal'>
                  可使用
                </Badge>
                {canConfigure && (
                  <Button
                    type='button'
                    size='sm'
                    variant='ghost'
                    aria-label={`取消共享：${memberLabel(share.shared_user_id)}`}
                    onClick={() => removeMutation.mutate(share.id)}
                    disabled={removeMutation.isPending}
                    className='text-muted-foreground hover:text-destructive min-h-8'
                  >
                    <Trash2 className='size-3.5' aria-hidden='true' />
                    移除
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {canConfigure && (
        <div className='flex flex-col gap-2 sm:flex-row sm:items-end'>
          <div className='min-w-0 flex-1 space-y-1.5'>
            <Label htmlFor='bot-share-member'>添加空间成员</Label>
            <Select
              value={targetUserId}
              onValueChange={setTargetUserId}
              disabled={membersQuery.isLoading || addMutation.isPending}
            >
              <SelectTrigger id='bot-share-member'>
                <SelectValue placeholder='选择成员' />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='__none__'>选择成员</SelectItem>
                {candidates.map((member) => (
                  <SelectItem key={member.user_id} value={member.user_id}>
                    {member.full_name?.trim()
                      ? `${member.full_name}（${member.email}）`
                      : member.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type='button'
            onClick={() => addMutation.mutate()}
            disabled={
              targetUserId === '__none__' ||
              addMutation.isPending ||
              membersQuery.isLoading
            }
            className='min-h-10 gap-1.5'
          >
            {addMutation.isPending && (
              <Loader2 className='size-4 animate-spin' aria-hidden='true' />
            )}
            共享
          </Button>
        </div>
      )}
      {canConfigure &&
        !membersQuery.isLoading &&
        candidates.length === 0 && (
          <p className='text-muted-foreground text-xs'>
            当前没有其他可添加的空间成员。
          </p>
        )}
    </section>
  )
}
