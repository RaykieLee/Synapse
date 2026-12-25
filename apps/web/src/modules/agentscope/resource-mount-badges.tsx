import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader2, Power, PowerOff } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import type { ManagedResourcePublic } from './api/generated'
import { updateManagedResource } from './api/resources'

export function ResourceMountBadges({ item }: { item: ManagedResourcePublic }) {
  const failed = item.mount_state === 'failed'
  const state =
    item.enabled === false
      ? '已停用'
      : item.mount_state === 'synced'
        ? '已同步至工作区'
        : failed
          ? '同步失败'
          : '待同步'
  return (
    <div
      className='flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-5'
      aria-live='polite'
    >
      <span className='text-muted-foreground'>
        {item.source === 'hub' ? 'Hub 安装' : '自定义'}
      </span>
      {item.kind === 'skill' && (
        <>
          <span aria-hidden='true' className='text-muted-foreground'>
            ·
          </span>
          <span className='text-muted-foreground'>
            版本 {item.hub_version ?? item.version}
          </span>
        </>
      )}
      <span aria-hidden='true' className='text-muted-foreground'>
        ·
      </span>
      <span
        className={
          failed ? 'font-medium text-destructive' : 'text-foreground/80'
        }
        title={
          item.mount_state === 'synced'
            ? '当前账号已装配会话。其他会话在运行前装配。'
            : '资源将在有可用会话时装配。'
        }
      >
        {state}
      </span>
    </div>
  )
}

export function ResourceToggle({ item }: { item: ManagedResourcePublic }) {
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => updateManagedResource({ workspaceId: item.workspace_id, kind: item.kind,
      resourceId: item.id, body: { enabled: item.enabled === false } }),
    onSuccess: () => client.invalidateQueries({ predicate: ({ queryKey }) => queryKey.includes(item.workspace_id) && queryKey.includes('resources') }),
    onError: (error) => toast.error(error.message),
  })
  if (!item.can_edit) return null
  const label = item.enabled === false ? '启用' : '停用'
  return (
    <DropdownMenuItem
      disabled={mutation.isPending}
      onSelect={() => {
        if (
          item.enabled !== false &&
          !window.confirm(`确定停用「${item.name}」？停用后该资源将不再参与新会话装配。`)
        ) {
          return
        }
        mutation.mutate()
      }}
    >
      {mutation.isPending ? (
        <Loader2 className='size-4 animate-spin' aria-hidden='true' />
      ) : item.enabled === false ? (
        <Power className='size-4' aria-hidden='true' />
      ) : (
        <PowerOff className='size-4' aria-hidden='true' />
      )}
      {label}
    </DropdownMenuItem>
  )
}
