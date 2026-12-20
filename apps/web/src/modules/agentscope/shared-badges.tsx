import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  Check,
  Copy,
  Info,
  Lock,
  ShieldAlert,
  Users,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ResourceScope } from './permissions'

export function ScopeBadge({ scope }: { scope: ResourceScope }) {
  if (scope === 'workspace') {
    return (
      <Badge variant='secondary' className='gap-1 font-normal'>
        <Users className='size-3.5' aria-hidden='true' />
        <span>空间共享</span>
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='gap-1 font-normal'>
      <Lock className='size-3.5' aria-hidden='true' />
      <span>个人私有</span>
    </Badge>
  )
}

export function WorkspaceReadOnlyBanner({ reason }: { reason: string | null }) {
  if (!reason) return null
  return (
    <Alert role='status'>
      <Info className='size-4' aria-hidden='true' />
      <AlertTitle>只读权限提示</AlertTitle>
      <AlertDescription>{reason}</AlertDescription>
    </Alert>
  )
}

export function MissingReadPermissionCard({
  workspaceId,
}: {
  workspaceId: string
}) {
  return (
    <Alert variant='destructive' role='alert'>
      <ShieldAlert className='size-4' aria-hidden='true' />
      <AlertTitle>缺少智能体读取权限（agent:read）</AlertTitle>
      <AlertDescription className='space-y-3'>
        <p>
          当前账号在当前工作空间未获授 agent:read 权限，无法查看智能体、模型凭据或会话记录。请联系租户或空间管理员调整角色授权。
        </p>
        <Button variant='outline' size='sm' asChild className='min-h-11 sm:min-h-8'>
          <Link to='/w/$workspaceId' params={{ workspaceId }}>
            返回工作空间概览
          </Link>
        </Button>
      </AlertDescription>
    </Alert>
  )
}

export function RequestIdCopyLine({
  requestId,
}: {
  requestId?: string | null
}) {
  const [copied, setCopied] = useState(false)
  if (!requestId) return null

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(requestId).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1800)
      })
    }
  }

  return (
    <div className='mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground'>
      <span className='font-mono break-all'>请求 ID：{requestId}</span>
      <Button
        type='button'
        variant='ghost'
        size='sm'
        onClick={handleCopy}
        aria-label='复制请求 ID'
        className='h-8 gap-1 px-2 text-xs'
      >
        {copied ? (
          <>
            <Check className='size-3.5' aria-hidden='true' />
            <span>已复制</span>
          </>
        ) : (
          <>
            <Copy className='size-3.5' aria-hidden='true' />
            <span>复制</span>
          </>
        )}
      </Button>
    </div>
  )
}
