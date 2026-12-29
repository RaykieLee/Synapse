import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Bot,
  Brain,
  Info,
  Loader2,
  PauseCircle,
  Save,
  Settings2,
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { synapseQueryKey } from '@/lib/query-keys'
import { listAgents, type AgentPublic } from '../api/agents'
import { createBot, updateBot, type BotPublic } from '../api/bots'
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
      toast.success(bot ? 'Bot 配置已更新' : 'Bot 已创建')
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
            Bot 归属当前账号个人私有；身份设定会注入每次后台执行，但不会替代智能体系统提示词。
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
            复用 AgentScope 既有智能体、工具、ReMe 会话能力与模型网关。未绑定模型时继承所选智能体默认配置。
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
              当前账号下该 Bot 的主会话与侧会话共享私有记忆；记忆不会跨账号或跨工作空间共享。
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
          配置 Bot 身份、绑定智能体与模型，并控制私有记忆和暂停状态。
        </CardDescription>
      </CardHeader>
      <CardContent>
        <BotSettingsForm
          key={bot.id}
          workspaceId={workspaceId}
          scope={scope}
          bot={bot}
          canConfigure={canConfigure}
          onSaved={(saved) => onSaved(saved)}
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
            Bot 为当前账号私有资产。创建后会自动准备唯一 Home
            主会话，并复用 AgentScope 的真实后台执行能力。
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
