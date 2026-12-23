import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  ExternalLink,
  KeyRound,
  Route,
  Sparkles,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { CredentialPublic } from '../../api/credentials'
import { ModelSelector } from '../../model-selector'
import type { AgentDraftState } from '../schema'

export interface ModelRoutingTabProps {
  workspaceId: string
  draft: AgentDraftState
  credentials: CredentialPublic[]
  credentialAvailable?: boolean
  canConfigureCredentials: boolean
  readOnly: boolean
  onChange: (updater: (prev: AgentDraftState) => AgentDraftState) => void
}

export function ModelRoutingTab({
  workspaceId,
  draft,
  credentials,
  credentialAvailable,
  canConfigureCredentials,
  readOnly,
  onChange,
}: ModelRoutingTabProps) {
  const selectableCredentials =
    draft.scope === 'workspace'
      ? credentials.filter((c) => c.scope === 'workspace')
      : credentials

  const hasBrokenCredential = Boolean(
    draft.defaultCredentialId && credentialAvailable === false,
  )

  const matchedCredential = draft.defaultCredentialId
    ? credentials.find((c) => c.id === draft.defaultCredentialId)
    : undefined

  const bindingModeLabel = draft.defaultCredentialId
    ? '自定义凭据'
    : draft.defaultModel
      ? '网关免密钥路由'
      : '未预设（对话时动态选择）'

  const bindingModeDesc = draft.defaultCredentialId
    ? matchedCredential
      ? `${matchedCredential.name} · ${draft.defaultModel || '尚未选择具体模型'}`
      : draft.defaultModel || '已绑定凭据，等待选择模型'
    : draft.defaultModel
      ? `默认路由组：${draft.defaultModel}`
      : '发起对话时可按需选择网关路由组或个人/共享凭据'

  return (
    <div className='space-y-4'>
      {hasBrokenCredential && (
        <Alert variant='destructive' role='status' className='rounded-xl'>
          <AlertTriangle className='size-4' aria-hidden='true' />
          <AlertTitle>关联凭据不可用</AlertTitle>
          <AlertDescription>
            关联凭据不可用，请重新选择模型路由或前往凭据管理恢复。
          </AlertDescription>
        </Alert>
      )}

      {/* Primary Model Selector */}
      <section className='space-y-4 rounded-xl border border-border/80 bg-background p-4 sm:p-5'>
        <div className='space-y-1'>
          <h2 className='text-sm font-semibold text-foreground'>
            默认模型与网关路由
          </h2>
          <p className='text-xs leading-relaxed text-muted-foreground'>
            可选预设模型绑定；留空时用户在发起对话时动态选择。
          </p>
        </div>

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
      </section>

      {/* Binding Summary & Quick Links */}
      <section className='space-y-3 rounded-xl border border-border/80 bg-muted/20 p-4 sm:p-5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            {draft.defaultCredentialId ? (
              <KeyRound
                className='size-4 text-muted-foreground'
                aria-hidden='true'
              />
            ) : draft.defaultModel ? (
              <Route
                className='size-4 text-muted-foreground'
                aria-hidden='true'
              />
            ) : (
              <Sparkles
                className='size-4 text-muted-foreground'
                aria-hidden='true'
              />
            )}
            <h3 className='text-sm font-medium text-foreground'>当前绑定状态</h3>
          </div>
          <Badge
            variant={
              hasBrokenCredential
                ? 'destructive'
                : draft.defaultModel
                  ? 'secondary'
                  : 'outline'
            }
            className='text-[11px] font-normal'
          >
            {hasBrokenCredential ? '凭据异常' : bindingModeLabel}
          </Badge>
        </div>

        <p className='text-xs leading-relaxed text-muted-foreground'>
          {bindingModeDesc}
        </p>

        <p className='rounded-lg border border-border/60 bg-background/70 px-3 py-2 text-xs leading-relaxed text-muted-foreground'>
          {draft.scope === 'workspace'
            ? '作用域限制：空间共享智能体对工作空间所有成员开放，仅允许绑定「网关免密钥路由」或「空间共享」自定义凭据，防止个人密钥越权共享。'
            : '作用域说明：个人私有智能体可自由选择网关路由组、本人私有凭据或空间共享凭据，个人凭据仅本人可用。'}
        </p>

        <div className='flex flex-wrap items-center gap-2 pt-1'>
          <Button
            variant='outline'
            size='sm'
            asChild
            className='h-8 gap-1.5 rounded-lg text-xs'
          >
            <Link to='/gateway/groups'>
              <span>管理网关路由组</span>
              <ExternalLink className='size-3' aria-hidden='true' />
            </Link>
          </Button>
          {canConfigureCredentials && (
            <Button
              variant='outline'
              size='sm'
              asChild
              className='h-8 gap-1.5 rounded-lg text-xs'
            >
              <Link to='/w/$workspaceId/credential' params={{ workspaceId }}>
                <span>管理工作区凭据</span>
                <ExternalLink className='size-3' aria-hidden='true' />
              </Link>
            </Button>
          )}
        </div>
      </section>
    </div>
  )
}
