import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '@/lib/api-client'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from '@/components/ui/dialog'
import { listAgents } from './api/agents'

type Version = {
  id: string
  version: string
  digest: string
  plugin_id: string
  permissions: Record<string, unknown>
  missing_bindings: string[]
}
type Binding = {
  binding_id: string
  target_kind: string
  target_id: string
  bound_slots?: string[]
  bundle_verified?: boolean
  plugin_id: string
  version_id: string
  version: string
  previous_version_id: string | null
  revision: number
  health: string
  replicas: number
  running_version: string | null
}
export function VersionControl({
  workspaceId,
  tenantId,
  version,
  items,
  refresh,
}: {
  workspaceId: string
  tenantId: string
  version: Version
  items: Version[]
  refresh: () => void
}) {
  const [agent, setAgent] = useState('')
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [snapshot, setSnapshot] = useState<Binding>()
  const bindings = useQuery({
    queryKey: ['plugin-bindings', tenantId, workspaceId],
    queryFn: () =>
      apiRequest<Binding[]>('/ai/plugins/bindings', { workspaceId }),
    refetchInterval: 10000,
    retry: false,
  })
  const agents = useQuery({
    queryKey: ['plugin-agents', tenantId, workspaceId],
    enabled: !!version.missing_bindings?.length,
    queryFn: () => listAgents({ workspaceId, scope: 'workspace' }),
    retry: false,
  })
  const current = bindings.data?.find(
    (b) =>
      b.plugin_id === version.plugin_id &&
      (agent
        ? b.target_kind === 'agent' && b.target_id === agent
        : b.target_kind === 'workspace')
  )
  const active = current?.version_id === version.id
  const previous = snapshot?.previous_version_id === version.id
  const old = items.find((v) => v.id === snapshot?.version_id)
  async function apply() {
    if (pending) return
    setPending(true)
    setMessage('正在验证目标制品并探活…')
    try {
      const revision = snapshot?.revision ?? 0
      if (previous && snapshot) {
        await apiRequest(
          '/ai/plugins/bindings/' + snapshot.binding_id + '/rollback',
          { workspaceId, method: 'POST', body: { expected_revision: revision } }
        )
      } else {
        await apiRequest('/ai/plugins/bindings', {
          workspaceId,
          method: 'PUT',
          body: {
            agent_id: agent || undefined,
            version_id: version.id,
            sha256: version.digest,
            expected_revision: revision,
          },
        })
      }
      setMessage('已提交，请核对副本同步状态。')
      setOpen(false)
      refresh()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '切换失败，请刷新后重试。')
    } finally {
      await bindings.refetch()
      setPending(false)
    }
  }
  return (
    <div className='mt-3 space-y-2 text-sm'>
      {!!version.missing_bindings?.length && (
        <label>
          共享智能体（需已配置槽位）
          <select
            className='w-full rounded border p-2'
            value={agent}
            onChange={(e) => {
              setAgent(e.target.value)
              setMessage('')
            }}
          >
            <option value=''>请选择共享智能体</option>
            {agents.data?.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.id.slice(0, 8)}
              </option>
            ))}
          </select>
          {agents.isError && (
            <Button variant='outline' onClick={() => void agents.refetch()}>
              智能体读取失败，重试
            </Button>
          )}
        </label>
      )}
      {bindings.isError ? (
        <Button variant='outline' onClick={() => void bindings.refetch()}>
          绑定读取失败，重试
        </Button>
      ) : active ? (
        <p role='status'>
          {current.health === 'healthy'
            ? '已生效'
            : current.health === 'circuit_open'
              ? '已熔断，请选择其他版本'
              : current.replicas
                ? '部分副本已同步'
                : '等待探活'}{' '}
          · 已确认 {current.replicas} 个副本 · 最近运行{' '}
          {current.running_version ?? '未知'}
          {current.bundle_verified && (
            <span className='block'>
              绑定时内容摘要对账通过 · 凭据及端点引用{' '}
              {current.bound_slots?.join('、')}
            </span>
          )}
        </p>
      ) : version.missing_bindings?.length && !agent ? (
        <p>缺少绑定，暂不可切换 · {version.missing_bindings.join('、')}</p>
      ) : (
        <Dialog
          open={open}
          onOpenChange={(value) => {
            if (pending) return
            if (value) {
              setSnapshot(current)
              setMessage('')
            }
            setOpen(value)
          }}
        >
          <DialogTrigger asChild>
            <Button size='sm' variant='outline' disabled={!bindings.data}>
              {current?.previous_version_id === version.id
                ? '回滚到此版本'
                : '切换到此版本'}
            </Button>
          </DialogTrigger>
          <DialogContent className='max-h-[90dvh] overflow-auto break-all'>
            <DialogTitle>
              {previous ? '回滚' : '切换'}到 {version.version}
            </DialogTitle>
            <DialogDescription>
              租户 {tenantId} · 空间 {workspaceId}
              。影响 {agent || '使用此空间默认绑定的智能体'}
              ，已开始的回合继续使用原版本。
            </DialogDescription>
            <p>
              {snapshot?.version ?? '未启用'} → {version.version}
            </p>
            <details>
              <summary>核对权限变化</summary>
              <pre className='break-all whitespace-pre-wrap'>
                {JSON.stringify(
                  {
                    原版本:
                      old?.permissions ??
                      (snapshot ? '原版本不在当前页，请先核对' : '无'),
                    目标版本: version.permissions,
                  },
                  null,
                  2
                )}
              </pre>
            </details>
            <p role='status'>{message}</p>
            <Button
              disabled={pending || (!!snapshot && !old)}
              onClick={() => void apply()}
            >
              {previous ? '确认回滚' : '确认切换'}
            </Button>
          </DialogContent>
        </Dialog>
      )}
      {!open && message && <p role='status'>{message}</p>}
    </div>
  )
}
