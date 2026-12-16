import type { WorkspacePublic } from '@/api/generated'
import { hasPermission } from '@/stores/context-store'

export type ResourceScope = 'personal' | 'workspace'

export interface AgentScopePermissions {
  canRead: boolean
  canConfigure: boolean
  canExecute: boolean
  isArchived: boolean
  isViewer: boolean
  isWorkspaceWritable: boolean
  isReadOnlyForConfig: boolean
  isReadOnlyForChat: boolean
  configReadOnlyReason: string | null
  chatReadOnlyReason: string | null
}

export function computeAgentScopePermissions(params: {
  permissions: readonly string[]
  isSuperuser: boolean
  workspace: WorkspacePublic | null
}): AgentScopePermissions {
  const { permissions, isSuperuser, workspace } = params
  const canRead = hasPermission(permissions, 'agent:read', isSuperuser)
  const isArchived = workspace?.status === 'archived'
  const isViewer = workspace?.my_role === 'viewer'
  const isWorkspaceWritable = Boolean(workspace && !isArchived && !isViewer)

  const rawConfigure = hasPermission(permissions, 'agent:configure', isSuperuser)
  const rawExecute = hasPermission(permissions, 'agent:execute', isSuperuser)

  const canConfigure = isWorkspaceWritable && rawConfigure
  const canExecute = isWorkspaceWritable && rawExecute

  let configReadOnlyReason: string | null = null
  let chatReadOnlyReason: string | null = null

  if (isArchived) {
    const msg =
      '当前工作空间已归档（只读模式）：可浏览共享智能体、脱敏凭据摘要与本人历史会话，禁止新增、修改、删除或发起/中断对话。'
    configReadOnlyReason = msg
    chatReadOnlyReason = msg
  } else if (isViewer) {
    const msg =
      '当前空间角色为访客（Viewer），仅支持只读查看，无法配置智能体/凭据或发送对话消息。'
    configReadOnlyReason = msg
    chatReadOnlyReason = msg
  } else if (workspace) {
    if (!rawConfigure) {
      configReadOnlyReason =
        '当前账号缺少 agent:configure 权限，仅支持只读浏览或发起对话；如需新增或修改共享资产请联系管理员。'
    }
    if (!rawExecute) {
      chatReadOnlyReason =
        '当前账号缺少 agent:execute 权限，无法发送消息或新建/中断会话，仅可浏览本人历史记录。'
    }
  }

  return {
    canRead,
    canConfigure,
    canExecute,
    isArchived,
    isViewer,
    isWorkspaceWritable,
    isReadOnlyForConfig: !canConfigure,
    isReadOnlyForChat: !canExecute,
    configReadOnlyReason,
    chatReadOnlyReason,
  }
}

export function canMutateScopedAsset(params: {
  scope: ResourceScope
  ownerUserId: string
  actorUserId: string | undefined
  hasWritePermission: boolean
  isWorkspaceWritable: boolean
}): boolean {
  if (!params.isWorkspaceWritable || !params.hasWritePermission) {
    return false
  }
  if (params.scope === 'workspace') {
    return true
  }
  return Boolean(params.actorUserId && params.ownerUserId === params.actorUserId)
}
