import { useQuery } from '@tanstack/react-query'
import { getResource, listResources } from '../api/resources'
import { RequestError } from '../managed-page'
import { selectField } from '../resources/resource-fields'

export type TurnResources = {
  knowledge: string
  skill: string
  mcp: string
  voice: string
}

const options = [
  { kind: 'knowledge', label: '知识库' },
  { kind: 'skill', label: '技能' },
  { kind: 'mcp', label: 'MCP' },
  { kind: 'voice', label: '语音配置' },
] as const

export function useVoiceProfile(
  workspaceId: string,
  queryPrefix: readonly unknown[],
  id: string
) {
  const detail = useQuery({
    queryKey: [...queryPrefix, 'resources', workspaceId, 'voice', 'detail', id],
    queryFn: ({ signal }) => getResource(workspaceId, 'voice', id, signal),
    enabled: Boolean(id),
    retry: false,
  })
  return detail.data?.data.kind === 'voice' ? detail.data.data : undefined
}

export function ConversationResources({
  workspaceId,
  queryPrefix,
  value,
  onChange,
}: {
  workspaceId: string
  queryPrefix: readonly unknown[]
  value: TurnResources
  onChange: (value: TurnResources) => void
}) {
  return (
    <details className='rounded-lg border p-3'>
      <summary className='cursor-pointer text-sm font-medium'>对话资源</summary>
      <div className='mt-3 grid gap-3 sm:grid-cols-2'>
        {options.map(({ kind, label }) => (
          <ResourceSelect
            key={kind}
            workspaceId={workspaceId}
            queryPrefix={queryPrefix}
            kind={kind}
            label={label}
            selected={value[kind]}
            onChange={(id) => onChange({ ...value, [kind]: id })}
          />
        ))}
      </div>
    </details>
  )
}

function ResourceSelect({
  workspaceId,
  queryPrefix,
  kind,
  label,
  selected,
  onChange,
}: {
  workspaceId: string
  queryPrefix: readonly unknown[]
  kind: keyof TurnResources
  label: string
  selected: string
  onChange: (id: string) => void
}) {
  const listing = useQuery({
    queryKey: [...queryPrefix, 'resources', workspaceId, kind, 'picker'],
    queryFn: ({ signal }) =>
      listResources(workspaceId, kind, { page_size: 50 }, signal),
    retry: false,
  })
  return (
    <label className='grid min-w-0 gap-2 text-sm'>
      {label}
      <select
        className={selectField}
        value={selected}
        disabled={listing.isPending}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value=''>不选用</option>
        {listing.data?.items.map((item) => (
          <option key={item.id} value={item.id}>
            {item.title}
          </option>
        ))}
      </select>
      {listing.isError && (
        <RequestError
          error={listing.error}
          retry={() => void listing.refetch()}
        />
      )}
    </label>
  )
}
