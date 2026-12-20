import { useId, useState } from 'react'
import { Lock, Maximize2, Minimize2, Sparkles, Users } from 'lucide-react'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { CredentialPublic } from '../../api/credentials'
import { ModelSelector } from '../../model-selector'
import { ScopeBadge } from '../../shared-badges'
import {
  estimateTokens,
  PROMPT_TEMPLATES,
  type AgentDraftState,
} from '../schema'
import { DigitalEmployeeAvatar, inferEmployeeRole } from './digital-employee-avatar'

interface PersonaTabProps {
  workspaceId: string
  mode: 'create' | 'edit'
  draft: AgentDraftState
  credentials: CredentialPublic[]
  canConfigureCredentials: boolean
  readOnly: boolean
  fieldErrors?: Record<string, string>
  onChange: (updater: (prev: AgentDraftState) => AgentDraftState) => void
}

export function PersonaTab({
  workspaceId,
  mode,
  draft,
  credentials,
  canConfigureCredentials,
  readOnly,
  fieldErrors,
  onChange,
}: PersonaTabProps) {
  const nameId = useId()
  const descId = useId()
  const promptId = useId()
  const [promptExpanded, setPromptExpanded] = useState(false)

  const selectableCredentials =
    draft.scope === 'workspace'
      ? credentials.filter((c) => c.scope === 'workspace')
      : credentials

  const promptTokens = estimateTokens(draft.systemPrompt)

  return (
    <div className='space-y-4'>
      {/* Identity Card */}
      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='text-sm font-semibold'>数字员工身份</CardTitle>
          <CardDescription className='text-xs'>
            定义工位名称、岗位职责简介与工作空间可见范围，系统将自动匹配对应岗位形象。
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          <div className='flex items-center gap-3 rounded-lg border border-border/70 bg-muted/25 p-3'>
            <DigitalEmployeeAvatar
              name={draft.name}
              description={draft.description}
              size='lg'
              status={draft.defaultModel ? 'ready' : 'idle'}
            />
            <div className='min-w-0 flex-1 space-y-0.5'>
              <div className='flex flex-wrap items-center gap-2'>
                <p className='truncate text-sm font-semibold'>
                  {draft.name.trim() || '未命名数字员工'}
                </p>
                <Badge variant='secondary' className='text-[10px] font-normal'>
                  {inferEmployeeRole(draft.name, draft.description).label}
                </Badge>
              </div>
              <p className='truncate text-xs text-muted-foreground'>
                {draft.description.trim() || '根据名称与职责自动匹配角色形象与图标'}
              </p>
            </div>
          </div>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor={nameId}>
                智能体名称 <span className='text-destructive'>*</span>
              </Label>
              <Input
                id={nameId}
                value={draft.name}
                disabled={readOnly}
                maxLength={120}
                placeholder='例如：代码评审助手'
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, name: e.target.value }))
                }
              />
              {fieldErrors?.name && (
                <p className='text-xs text-destructive'>{fieldErrors.name}</p>
              )}
            </div>

            <div className='space-y-1.5'>
              <Label htmlFor={descId}>简介（可选）</Label>
              <Input
                id={descId}
                value={draft.description}
                disabled={readOnly}
                maxLength={1000}
                placeholder='一句话说明适用场景'
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, description: e.target.value }))
                }
              />
            </div>
          </div>

          <div className='space-y-2'>
            <Label>作用域</Label>
            {mode === 'create' && !readOnly ? (
              <div className='grid gap-2.5 sm:grid-cols-2'>
                {(
                  [
                    {
                      value: 'personal',
                      icon: Lock,
                      title: '个人私有',
                      desc: '仅本人可见、编辑并在个人会话中使用',
                    },
                    {
                      value: 'workspace',
                      icon: Users,
                      title: '空间共享',
                      desc: '当前工作空间活跃成员均可用于发起对话',
                    },
                  ] as const
                ).map(({ value, icon: Icon, title, desc }) => {
                  const selected = draft.scope === value
                  return (
                    <button
                      key={value}
                      type='button'
                      role='radio'
                      aria-checked={selected}
                      onClick={() =>
                        onChange((prev) => {
                          const cred = credentials.find(
                            (c) => c.id === prev.defaultCredentialId,
                          )
                          const shouldClearCred =
                            value === 'workspace' && cred?.scope === 'personal'
                          return {
                            ...prev,
                            scope: value,
                            defaultCredentialId: shouldClearCred
                              ? ''
                              : prev.defaultCredentialId,
                            defaultModel: shouldClearCred
                              ? ''
                              : prev.defaultModel,
                          }
                        })
                      }
                      className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors ${
                        selected
                          ? 'border-primary bg-primary/[0.04] ring-1 ring-primary/20'
                          : 'border-border hover:bg-muted/40'
                      }`}
                    >
                      <span className='flex items-center gap-1.5 text-sm font-medium'>
                        <Icon className='size-3.5' aria-hidden='true' />
                        {title}
                      </span>
                      <span className='text-xs text-muted-foreground'>
                        {desc}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className='flex flex-wrap items-center gap-2 rounded-lg border bg-muted/35 px-3 py-2 text-xs text-muted-foreground'>
                <ScopeBadge scope={draft.scope} />
                <span>智能体创建后不可更改作用域</span>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* System Prompt Editor Card */}
      <Card>
        <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2 pb-3'>
          <div className='space-y-1'>
            <CardTitle className='text-sm font-semibold'>
              系统提示词（System Prompt）
            </CardTitle>
            <CardDescription className='text-xs'>
              明确智能体的角色定位、约束边界与输出格式规范。
            </CardDescription>
          </div>
          <div className='flex flex-wrap items-center gap-1.5'>
            {!readOnly && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type='button' variant='outline' size='sm' className='h-8 gap-1.5 text-xs'>
                    <Sparkles className='size-3.5' aria-hidden='true' />
                    <span>插入模板</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end' className='w-44'>
                  {PROMPT_TEMPLATES.map((tpl) => (
                    <DropdownMenuItem
                      key={tpl.id}
                      onClick={() =>
                        onChange((prev) => ({
                          ...prev,
                          systemPrompt: prev.systemPrompt.trim()
                            ? `${prev.systemPrompt.trim()}\n\n${tpl.content}`
                            : tpl.content,
                        }))
                      }
                    >
                      {tpl.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-8 gap-1 px-2 text-xs'
              onClick={() => setPromptExpanded((v) => !v)}
            >
              {promptExpanded ? (
                <>
                  <Minimize2 className='size-3.5' aria-hidden='true' />
                  <span>收起</span>
                </>
              ) : (
                <>
                  <Maximize2 className='size-3.5' aria-hidden='true' />
                  <span>展开</span>
                </>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent className='space-y-2'>
          <Label htmlFor={promptId} className='sr-only'>
            系统提示词
          </Label>
          <Textarea
            id={promptId}
            disabled={readOnly}
            value={draft.systemPrompt}
            maxLength={16000}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, systemPrompt: e.target.value }))
            }
            placeholder='例如：你是一名经验丰富的代码评审专家，请先给出整体结论，再按严重程度列出问题与重构建议…'
            className={`font-mono text-[13px] leading-relaxed transition-all ${
              promptExpanded ? 'min-h-[420px]' : 'min-h-[220px]'
            }`}
          />
          <div className='flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums'>
            <span>支持 Markdown 结构化指令</span>
            <div className='flex items-center gap-2'>
              <Badge variant='outline' className='font-mono text-[11px] font-normal'>
                {draft.systemPrompt.length} / 16000 字符
              </Badge>
              <Badge variant='secondary' className='font-mono text-[11px] font-normal'>
                ≈ {promptTokens} tokens
              </Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Default Model Card */}
      <Card>
        <CardHeader className='pb-3'>
          <CardTitle className='text-sm font-semibold'>
            默认模型与网关路由
          </CardTitle>
          <CardDescription className='text-xs'>
            可选预设模型绑定；留空时用户在发起对话时动态选择。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ModelSelector
            workspaceId={workspaceId}
            credentials={selectableCredentials}
            credentialId={draft.defaultCredentialId}
            model={draft.defaultModel}
            canConfigureCredentials={canConfigureCredentials}
            disabled={readOnly}
            allowEmpty
            helperNote={
              draft.scope === 'workspace'
                ? '可直接选择模型网关中已启用的路由组（无需额外配置密钥）；若切换自定义凭据，仅可绑定「空间共享」凭据。'
                : '可直接选择模型网关路由组（免密钥），也可切换绑定自定义凭据或留空在对话时再选。'
            }
            onCredentialChange={(nextId) =>
              onChange((prev) => ({ ...prev, defaultCredentialId: nextId }))
            }
            onModelChange={(nextModel) =>
              onChange((prev) => ({ ...prev, defaultModel: nextModel }))
            }
          />
        </CardContent>
      </Card>
    </div>
  )
}
